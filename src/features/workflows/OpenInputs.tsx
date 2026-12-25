import {useEffect, useMemo, useRef, useState} from 'react';
import {fileInputStore, taskFilesOn, type OpenInput} from '../../data/workflows/fileInputs';
import {FileText} from 'lucide-react';
import {Act, RoundIcon, time as when} from './Look';

export const revokeFailed =
  'Could not confirm that access was removed. The file may still be readable. Try Revoke again.';

/** Files of one live run, or every open input of a task. An input stays
 * reachable here after its draft or start screen is gone. */
export function OpenInputs({task, run}: {task: string; run?: string}) {
  const store = useMemo(() => fileInputStore(task),[task]);
  const [rows, setRows] = useState<OpenInput[]>([]);
  const on = taskFilesOn();
  // With the feature off nothing loads until the owner asks for it.
  const [asked, ask] = useState(on);
  const [failed, fail] = useState(false);
  const [message, say] = useState<{text: string; row?: string}>();
  const [busy, pending] = useState(false);
  const [refresh, reload] = useState(0);
  const writing = useRef(false);

  useEffect(() => {
    if (!asked) return;
    let current = true;
    const update = () => { if (!document.hidden) reload(n => n + 1); };
    const timer = setInterval(update,15_000);
    window.addEventListener('focus',update);
    store.open().then(items => {
      if (!current) return;
      setRows(items.filter(item => !run || item.run === run));
      fail(false);
    }).catch(() => { if (current) fail(true); });
    return () => { current = false; clearInterval(timer); window.removeEventListener('focus',update); };
  },[store,run,refresh,asked]);

  async function revoke(row: OpenInput) {
    if (writing.current) return;
    writing.current = true;
    pending(true);
    say(undefined);
    try {
      await store.revoke(row);
      setRows(current => current.filter(item => item.id !== row.id));
      reload(n => n + 1);
      say({text:'Access removed'});
    } catch {
      say({text:revokeFailed,row:row.id});
    } finally {
      writing.current = false;
      pending(false);
    }
  }
  const note = message && (!message.row || rows.some(row => row.id === message.row)) ? message : undefined;
  if (!on && !run || asked && !rows.length && !failed && !note) return null;
  const heading = run ? 'Files for this run' : 'Open file inputs';
  return <section aria-label={heading} className={run ? 'workflow-library' : 'wf-group'}>
    <h3 className="wf-section">{heading}</h3>
    {rows.length > 0 && <ul className="wf-rows">{rows.map(row => <li className="wf-row" key={row.id}>
      <RoundIcon icon={FileText}/>
      <span className="wf-copy"><strong>{run ? '' : row.name + ' · '}{row.port} · v{row.number} · {!row.allowed ? 'Waiting for read access' :
        row.run ? 'Allowed for this run' : 'Allowed, not started'}</strong>
      <span>{row.reader} · until {when(row.expires)}</span></span>
      <Act look="soft" disabled={busy} onClick={() => void revoke(row)}>Revoke</Act>
    </li>)}</ul>}
    {rows.some(row => !row.allowed) &&
      <p className="wf-note" data-tone="soft">Reading waits for your approval. Choose the file again to allow it, or revoke the input.</p>}
    {failed && <p role="status" className="wf-support">File access could not be checked.</p>}
    {(failed || !asked) && <Act onClick={() => { ask(true); reload(n => n + 1); }}>Check access</Act>}
    {note && <p role={note.row ? 'alert' : 'status'} className="wf-note" data-tone={note.row ? 'warn' : 'good'}>{note.text}</p>}
  </section>;
}
