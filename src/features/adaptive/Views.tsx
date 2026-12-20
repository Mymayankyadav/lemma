import {useStudyUi} from '../../data/StudyUiRelease';
import {isFlagOn} from '../../flags';
import {WeekdayCapacity} from './WeekdayCapacity';
import {Link} from 'react-router';
import type {CheckpointView,Settings} from '../../data/types';
import type {AdaptiveView} from '../../data/adaptive/contract';
import {useSettings} from '../../data/hooks';
import {useAdaptive} from './useAdaptive';
import {studyDaysLeft,localDate,studyHorizon,deadlinePassed} from '../../../supabase/functions/_shared/adaptive/time';
import {queueUnavailableReason} from '../../../supabase/functions/_shared/adaptive/queue';
import {dueRechecks,type Recheck} from '../../../supabase/functions/_shared/adaptive/recheck';
import {formatDuration} from '../../lib/format';
import {statsDate,StatsFitDetails,StatsPathDetails,ScheduleWarnings,type StatsPathFits} from './panels/StatsValues';
import './adaptive.css';

type Flags=Settings['flags'];
export const inactiveCheckpoint=(cp:CheckpointView,flags:Flags)=>flags?.scheduler_v2===true&&(cp.planState==='deferred'||cp.planState==='skipped');
export function checkpointLabel(cp:CheckpointView,flags:Flags,fallback:string){
 if(inactiveCheckpoint(cp,flags))return cp.planState==='skipped'?'Skipped':'Deferred';
 return flags?.recheck_v2===true&&cp.ui==='revisit'?'Demonstrated':fallback;
}
export const stepDisposition=(cp:CheckpointView,index:number,flags:Flags)=>flags?.scheduler_v2===true&&cp.stepMeta?.[index]?.state==='deferred'?'deferred':undefined;
function Reason({reason,at}:{reason?:string|null;at?:string|null}){
 const {data}=useSettings();
 return <> · {reason||'reason not recorded'} · {at?<time dateTime={at}>{localDate(data?.timeZone||'UTC',at)}</time>:'date not recorded'}</>;
}
export function PlanDisposition({view}:{view:CheckpointView}){
 const {data}=useSettings(),flags=data?.flags;
 if(!flags?.scheduler_v2)return null;
 const steps=view.stepMeta?.map((meta,index)=>({meta,index})).filter(x=>x.meta.state==='deferred')??[];
 if(!inactiveCheckpoint(view,flags)&&!steps.length)return null;
 return <span className="adaptive-disposition" data-adaptive-state={view.planState}>
  {inactiveCheckpoint(view,flags)&&<span>{checkpointLabel(view,flags,'')}<Reason reason={view.deferredReason} at={view.deferredAt}/></span>}
  {steps.map(({meta,index})=><span key={index}>Step {index+1}: Deferred<Reason reason={meta.deferred_reason??meta.tier} at={meta.deferred_at}/></span>)}
 </span>;
}
export function DeferredStep({view,index}:{view:CheckpointView;index:number}){
 const {data}=useSettings();
 if(!stepDisposition(view,index,data?.flags))return null;
 const meta=view.stepMeta![index];
 return <span className="adaptive-disposition">Deferred<Reason reason={meta.deferred_reason??meta.tier} at={meta.deferred_at}/></span>;
}
export function Feasibility({data,projectId,stats=false}:{data:AdaptiveView;projectId:string;stats?:boolean}){
 const p=data.state.projects[projectId];
 if(!data.state.flags.time_block||!p||deadlinePassed(data.state.today,p.time)||p.mode==='post_deadline'||(!p.atRisk&&!(p.feasibility&&p.feasibility.slack<0)))return null;
 return <p className="adaptive-risk"><Link to={'/p/'+encodeURIComponent(p.slug)+'?tab=map'}>
  {p.feasibility&&p.feasibility.slack<0&&<>short by {stats?formatDuration(Math.abs(p.feasibility.slack)):Math.abs(p.feasibility.slack)+' min'}</>}{p.atRisk&&<>{p.feasibility&&p.feasibility.slack<0?' · ':''}core at risk</>} · Open plan
 </Link></p>;
}
export function Rechecks({data,projectId,stats=false}:{data:AdaptiveView;projectId:string;stats?:boolean}){
 if(!data.state.flags.recheck_v2)return null;
 const cpIds=new Set(data.rows.checkpoints.filter(c=>c.project_id===projectId).map(c=>c.id));
 const concepts=new Set(data.rows.cpConcepts.filter(c=>cpIds.has(c.checkpoint_id)).map(c=>c.concept_id));
 const due=dueRechecks(data.rechecks as Recheck[],data.state.today).filter(r=>concepts.has(r.class_id))
  .sort((a,b)=>String(a.due).localeCompare(String(b.due))||a.class_id.localeCompare(b.class_id)||a.level.localeCompare(b.level));
 return <section aria-label="Due rechecks" className="adaptive-section"><h3>Due rechecks</h3>
  {due.length?<ul>{due.map(r=><li key={r.class_id+'/'+r.level+'/'+r.seq}>
   <strong>{data.rows.concepts.find(c=>c.id===r.class_id)?.name??r.class_id}</strong> · {r.level} · {r.due!<data.state.today?'Overdue':'Due today'} · <time dateTime={r.due!}>{stats?statsDate(r.due!):r.due}</time>
   <p>{r.prompt}</p>
  </li>)}</ul>:<p>No rechecks due.</p>}
 </section>;
}
export function TodaySchedulerView({data,pathFits}:{data:AdaptiveView;pathFits?:StatsPathFits}){
 const repair=useStudyUi();
 const {state}=data;
 if(!state.flags.time_block&&!state.flags.recheck_v2)return pathFits?<StatsPathDetails fits={pathFits}/>:null;
 const stats=pathFits!==undefined;
 const duration=(minutes:number)=>stats?formatDuration(minutes):minutes+' min';
 const projects=data.rows.projects.filter(p=>state.projects[p.id]);
 const q=state.queue,unavailable=queueUnavailableReason(q);
 return <section aria-label="Adaptive scheduler" className="adaptive-panel">
  {state.flags.time_block&&<><h2>Today's schedule</h2><p><time dateTime={state.today}>{stats?statsDate(state.today):state.today}</time> · {state.zone}</p>
   <dl className="adaptive-facts"><div><dt>Capacity today</dt><dd>{state.capacityToday.configured?duration(state.capacityToday.minutes):'Unset'}</dd></div>
    <div><dt>Used today</dt><dd>{duration(state.usedToday)}</dd></div></dl>
   {stats&&<p>Queue availability is the time left after recorded study and scheduler limits, not the total daily capacity.</p>}</>}
  {projects.map(p=>{const view=state.projects[p.id],deadline=view.time.deadlineDate,passed=deadlinePassed(state.today,view.time),horizon=studyHorizon(view.time),ended=!!horizon&&horizon<state.today;return <section key={p.id} aria-label={p.title+' schedule'}>
   <h3><Link to={'/p/'+encodeURIComponent(p.slug)}>{p.title}</Link></h3>
   {state.flags.time_block&&<dl className="adaptive-facts">
    <div><dt>Deadline</dt><dd>{deadline?(passed?'Deadline passed (was '+statsDate(deadline,false)+')':stats?statsDate(deadline):deadline):'None'}</dd></div>
    <div><dt>Last study day</dt><dd>{view.time.lastStudyOn?(stats?statsDate(view.time.lastStudyOn):view.time.lastStudyOn):'None'}</dd></div>
    <div><dt>Study days left (incl. today)</dt><dd>{studyDaysLeft(state.today,horizon)}</dd></div>
   </dl>}
   <ScheduleWarnings projectId={p.id} time={view.time} today={state.today} zone={state.zone} showDeadline={!state.flags.time_block}/>
   {!ended&&<Feasibility data={data} projectId={p.id} stats={stats}/>}<Rechecks data={data} projectId={p.id} stats={stats}/>
   {!ended&&pathFits?.[p.id]?.fit&&<StatsFitDetails {...pathFits[p.id].fit!}/>}
  </section>;})}
  {state.flags.time_block&&<section aria-label="Today's queue" className="adaptive-section"><h3>Today's queue</h3>
   <p>{duration(q.minutes.review)} review · {duration(q.minutes.learning)} learning · {duration(q.minutes.available)} available{unavailable&&': '+unavailable}</p>
   {q.items.length?<ol>{q.items.slice(0,8).map((item,index)=><li key={index}>{item.ref} · {duration(item.est_minutes)}</li>)}</ol>:<p>No queued work.</p>}
   {q.items.length>8&&<p>+{q.items.length-8} more</p>}
   {q.tail.length>0&&<p>If time permits: {q.tail.map(item=>item.ref).join(', ')}</p>}
   {state.capacityUnset&&(repair?(isFlagOn('atlasV3')?null:<WeekdayCapacity/>):<p>Set minutes per weekday with your tutor to schedule capacity.</p>)}
  </section>}
  <StatsPathDetails fits={pathFits} exclude={projects.map(p=>p.id)}/>
 </section>;
}
export function TodayScheduler({pathFits}:{pathFits?:StatsPathFits}={}){
 const {data}=useSettings();
 return data?.flags?.time_block||data?.flags?.recheck_v2?<SchedulerData pathFits={pathFits}/>:pathFits?<StatsPathDetails fits={pathFits}/>:null;
}
function SchedulerData({projectId,pathFits}:{projectId?:string;pathFits?:StatsPathFits}){
 const query=useAdaptive();
 if(!query.flags.time_block&&!query.flags.recheck_v2)return pathFits?<StatsPathDetails fits={pathFits}/>:null;
 if(query.error)return <p role="alert">Scheduler unavailable. <button type="button" onClick={()=>{void query.refetch();}}>Try again</button></p>;
 return query.data?(projectId?<div className="adaptive-panel">{query.data.state.projects[projectId]&&<ScheduleWarnings projectId={projectId} time={query.data.state.projects[projectId].time} today={query.data.state.today} zone={query.data.state.zone}/>}<Feasibility data={query.data} projectId={projectId}/><Rechecks data={query.data} projectId={projectId}/></div>:<TodaySchedulerView data={query.data} pathFits={pathFits}/>):<p role="status">Loading schedule…</p>;
}
export function ProjectScheduler({projectId}:{projectId:string}){
 const {data}=useSettings();
 return data?.flags?.time_block||data?.flags?.recheck_v2?<SchedulerData projectId={projectId}/>:null;
}
