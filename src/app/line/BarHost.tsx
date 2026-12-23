import {useEffect,useRef} from 'react';
import {useLocation} from 'react-router';
import {Bar,Button,type BarProps} from '../../ui/line';
import type {Calls,Place} from '../../data/line/calls';
import {linePlaceFor} from './places';
import {useCall,useConnection} from './useCall';
import {Who,appName} from './Who';
import './call.css';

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
  const line=useCall(port,place);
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
  const attention=waiting||queued;
  const submit=()=>{if (joined) void send(prompt);else hold();};
  return <>
    <Bar {...props} assistant={assistant} asking={port?!!joined:props.asking} waiting={waiting} queued={!!queued}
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
