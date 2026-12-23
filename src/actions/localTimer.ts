import type {Done,KnownNames,RunContext} from './types';
import {clock,length} from '../ui/line/words';
import type {StudyEntryRecord,StudyLinks} from '../data/study/contract';
import {changeLineTimer,discardLineTimer,readLineTimer,startOfflineTimer} from '../platform/timer';
import {lineOn} from '../ui/line/flag';
type Timer=NonNullable<KnownNames['timer']>;

export async function localTimer(){
  return lineOn()&&typeof indexedDB!=='undefined'?readLineTimer():null;
}
const changed=()=>Error('The timer changed.');
const at=(ctx:RunContext)=>(ctx.now?.()??new Date()).getTime();
export async function startLocal(minutes:number,intent:string,links:StudyLinks,ctx:RunContext,prior?:Timer|null):Promise<Done>{
  const active=await localTimer();
  ctx.assertCurrent();
  if(prior){
    if (!ctx.confirmed||!active||prior.id!==active.id||prior.version!==active.version) throw changed();
    await changeLineTimer('save',at(ctx),{},prior);
    window.dispatchEvent(new Event('lemma:line-timer-saved'));
    ctx.assertCurrent();
  } else if (active) throw changed();
  const entry=await startOfflineTimer({...links,source:'timer',operationId:ctx.operationId,intent,
    mode:'pomodoro',config:{focus_minutes:minutes,break_minutes:5,long_break_minutes:15,cycles:1}},at(ctx));
  ctx.assertCurrent();
  return {message:length(minutes)+(intent==='Focus'?'':' on '+intent),undo:async()=>{
    await discardLineTimer(entry.id,entry.version);
  }};
}
export async function controlLocal(timer:Timer,action:'pause'|'resume'|'stop',ctx:RunContext):Promise<Done>{
  const next=await changeLineTimer(action==='stop'?'save':action,at(ctx),{},timer);
  if(!next)throw changed();
  ctx.assertCurrent();
  if(action==='stop') {
    window.dispatchEvent(new Event('lemma:line-timer-saved'));
    const ms=next.intervals.reduce((sum,i)=>sum+(i.kind==='focus'&&i.end?Date.parse(i.end)-Date.parse(i.start):0),0);
    return {message:length(Math.round(ms/60_000))+' saved',undo:null};
  }
  const pause=action==='pause';
  return {message:pause?'Paused at '+clock(at(ctx),{in:'list',zone:ctx.zone}):'Going on',undo:async()=>{
    await changeLineTimer(pause?'resume':'pause',at(ctx),{},next);
  }};
}

export async function toggleLocal(entry:StudyEntryRecord) {
  const last=entry.intervals.at(-1);
  const resume=entry.status==='paused'||last?.kind==='break'&&!last.end;
  return changeLineTimer(resume?'resume':'pause',Date.now(),{},entry);
}
