import {Link} from 'react-router';
import {ChevronRight,Clock3} from 'lucide-react';
import type {HomeSummary,ProjectSummary} from '../../../data/types';
import type {CalendarBlockRecord,StudyEntryRecord} from '../../../data/study/contract';
import {useAmountsRevealed} from '../../money/amountReveal';
import {useMoneyLocked} from '../../money/appLock';
import {isFlagOn} from '../../../flags';
import {dayBounds} from '../../../lib/effort';
import {buildTodayNeedsYou} from './todayNeedsYouModel';
import {clockTime,localMinute,minutesLabel,stripSegment,stripTicks,localDay} from './todayModel';

export const settledDayWindow:[number,number]=[8*60,22*60];
export function settledStripBlock(block:Pick<CalendarBlockRecord,'startsAt'|'endsAt'>,zone:string,day=localDay(zone,new Date(block.startsAt))){
 const startDay=localDay(zone,new Date(block.startsAt)),endDay=localDay(zone,new Date(block.endsAt));
 if(startDay>day||endDay<day)return {left:0,width:0};
 const start=startDay<day?0:localMinute(block.startsAt,zone);
 const end=endDay>day?1440:localMinute(block.endsAt,zone);
 return stripSegment(start,end,settledDayWindow);
}
export function minutesWithinDay(start:string,end:string,day:string,zone:string){
 const range=dayBounds(day,zone);
 return Math.max(0,Math.min(Date.parse(end),Date.parse(range.end))-Math.max(Date.parse(start),Date.parse(range.start)))/60000;
}
export function missedStudyPlan(blocks:readonly CalendarBlockRecord[],now:number){
 return blocks.some(block=>block.kind==='study'&&block.status==='planned'&&Date.parse(block.endsAt)<=now);
}
export function settledNextBlock(blocks:readonly CalendarBlockRecord[],now:number){
 return blocks.filter(block=>block.status==='planned'&&Date.parse(block.startsAt)>now).sort((a,b)=>Date.parse(a.startsAt)-Date.parse(b.startsAt))[0];
}

export function SettledDay({home,day,zone,now,blocks,planned,logged,hideLife,subjectClassOf,onBlock}:{
 home:HomeSummary;day:string;zone:string;now:number;blocks:CalendarBlockRecord[];planned:number;logged:number;hideLife:boolean;
 subjectClassOf:(id:string|null|undefined)=>string;onBlock:(block:CalendarBlockRecord,opener:HTMLElement)=>void;
}){
 const moneyLocked=useMoneyLocked(),amountsRevealed=useAmountsRevealed();
 // Reuse the existing redaction policy; never render the raw bill data.
 const upcoming=buildTodayNeedsYou(home,{day,zone,now,hideLife,moneyEnabled:isFlagOn('money'),moneyLocked,amountsRevealed,readerEnabled:false,settled:true,comingUp:true})
  .filter(row=>row.kind==='bill'||row.kind==='mail');
 const next=settledNextBlock(blocks,now);
 const minute=localMinute(new Date(now),zone);
 return <section className="v12-today-card v12-settled-day" aria-label="Your day">
  <div className="v12-today-card-top"><h2>Your day</h2><Link className="v12-today-text-link" to="/calendar?view=day">Schedule</Link></div>
  <p>{minutesLabel(planned)} planned · {logged?minutesLabel(logged):'0'} done</p>
  <div aria-label="Today's blocks, 08:00 to 22:00" className="v12-settled-strip">
   <span className="v7-today-strip" aria-hidden="true">
    {blocks.filter(block=>block.status!=='cancelled').map(block=>{const s=settledStripBlock(block,zone,day);return s.width>0?<span key={block.id} data-kind={block.kind} data-past={Date.parse(block.endsAt)<=now||undefined} className={'v7-today-strip-block '+subjectClassOf(block.projectId)} style={{left:s.left+'%',width:s.width+'%'}}/>:null;})}
    {minute>=settledDayWindow[0]&&minute<=settledDayWindow[1]&&<span className="v7-today-now" style={{left:stripSegment(minute,minute,settledDayWindow).left+'%'}}/>}
   </span>
   <span className="v7-today-hours" aria-hidden="true">{stripTicks(settledDayWindow).map(tick=><span key={tick.label} style={{left:tick.left+'%'}}>{tick.label}</span>)}</span>
  </div>
  {next?<button type="button" className="v12-today-row" onClick={event=>onBlock(next,event.currentTarget)}><span className="v12-today-row-symbol"><Clock3 size={18}/></span><span className="v12-today-row-copy"><strong>Next · {clockTime(next.startsAt,zone)} {next.title}</strong><small>{minutesLabel((Date.parse(next.endsAt)-Date.parse(next.startsAt))/60000)}</small></span><ChevronRight size={18}/></button>:<p>Nothing else planned today.</p>}
  {upcoming.length>0&&<><h3>Coming up</h3>{upcoming.map(row=><Link key={row.key} className="v12-today-row" to={row.kind==='bill'?'/money/bills':'/life/mail'}><span className="v12-today-row-symbol"><Clock3 size={18}/></span><span className="v12-today-row-copy"><strong>{row.title}</strong><small>{row.detail}</small></span><ChevronRight size={18}/></Link>)}</>}
 </section>;
}

export function SettledPaths({projects,blocks,entries,day,zone}:{projects:readonly ProjectSummary[];blocks:CalendarBlockRecord[];entries:StudyEntryRecord[];day:string;zone:string}){
 if(!projects.length)return null;
 return <section className="v12-today-card v12-settled-paths" aria-label="Your paths"><div className="v12-today-card-top"><h2>Your paths</h2><Link className="v12-today-text-link" to="/projects">All paths</Link></div>
 {projects.map(project=>{
  const planned=blocks.filter(block=>block.projectId===project.id&&block.kind==='study'&&block.status!=='cancelled').reduce((sum,block)=>sum+minutesWithinDay(block.startsAt,block.endsAt,day,zone),0);
  const done=entries.filter(entry=>entry.projectId===project.id&&entry.status==='saved').flatMap(entry=>entry.intervals).filter(interval=>interval.kind==='focus'&&interval.end!==null).reduce((sum,interval)=>sum+minutesWithinDay(interval.start,interval.end!,day,zone),0);
  const deadline=project.deadlineAt??project.targetDate;
  const date=deadline&&Number.isFinite(Date.parse(deadline))?(deadline.length===10?deadline:localDay(zone,new Date(deadline))):null;
  const status=date&&date<day?'Deadline passed':project.scheduleHeadline&&/behind|overdue/i.test(project.scheduleHeadline)?'Behind':project.scheduleHeadline&&/on track/i.test(project.scheduleHeadline)?'On track':null;
  return <Link key={project.id} className="v12-today-row" to={'/p/'+encodeURIComponent(project.slug)}><span className="v12-today-row-copy"><strong>{project.title}</strong><small>{Math.round(done)} of {Math.round(planned)} min</small></span>{status&&<span className="v12-today-count">{status}{status==='Deadline passed'&&date&&<small>was {new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'))} · move it</small>}</span>}<ChevronRight size={18}/></Link>;
 })}
 </section>;
}
