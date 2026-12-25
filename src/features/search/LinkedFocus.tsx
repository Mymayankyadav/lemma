import {useRef,useState} from 'react';
import {focusClock,useActiveFocus,useNow} from '../../app/v7/focus';
import {Button} from '../../ui/v7/Controls';
import type {NavigateLocal} from './ActionCard';
import type {ActionRequest,StudyTarget} from './actionRegistry';
import {startTimer,type TimerResult} from './commands/startTimer';
import {rememberLinked} from './linkedTimer';

export function LinkedFocus({request,candidate,minutes,target,navigate}:{
  request:ActionRequest; candidate:string; minutes:number; target:StudyTarget; navigate:NavigateLocal;
}) {
  const {entry,remember}=useActiveFocus();
  const [attempt,setAttempt]=useState<TimerResult>();
  const [status,setStatus]=useState('');
  const [pathOnly,setPathOnly]=useState(false);
  const [busy,setBusy]=useState(false),lock=useRef(false);
  const existing=attempt?.kind==='existing'?attempt.record:!attempt?entry:null;
  const now=useNow(existing?1000:null);
  const cp=target.checkpoint!;
  async function refusal() {
    const result=await request.resolve(candidate);
    setPathOnly(result?.kind==='Unavailable'&&result.safeAlternatives.includes('openPath'));
    return result?.kind==='Unavailable'?result.message:'That path was renamed or removed';
  }
  async function run(mode:'start'|'open'|'retry'|'path'|'check') {
    if(lock.current||!request.current())return;
    lock.current=true;setBusy(true);
    let running=attempt?.kind==='started';
    setPathOnly(false);
    setStatus(mode==='start'?'Starting…':mode==='check'?'Checking the timer…':'');
    try {
      if(mode==='start'||mode==='check'){
        const start=async()=>{
          const resolved=await request.activate('startFocus',candidate);
          if(!resolved||!resolved.target.checkpoint){
            setStatus(await refusal());
            return;
          }
          const {projectId,subjectId,title,checkpoint}=resolved.target;
          return startTimer({
            invocationId:resolved.invocationId,minutes,intent:title.slice(0,200),
            links:{projectId,subjectId,checkpointId:checkpoint.id},
            assertCurrent(){if(!request.current())throw Error('Expired request');},
            checking(){if(request.current())setStatus('Checking the timer…');},
          });
        };
        const result=mode==='check'&&attempt?.kind==='uncertain'?await attempt.check():await start();
        if(!result||!request.current())return;
        setAttempt(result);setStatus('');
        if(result.kind!=='started')return;
        rememberLinked(result);remember(result.record);running=true;
      }
      if(!request.current())return;
      const fresh=await request.activate(mode==='path'?'openPath':'openCheckpoint',candidate);
      if(!request.current())return;
      if(!fresh) {
        if(running)throw Error('Not available');
        setStatus(await refusal());return;
      }
      await navigate(fresh.to,mode==='path'?target.title:cp.title,target.title);
    }catch{
      if(request.current())setStatus(running?'Timer is running. Could not open '+cp.title+'.':
        mode==='start'||mode==='check'?'The timer did not start. Try again.':'That path was renamed or removed');
    }finally{lock.current=false;setBusy(false);}
  }
  return <>
    <ol><li>Start a {minutes}-minute timer</li><li>Open {cp.title}</li></ol>
    {status&&<p role="status">{status}</p>}
    {existing&&<p>A timer is already running · {focusClock(existing,now).label} left · {existing.intent}</p>}
    {attempt?.kind==='uncertain'&&!busy&&<p>Check the current timer before trying again.</p>}
    <div className="bar-action-buttons">
      {existing?<>
        <Button disabled={busy} onClick={()=>void run('open')}>Open without timer</Button>
        <Button variant="primary" disabled={busy} onClick={()=>navigate('/focus','Timer')}>Resume current</Button>
      </>:attempt?.kind==='started'?<>
        <Button disabled={busy} onClick={()=>void run('path')}>Open path</Button>
        <Button variant="primary" disabled={busy} onClick={()=>void run('retry')}>Retry opening</Button>
      </>:attempt?.kind==='uncertain'?
        <Button variant="primary" disabled={busy} onClick={()=>void run('check')}>Check timer</Button>:
        <>
          {pathOnly&&<Button disabled={busy} onClick={()=>void run('path')}>Open path</Button>}
          <Button disabled={busy} onClick={()=>void run('open')}>Open only</Button>
          <Button variant="primary" disabled={busy} onClick={()=>void run('start')}>Start &amp; open</Button>
        </>}
    </div>
  </>;
}
