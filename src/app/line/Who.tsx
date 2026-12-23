import {useRef} from 'react';
import {Bar,Button,Row,Sheet} from '../../ui/line';
import {routinePrompt,type Assistant} from '../../data/line/calls';
import type {Connection} from './useCall';

export const appName=(assistant?:Assistant)=>assistant==='claude'?'Claude Code':assistant==='chatgpt'?'ChatGPT':'Your assistant';
const setup=[
  ['Make a task in Claude','Lemma has the words for it'],
  ['Give it the trigger “API”','Copy its URL and make a token'],
  ['Paste both here','The token starts this one task and reads nothing'],
];
const destinations:Record<string,string>={
  'Claude app':'https://claude.ai/new','ChatGPT app':'https://chatgpt.com/','Codex':'https://chatgpt.com/codex',
};
function statusTime(when:string) {
  return new Date(when).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
}

export function Who({line,prompt,enabled}:{line:Connection;prompt:string;enabled:boolean}) {
  const {sheet,call,close,notice,joined,waiting,show,changing,disconnected}=line;
  const draft=useRef<HTMLTextAreaElement>(null);
  if (!sheet) return null;
  async function copy(words:string,app?:string) {
    try {
      await navigator.clipboard.writeText(words);
      line.say('Prompt copied');
      if (app && destinations[app]) window.open(destinations[app],'_blank','noopener,noreferrer');
    } catch {line.say('Select the words above to copy them.');}
  }
  const feedback=notice && <p role="status">{notice}</p>;
  if (sheet==='setup') return <Sheet open title="Claude Code in the cloud" className="ln-who"
    sub="Three steps, once. Then one tap starts it." onClose={close}>
    <ol className="ln-setup">{setup.map(([title,sub],i)=><li key={title}>
      <span>{i+1}</span><div>{title}<span className="ln-sub">{sub}</span></div>
    </li>)}</ol>
    <div className="ln-setup-paste"><span aria-live="polite">{line.needed}</span><Button kind="quiet" small disabled={changing||disconnected} onClick={()=>void line.paste()}>Paste</Button></div>
    {feedback}
    <Button grow onClick={()=>{
      void copy(routinePrompt);
      window.open('https://claude.ai/code/routines','_blank','noopener,noreferrer');
    }}>Copy the words, open Claude</Button>
  </Sheet>;
  if (sheet==='uncertain') return <Sheet open title="No answer yet." className="ln-who"
    sub="It may have started. Look in Claude first, then try again." onClose={close}>
    <Button grow onClick={()=>window.open('https://claude.ai/code','_blank','noopener,noreferrer')}>Open Claude</Button>
    <Button grow kind="outline" disabled={changing||waiting||!!joined||disconnected} onClick={()=>void line.choose(prompt)}>Try again</Button>
    {feedback}
  </Sheet>;
  if (sheet==='nobody') return <Sheet open title={appName(line.expected)+' hasn’t come yet'} className="ln-who"
    sub="Your line stays here until somebody does." onClose={close}>
    {prompt && <Button grow kind="outline" onClick={()=>void copy(prompt)}>Copy the prompt</Button>}
    <Button grow onClick={line.hold}>Wake again</Button>
    <Button grow kind="quiet" onClick={close}>Leave it</Button>
    {feedback}
  </Sheet>;
  if (sheet==='busy') return <Sheet open title={(joined==='claude'?'Claude':appName(joined))+' is still on your last line'}
    className="ln-who" sub="This one goes after this step." onClose={close}>
    <Button grow kind="outline" onClick={line.hold}>Call a second one</Button>
    <Button grow onClick={close}>Let it wait</Button>
  </Sheet>;

  const listeners=call.listeners??[];
  const later=call.retry_at && Date.parse(call.retry_at)>Date.now()?call.retry_at:undefined;
  const limited=!!later||call.limited||call.status==='often';
  const configured=call.configured&&!line.replace;
  const intro=joined?'Here it plans. You say yes, Lemma does it.':listeners.length || call.configured?
    'It answers everywhere except in Private.':'Longer lines go to an app you have, and the steps come here.';
  const apps=enabled && !listeners.length && !call.configured?['Claude app','ChatGPT app']:['Claude app','Codex'];
  const cloud=enabled && !joined && !waiting && <Row icon="chat" tone="marigold" title="Claude Code in the cloud"
    sub={limited?'Too many starts for now. '+(later?'Again from '+statusTime(later):'Try again later.'):
      configured?'Starts a new session':'Three steps, once'}
    end={!limited && <Button small disabled={changing} onClick={()=>configured?void line.choose(prompt):show('setup')}>
      {configured?'Wake':'Set up'}</Button>}/>;
  return <Sheet open title="Who should answer?" className="ln-who" sub={disconnected?undefined:intro} onClose={close}>
    {disconnected && enabled ? <Row icon="more" title="You’re offline" sub="Nobody can join until you’re back. What this phone does itself still goes."/>:<>
      {(joined || waiting) && <Row icon="chat" title={appName(joined||line.expected)}
        sub={joined?'Answers now':'Not here yet'}
        end={<Button small kind="outline" disabled={changing} onClick={()=>void line.cancel()}>{joined?'End':'Cancel'}</Button>}/>}
      {!joined && !waiting && listeners.map(listener=><Row key={listener.id} title={appName(listener.assistant)}
        icon="chat" sub="Listening now" end={<Button small disabled={changing} onClick={()=>void line.choose(prompt,listener)}>Use</Button>}/>)}
      {(listeners.length>0||call.configured) && cloud}
      {apps.map(app=><Row key={app} icon="chat" title={app} sub="You paste it there"
        end={<Button kind="outline" small disabled={!prompt} aria-label={'Copy prompt for '+app} onClick={()=>void copy(prompt,app)}>Copy prompt</Button>}/>)}
      {!listeners.length && !call.configured && cloud}
      <Row icon="more" title="Another app" onClick={()=>void copy(prompt)} disabled={!prompt}/>
      {call.configured && <Button kind="quiet" small disabled={changing} onClick={()=>void line.remove()}>Remove</Button>}
    </>}
    {feedback}
    {prompt && prompt!==line.text.trim() && <p className="ln-prompt-text">{prompt}</p>}
    {!waiting && <Bar keepOpen text={line.text} inputRef={draft} onText={line.setText}
      onMark={()=>draft.current?.focus()} markLabel="Choose who answers"
      action={{label:'Copy prompt'}} onSubmit={()=>void copy(prompt)}/>}
  </Sheet>;
}
