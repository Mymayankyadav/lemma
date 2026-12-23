import {useEffect, useRef, useState} from 'react';
import {Bar, Button, Row, Sheet, type BarProps} from '../../ui/line';

type Props = Pick<BarProps, 'placeholder'|'end'|'assistant'|'asking'|'aside'> & {subject?:string};

/** Only the new task and report pages compose an assistant prompt. Ordinary
 * fields continue to open Search. A draft cannot start or approve a task. */
export default function BarHost({subject,...props}: Props) {
  const search = (opener: HTMLElement) => window.dispatchEvent(new CustomEvent('v7:search', {detail: opener}));
  return subject ? <DraftBar key={subject} {...props} subject={subject}/> :
    <Bar {...props} onMark={event => search(event.currentTarget)} onOpen={event => search(event.currentTarget)}/>;
}

export function startPrompt(words:string) {
  document.dispatchEvent(new CustomEvent('line:draft',{detail:words}));
}

function DraftBar({subject,...props}: Props) {
  const field=useRef<HTMLTextAreaElement>(null);
  const [text,setText]=useState(''), [open,setOpen]=useState(false), [status,say]=useState('');
  useEffect(()=>{
    function draft(event:Event) {
      const words=(event as CustomEvent<string>).detail;
      if (typeof words!=='string') return;
      if (words) setText(words);
      field.current?.focus();
    }
    document.addEventListener('line:draft',draft);
    return ()=>document.removeEventListener('line:draft',draft);
  },[]);
  const prompt=[subject,text.trim()].filter(Boolean).join('\n\n');
  async function copy() {
    try { await navigator.clipboard.writeText(prompt); say('Prompt copied'); }
    catch { say('Select the words above to copy them.'); }
  }
  const choose=()=>{say('');setOpen(true);};
  return <>
    <Bar {...props} text={text} inputRef={field} onText={setText} markLabel="Who should answer?"
      onMark={choose} onSubmit={choose} action={{label:'Copy prompt'}}/>
    {open && <Sheet open title="Who should answer?" onClose={()=>setOpen(false)}>
      <p className="ln-prompt-text">{prompt}</p>
      {['Claude app','Codex','Another app'].map(app=><Row key={app} icon={app==='Another app'?'more':'chat'} title={app}
        sub="You paste it there" end={<Button kind="outline" small aria-label={'Copy prompt for '+app} onClick={()=>void copy()}>Copy prompt</Button>}/>)}
      {status && <p role="status">{status}</p>}
    </Sheet>}
  </>;
}
