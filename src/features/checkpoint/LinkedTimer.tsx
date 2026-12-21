import {useEffect,useState} from 'react';
import {Link} from 'react-router';
import {focusClock,focusWord,useActiveFocus,useNow} from '../../app/v7/focus';
import {Button} from '../../ui/v7/Controls';
import {linkedReceipt} from '../search/linkedTimer';
import {untouched} from '../search/commands/startTimer';

export function LinkedTimer({checkpointId}:{checkpointId:string}) {
  const {entry,refresh}=useActiveFocus();
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const receipt=linkedReceipt(checkpointId);
  const matches=!!entry&&entry.checkpointId===checkpointId&&entry.id===receipt?.timer.record.id;
  const now=useNow(matches?1000:null);
  useEffect(()=>{
    if(matches&&receipt&&!receipt.announced){
      receipt.announced=true;setMessage('Focus timer started');
    }
  },[matches,receipt]);
  if(!matches||!receipt)return null;
  async function undo() {
    if(!receipt||busy)return;
    setBusy(true);
    try {
      await receipt.timer.undo();
      setMessage('Timer removed.');
    } catch {setMessage('This timer changed.');}
    finally {setBusy(false);refresh();}
  }
  return <section aria-label="Linked timer" className="v7-card">
    <span aria-live="polite" className="v7-sr-only">{message}</span>
    <p>{focusClock(entry,now).label} · {focusWord(entry)}</p>
    <Link to="/focus">Timer</Link>
    {untouched(receipt.timer.record,entry)&&<Button disabled={busy} onClick={()=>void undo()}>Undo timer</Button>}
  </section>;
}
