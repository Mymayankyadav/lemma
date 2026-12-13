import {useRef,useState,type FormEvent} from 'react';
import {useQueryClient} from '@tanstack/react-query';
import {formatDuration} from '../../../lib/format';
import {getApi} from '../../../data';
import {authGeneration} from '../../../data/authBoundary';
import {instantInZone} from '../../calendar/block-sheet/blockTime';
import {deadlinePassed,studyDateConflict,studyHorizon,localDate,type ProjectTime} from '../../../../supabase/functions/_shared/adaptive/time';
import type {AtlasPlanTime} from '../../../../supabase/functions/_shared/adaptive/atlas';

export type StatsFit={pAll:number;pCore:number;required:number;supply:number;defaultEstimates?:number;durationObservations?:number};
export type StatsPathFits=Record<string,{title:string;fit?:StatsFit;schedule?:AtlasPlanTime}>;

export function statsDate(day:string,weekday=true){
 return new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short',...(weekday?{weekday:'short'} as const:{})}).format(new Date(day+'T00:00:00Z')).replace(',','');
}
export function FitEstimateBasis({defaultEstimates,durationObservations}:StatsFit){
 return <small>Required time is an estimate based on remaining checkpoints, their estimated durations and the duration model.
  {defaultEstimates===undefined?' Missing estimates use a 60 min starting value.':defaultEstimates>0?' '+defaultEstimates+' checkpoint'+(defaultEstimates===1?' uses':'s use')+' the default 60 min starting estimate.':''}
  {durationObservations===0?' No measured checkpoint durations yet; using the model’s starting assumptions.':durationObservations!==undefined?' Calibrated using '+durationObservations+' measured checkpoint duration'+(durationObservations===1?'.':'s.') :''}
 </small>;
}
export function StatsFitDetails(fit:StatsFit){
 const {pAll,pCore,required,supply}=fit;
 return <div className="v7-atlas-fit" data-risk={pAll<.8||undefined}>
  <strong>Plan fits {Math.round(pAll*100)}% · core {Math.round(pCore*100)}%</strong>
  <small>{formatDuration(required)} estimated required · {formatDuration(supply)} available across the plan</small>
  <FitEstimateBasis {...fit}/>
 </div>;
}
/** Keep the saved dates visible and let the owner explicitly repair them, rather than silently rewriting them. */
export function ScheduleWarnings({projectId,time,today,zone,showDeadline=true}:{projectId:string;time:ProjectTime;today:string;zone:string;showDeadline?:boolean}){
 const passed=deadlinePassed(today,time),conflict=studyDateConflict(time),horizon=studyHorizon(time);
 const ended=!!horizon&&horizon<today;
 const [action,setAction]=useState<'deadline'|'last'|'archive'>();
 const [date,setDate]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const lock=useRef(false),openedFor=useRef<{generation:number;projectId:string}|null>(null),client=useQueryClient();
 if(!passed&&!conflict&&!ended)return null;
 const minDate=localDate(zone,Date.now());
 function open(next:'deadline'|'last'|'archive'){
  openedFor.current={generation:authGeneration(),projectId};
  setError('');setDate(next==='last'?time.deadlineDate??minDate:minDate);setAction(next);
 }
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(lock.current||!action)return;
  const generation=openedFor.current?.generation;
  if(generation!==authGeneration()||openedFor.current?.projectId!==projectId){setError('The account or path changed. Reopen this path.');return;}
  const deadline=action==='deadline'?instantInZone(date+'T23:59',zone):null;
  if(action==='deadline'&&(!deadline||date<minDate)||action==='last'&&(!instantInZone(date+'T12:00',zone)||date<minDate||!!time.deadlineDate&&date>time.deadlineDate)){
   setError('Choose a valid date within the planning period.');return;
  }
  lock.current=true;setBusy(true);setError('');
  try{
   await getApi().updateProject(projectId,action==='archive'?{status:'archived'}:action==='last'?{lastStudyOn:date}:{deadlineAt:deadline!,lastStudyOn:date,timeConfirmed:true});
   if(generation!==authGeneration())return;
   await Promise.all(['adaptive','atlas-model','agenda','home','projects','project'].map(key=>client.invalidateQueries({queryKey:[key]})));
   setAction(undefined);
  }catch{if(generation===authGeneration())setError('Could not save the path. Please try again.');}
  finally{lock.current=false;setBusy(false);}
 }
 return <div>
  {passed&&showDeadline&&<p>Deadline passed (was {statsDate(time.deadlineDate!,false)})</p>}
  {!passed&&ended&&<p>Last study day passed ({statsDate(horizon!,false)}).</p>}
  {conflict&&<p>Last study day {statsDate(time.lastStudyOn!,false)} is after the deadline {statsDate(time.deadlineDate!,false)}. Planning stops at the deadline.</p>}
  {!action&&<div>
   {passed?<><button type="button" onClick={()=>open('deadline')}>Set new deadline</button> <button type="button" onClick={()=>open('archive')}>Archive path</button></>:
    <button type="button" onClick={()=>open('last')}>Fix last study day</button>}
  </div>}
  {action&&<form onSubmit={event=>{void save(event);}}>
   {action==='archive'?<p>Archive this path? You can restore it from Paths.</p>:<label>{action==='last'?'Correct last study day':'New deadline'}
    <input type="date" required min={minDate} max={action==='last'?time.deadlineDate??undefined:undefined} value={date} disabled={busy} onChange={event=>setDate(event.target.value)}/>
   </label>}
   <button type="submit" disabled={busy}>{action==='archive'?'Confirm archive':'Save date'}</button> <button type="button" disabled={busy} onClick={()=>setAction(undefined)}>Cancel</button>
  </form>}
  {error&&<p role="alert">{error}</p>}
 </div>;
}
export function StatsPathDetails({fits,exclude=[]}:{fits?:StatsPathFits;exclude?:string[]}){
 return <>{Object.entries(fits??{}).filter(([id])=>!exclude.includes(id)).map(([id,{title,fit,schedule}])=><section key={id} aria-label={title+' schedule'}>
  <h3>{title}</h3>{schedule&&<ScheduleWarnings projectId={id} {...schedule}/>}
  {fit&&(!schedule||!studyHorizon(schedule.time)||studyHorizon(schedule.time)!>=schedule.today)&&<StatsFitDetails {...fit}/>}
 </section>)}</>;
}
export function StatsCardBudget({quota,used,load30=[]}:{quota:number;used:number;load30?:number[]}){
 const max=Math.max(1,Math.ceil(Math.max(...load30)));
 return <div className="v7-learning-details">
  <strong>New cards {used}/{Math.floor(quota)} today</strong>
  <small>{quota.toFixed(1)} card units/day · rolling seven-day allowance</small>
  {load30.length>0&&<figure>
   <svg viewBox="0 0 260 120" width="100%" role="img" aria-label="Forecast card review time by day">
    <g fill="currentColor" fontSize="10">
     <text x="4" y="12">Review time</text><text x="4" y="28">{formatDuration(max)}</text><text x="4" y="91">0 min</text>
     <text x="62" y="105">Day 1</text><text x="252" y="105" textAnchor="end">Day {load30.length}</text>
    </g>
    <path d="M62 24V90H252" fill="none" stroke="currentColor" opacity=".5"/>
    <polyline fill="none" stroke="currentColor" points={load30.map((v,i)=>[62+i*190/Math.max(1,load30.length-1),90-v/max*66].join(',')).join(' ')}/>
   </svg>
   <figcaption>Estimated daily review time over the next {load30.length} days.</figcaption>
  </figure>}
 </div>;
}
