import {useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {clearReview,subscribeReview,workflowReview,type FileReview} from '../../data/attachments/fileReview';
import type {PlanPort, PlanRevision} from '../../contracts';
import {fileInputStore, type FileOptions, type InputContext} from '../../data/workflows/fileInputs';
import {fileAliases, fileIssue, type FileChoice, type InputBinding} from '../../workflows/fileInput';
import {FileText, FolderOpen} from 'lucide-react';
import {Act, RoundIcon, time as when} from './Look';
import {revokeFailed} from './OpenInputs';

type Choice = File | FileChoice;
type Props = {context: InputContext; plan: PlanRevision; preview: boolean; invalidate: () => void};
const kind = (selection: Choice) => 'mime' in selection ? selection.mime : selection.type;
const issue = (port: PlanPort, source: Choice) => fileIssue(port, {mime:kind(source),size:source.size});

export function FileInputs({context, plan, preview, invalidate}: Props) {
  const store = useMemo(() => fileInputStore(context.task),[context.task]);
  const [options, setOptions] = useState<FileOptions | null>(null);
  const [rows, setRows] = useState<InputBinding[]>([]);
  const [portName, selectPort] = useState('');
  const [alias, selectAlias] = useState('');
  const [source, selectFile] = useState<Choice>();
  const [read, allow] = useState(false);
  const [choosing, choose] = useState(false);
  const [message, say] = useState('');
  const [busy, pending] = useState(false);
  const [refresh, reload] = useState(0);
  const shared=useSyncExternalStore(subscribeReview,workflowReview);
  const chosen=useRef<FileReview | undefined>(undefined);
  const writing = useRef(false);
  const request = useRef('');
  const file = useRef<HTMLInputElement>(null);
  const port = plan.input_schema.find(p => p.name === portName);
  const aliases = port ? fileAliases(port,plan.resources) : [];
  const active = rows.find(row => row.port === portName);
  const until = source && 'expires' in source ? source.expires : options?.until;

  // Preview and return from a wait check metadata only. No resolver for
  // file bytes participates in simulation.
  useEffect(() => {
    let current = true;
    const update = () => reload(n => n + 1);
    window.addEventListener('focus',update);
    Promise.all([store.options(), store.draft(context)]).then(([next,bindings]) => {
      if (!current) return;
      setOptions(next);
      setRows(bindings);
    }).catch(() => {
      if (current) { setOptions(null); setRows([]); }
    });
    return () => { current = false; window.removeEventListener('focus',update); };
  }, [store,context.task,context.draft,context.plan,context.revision,preview,refresh]);
  useEffect(() => {
    const expiry = Math.min(...rows.filter(row => row.state === 'Ready').map(row => Date.parse(row.expires)));
    if (!Number.isFinite(expiry)) return;
    const timer = setTimeout(() => reload(n => n + 1), Math.max(0, expiry-Date.now()));
    return () => clearTimeout(timer);
  },[rows]);

  if (!options || !plan.input_schema.length) return null;
  const reader = options.reader;
  function changePort(input: PlanPort) {
    selectPort(input.name);
    selectAlias(fileAliases(input,plan.resources)[0]?.alias ?? '');
    allow(false);
    request.current = '';
  }
  function begin(input: PlanPort, attach: boolean) {
    if (source) {
      if (attach && input.name === portName) file.current?.click();
      else say('This input takes one file. Change file to replace it.');
      return;
    }
    chosen.current=undefined;
    changePort(input);
    say('');
    choose(!attach);
    if (attach) file.current?.click();
  }
  function pick(item: Choice, review?: FileReview, replace=false) {
    if (source && !replace) { say('This input takes one file. Change file to replace it.'); return; }
    say('');
    chosen.current=review;
    selectFile(item);
    choose(false);
    allow(false);
    request.current = '';
  }
  function reset() {
    chosen.current=undefined;
    selectFile(undefined);
    selectPort('');
    selectAlias('');
    allow(false);
    choose(false);
    request.current = '';
  }
  async function save(revoke?: InputBinding) {
    if (writing.current) return;
    writing.current = true;
    pending(true);
    say('');
    try {
      if (revoke) {
        await store.revoke(revoke);
        setRows(current => current.filter(item => item.id !== revoke.id));
        say('Access removed');
      } else {
        if (!source || !port || conflict || !aliases.some(r => r.alias === alias) ||
          (port.value_type !== 'capture' && port.value_type !== 'document')) return;
        request.current ||= crypto.randomUUID();
        const row = await store.bind(context, {id:request.current, port:port.name,
          kind:port.value_type, alias, read, selection:source, current:chosen.current?.current});
        clearReview(chosen.current);
        setRows(current => [...current.filter(item => item.port !== row.port), row]);
        say(active || preview ? 'Preview cleared: the input changed' : row.state);
      }
      invalidate();
      reset();
    } catch {
      say(revoke ? revokeFailed : 'Could not confirm the change. Your selection is still here. Check access before trying again.');
    } finally {
      writing.current = false;
      pending(false);
    }
  }
  const conflict = chosen.current && !chosen.current.current()?'Pick again':source && port && issue(port,source);
  return <fieldset disabled={busy} aria-label="Task files" className="wf-form wf-files">
    <legend>Files for this run</legend>
    <p className="wf-support">Preview and simulation read no file bytes.</p>
    <input hidden ref={file} type="file" accept="application/pdf,text/plain,image/jpeg,image/png,image/webp" onChange={event => {
      const files = Array.from(event.currentTarget.files ?? []);
      event.currentTarget.value = '';
      if (files.length > 1) { say('Choose one file for this input.'); return; }
      if (files[0]) pick(files[0],undefined,!!source);
    }}/>
    {plan.input_schema.map((input,index) => {
      const row = rows.find(r => r.port === input.name);
      const compatible = fileAliases(input,plan.resources);
      const supported = input.value_type === 'document' || input.value_type === 'capture';
      return <section key={index} aria-label={input.name + ' task input'} className="wf-file">
        <div className="wf-row"><RoundIcon icon={row ? FileText : FolderOpen}/><span className="wf-copy">
          <strong>{input.name} · {input.value_type} · Required</strong>
          {row && <span><b>{row.name}</b> · v{row.number} · {row.alias} · {row.state}</span>}
          {row && <span>{row.reader} · until {when(row.expires)}</span>}
          {!supported ? <span>This input does not accept files.</span> : !compatible.length &&
            <span>Add a file resource with a matching port.</span>}</span></div>
        {supported && compatible.length > 0 && <div className="workflow-fields">
          <Act look="soft" onClick={() => begin(input,true)} disabled={!options.manager}>
            {row || source && portName===input.name ? 'Change file' : 'Attach'}</Act>
          <Act onClick={() => begin(input,false)}>Choose task file</Act>
          {shared?.files.map((file,i)=><Act key={i} disabled={!!issue(input,file)||!options.manager}
            onClick={()=>{if(!source) changePort(input);pick(file,shared);}}>
            Use {file.name} {issue(input,file)}</Act>)}
          {row && <Act look="outline" onClick={() => void save(row)}>Revoke</Act>}
        </div>}
      </section>;
    })}
    {!options.manager && <p className="wf-support">A workspace manager is needed to admit a new file.</p>}
    {choosing && port && <fieldset className="wf-form"><legend>Choose task file</legend>
      {!options.files.length && <p className="wf-support">No task files available.</p>}
      {options.files.map(item => <Act key={item.ref} icon={FileText} disabled={!!issue(port,item)} onClick={() => pick(item)}>
        {item.name} · v{item.version} {issue(port,item)}</Act>)}
      <Act look="quiet" onClick={reset}>Back</Act>
    </fieldset>}
    {source && port && until && <fieldset className="wf-form"><legend>Review access</legend>
      <div className="wf-row"><RoundIcon icon={FileText}/><span className="wf-copy"><strong>{source.name} · {context.title}</strong></span></div>
      <label>Input<select value={port.name} onChange={event => {
        const input = plan.input_schema.find(p => p.name === event.currentTarget.value);
        if (input) changePort(input);
      }}>
        {plan.input_schema.map((p,i) => <option key={i} value={p.name} disabled={!!issue(p,source) || !fileAliases(p,plan.resources).length}>
          {p.name} · {p.value_type} {issue(p,source)}</option>)}
      </select></label>
      <label>Resource alias<select value={alias} onChange={event => {selectAlias(event.currentTarget.value); allow(false); request.current='';}}>
        {aliases.map(r => <option key={r.alias} value={r.alias}>{r.alias}</option>)}
      </select></label>
      <h4 className="wf-strong">Admit to {context.title}</h4>
      <p className="wf-support">{'admitted' in source && source.admitted
        ? source.manager+' admitted this version until '+when(until)+'.'
        : options.manager+' reviews admission. The offer expires in 15 minutes or when the task ends, whichever comes first.'}</p>
      <label className="wf-check"><input type="checkbox" checked={read} onChange={event => {allow(event.target.checked); request.current='';}}/>
        <span>Allow {reader} to read this file for this run</span></label>
      <p className="wf-support">{read ? 'Reading still needs current Drive access and ends by '+when(until)+'.' :
        'The run will pause and ask before the first read.'}</p>
      <p className="wf-note" data-tone="soft">This run only. The routine keeps the input name and asks for a fresh file next time.</p>
      {conflict && <p role="alert" className="wf-note" data-tone="warn">{conflict}</p>}
      <div className="wf-actions">
        <Act onClick={reset}>Back</Act>
        <Act look="main" disabled={!!conflict || !aliases.length} onClick={() => void save()}>
          {busy ? 'Saving…' : 'admitted' in source && source.admitted ? 'Bind input' : 'Ask the manager'}
        </Act>
      </div>
    </fieldset>}
    {message && <p role="status" className="wf-note" data-tone="grey">{message}</p>}
    <Act look="quiet" onClick={() => reload(n => n + 1)}>Check access</Act>
  </fieldset>;
}
