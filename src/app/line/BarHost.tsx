import {useMorningLine} from './morningLine';
import {useState, useSyncExternalStore} from 'react';
import {authGeneration, authOwner, onAccountChange} from '../../data/authBoundary';
import {getMode} from '../../data/mode';
import {useLineFrameRequest} from './frameState';
import {useDoneCard} from './doneCard';
import {type BarAssistant} from '../../ui/line/Bar';
import {useEffect,useRef} from 'react';
import {useLocation} from 'react-router';
import {Bar,Button,type BarProps} from '../../ui/line';
import type {Calls,Place} from '../../data/line/calls';
import {linePlaceFor} from './places';
import {useCall,useConnection} from './useCall';
import {Who,appName} from './Who';
import './call.css';
import {useLayoutEffect, type Dispatch, type SetStateAction} from 'react';
import {lineOn} from '../../ui/line/flag';
import {barModule, blank, registerBar, type BarText} from './barText';

// Ask the phone for the active session first. A synced row may belong to a different device.
async function currentAssistant(generation: number) {
  const {platformPort} = await import('../../platform/port');
  if (!platformPort.life.supports('browserSessions')) return;
  const local = await platformPort.life.browserSessions();
  if (!local.ok || authGeneration() !== generation) return;
  const sessions = local.sessions.filter(session => session.state === 'active' && Date.parse(session.endsAt) > Date.now());
  if (sessions.length !== 1) return;
  const [{id, endsAt}] = sessions;
  const {liveClient} = await import('../../data/live/client');
  if (authGeneration() !== generation) return;
  const client = liveClient();
  const {data: session, error} = await client.from('life_browser_sessions').select('device_id')
    .eq('id', id).eq('state', 'active').maybeSingle();
  if (error || !session?.device_id || authGeneration() !== generation) return;
  const answer = await client.rpc('life_browser_assistant', {p_session: id, p_device: session.device_id});
  const name = answer.data;
  if (!answer.error && (name === 'claude' || name === 'chatgpt' || name === 'other')) {
    return {name: name as BarAssistant, expires: Date.parse(endsAt), generation};
  }
}

function useAssistant(call: BarProps['call']) {
  const generation = useSyncExternalStore(onAccountChange, authGeneration);
  const [joined, setJoined] = useState<Awaited<ReturnType<typeof currentAssistant>>>();
  useEffect(() => {
    if (getMode() !== 'live' || !authOwner()) return;
    let epoch = 0, expiry: number | undefined;
    const refresh = () => {
      const read = ++epoch;
      window.clearTimeout(expiry);
      setJoined(undefined);
      if (document.hidden) return;
      void currentAssistant(generation).then(answer => {
        if (read !== epoch || !answer || answer.expires <= Date.now() || authGeneration() !== generation) return;
        setJoined(answer);
        expiry = window.setTimeout(() => setJoined(undefined), answer.expires - Date.now());
      }).catch(() => { /* No verified session means no disc. */ });
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    document.addEventListener('line:assistant-change', refresh);
    return () => {
      ++epoch;
      window.clearTimeout(expiry);
      document.removeEventListener('visibilitychange', refresh);
      document.removeEventListener('line:assistant-change', refresh);
    };
  }, [generation, call?.state]);
  return joined?.generation === generation ? joined.name : undefined;
}

type Props=Pick<BarProps,'placeholder'|'end'|'assistant'|'asking'|'aside'> & {subject?:string;web?:boolean};
export function startPrompt(words:string) {
  document.dispatchEvent(new CustomEvent('line:draft',{detail:words}));
}

export function lineRole(path:string,search:string,web?:boolean):Place {
  const section=new URLSearchParams(search).get('section');
  if (web) return 'web';
  if (section==='workflows'||/^\/life\/workflows?(\/|$)/.test(path)) return 'routine';
  if (section==='widgets'||/^\/life\/widgets?(\/|$)/.test(path)) return 'widget';
  return (['today','tutor','life','web'] as const)[linePlaceFor(path)]??'today';
}

export default function BarHost(props:Props) {
  const {key,port}=useConnection();
  return <DraftBar key={key} {...props} port={port}/>;
}

/** One frame, one connection. Changing page changes the grant for the current
 * turn. Holding the mark offers a choice without sending or starting anything. */
function DraftBar({subject,web,port,...props}:Props & {port?:Calls}) {
  const field=useRef<HTMLTextAreaElement>(null);
  const {pathname,search}=useLocation();
  const place=lineRole(pathname,search,web);
  const {line,morningBubble}=useMorningLine(useCall(port,place),{pathname,search,subject,web});
  if (morningBubble) props.placeholder='What should it say?';
  const {text,setText,call,waiting,joined,hold,send,changing,sheet}=line;
  const editing=!!subject||!!joined||!!text||waiting;
  const prompt=[subject,text.trim()].filter(Boolean).join('\n\n');
  const reply=call.line?.place===place?call.line.reply:undefined;
  const queued=!!call.busy && call.line && !call.line.taken;
  const stable=joined && call.line && !call.line.taken && call.line.words===prompt;
  useEffect(()=>{
    function draft(event:Event) {
      const words=(event as CustomEvent<string>).detail;
      if (typeof words!=='string') return;
      if (words) setText(words);
      field.current?.focus();
    }
    document.addEventListener('line:draft',draft);
    return ()=>document.removeEventListener('line:draft',draft);
  },[setText]);
  const searchFor=(opener:HTMLElement)=>window.dispatchEvent(new CustomEvent('v7:search',{detail:opener}));
  const status=waiting?'Waiting for '+appName(line.expected):queued?'After this step':
    call.status==='nobody'?'Not here yet':line.notice;
  const assistant=port?joined:props.assistant;
  const frame = useLineFrameRequest();
  const card = useDoneCard();
  const connected = useAssistant(call.status === 'waiting' || call.status === 'joined' || call.status === 'nobody'
    ? {state: call.status, name: appName(joined ?? line.expected), onCancel: line.cancel} : undefined);
  const presence: BarProps['call'] = waiting || call.status === 'nobody' || joined
    ? {state: waiting ? 'waiting' : joined ? 'joined' : 'nobody', name: appName(joined ?? line.expected), onCancel: () => void line.cancel()}
    : frame.call;
  const attention=waiting||queued;
  const submit=()=>{if (joined) void send(prompt);else hold();};
  if (lineOn() && !subject && !web && !props.asking && !editing && !attention && !reply && !status) {
    const ask = (words:string) => {
      if (words) setText(words);
      hold();
    };
    return <>
      <LocalBar page={pathname+search} ask={ask} frame={{...props, ownPage:true, connected, call:presence,
        live:frame.live, stop:frame.stop, card, onUndo:card?.undo, onChange:card?.change, fault:card?.fault,
        undoLabel:card?.undoLabel, onMark:hold, onHold:port ? hold : undefined}}/>
      <Who line={line} prompt={prompt} enabled={!!port}/>
    </>;
  }
  return <>
    <Bar {...props} assistant={assistant} asking={port?!!joined:props.asking} waiting={waiting} queued={!!queued}
      ownPage connected={connected} call={presence} live={frame.live} stop={frame.stop || attention}
      card={card} onUndo={card?.undo} onChange={card?.change} fault={card?.fault} undoLabel={card?.undoLabel}
      onHold={port?hold:undefined} onOpen={event=>searchFor(event.currentTarget)}
      onMark={event=>editing?hold():searchFor(event.currentTarget)}
      markLabel={editing?'Who should answer?':'Search'} text={editing?text:undefined} inputRef={field}
      onText={setText} onSubmit={submit} placeholder={waiting&&!text?status:props.placeholder}
      action={{label:joined?'Send':'Copy prompt',state:changing?'busy':waiting||queued||stable?'off':'ready'}}
      end={attention?<Button small kind="outline" disabled={changing} onClick={()=>void line.cancel()}>{waiting?'Cancel':'Stop'}</Button>:props.end}
      list={reply?.text && <div role="status" className="ln-call-answer">{reply.text}
        {reply.steps && <ol>{reply.steps.map((step,i)=><li key={i}>{step}</li>)}</ol>}</div>}
      result={status && !sheet && (!waiting||text)?{title:status}:undefined}/>
    <Who line={line} prompt={prompt} enabled={!!port}/>
  </>;
}

type LocalProps = {page:string; frame:BarProps; ask:(words:string) => void};
export type LineInput = LocalProps & {value:BarText; update:Dispatch<SetStateAction<BarText>>};

/** The first keystroke can arrive before the search code. The field owns it even while the chunk is in flight. */
function LocalBar(props:LocalProps) {
  const [value,update] = useState(blank);
  const [module,loaded] = useState(barModule.peek);
  const field = useRef<HTMLTextAreaElement>(null);
  const page = useRef(props.page);
  useLayoutEffect(() => registerBar((query,moneyOnly) => {
    update(draft => ({...draft,open:true,pulled:false,scope:moneyOnly ? 'money' : undefined,
      ...(query !== undefined && {text:query,source:'shared' as const,touched:true})}));
  }),[]);
  useLayoutEffect(() => {
    if (page.current === props.page) return;
    page.current = props.page;
    update(blank);
  }, [props.page]);
  useEffect(() => {
    if (module) return;
    let mounted = true;
    const load = () => { void barModule.read().then(next => { if (mounted) loaded(next); }, () => {}); };
    const delay = window.setTimeout(load,value.open ? 0 : 1800);
    return () => { mounted = false; clearTimeout(delay); };
  },[module,value.open]);
  useLayoutEffect(() => {
    if (value.open && !module) field.current?.focus();
  },[value.open,module]);
  if (module) return <module.LineBar {...props} value={value} update={update}/>;
  if (!value.open) return <Bar {...props.frame} onOpen={() => update(v => ({...v,open:true}))}/>;
  return <div onPasteCapture={() => update(v => ({...v,source:'pasted'}))}
    onKeyDownCapture={event => {
      if (event.key === 'Escape') update(v => ({...v,open:false}));
    }}>
    <Bar {...props.frame} inputRef={field} text={value.text}
      onText={text => update(v => ({...v,text,touched:true}))} action={{label:'Search',state:'busy'}}/>
  </div>;
}
