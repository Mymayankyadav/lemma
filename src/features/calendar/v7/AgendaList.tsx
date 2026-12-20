import {Fragment,useMemo} from 'react';
import {MEANING_ICON} from '../../../ui/v7/meanings';
import type {CalendarBlockRecord,StudyEntryRecord} from '../../../data/study/contract';
import type {ProjectSummary} from '../../../data/types';
import {formatDuration,formatShortDate} from '../../../lib/format';
import {SubjectMark,subjectClass,subjectFromClass} from '../../../ui/v7/Subject';
import {agendaGroups,calendarRange,shiftDay,weekStartDay} from '../model';
import {weekCells} from './dayModel';
import {v12On} from '../../../ui/v12/flag';
import {dueForDay,type CalendarDues} from '../deadlines/DueDayItems';
import {OverlapMarkers,useCalendarOverlaps} from '../overlaps/OverlapMarkers';
import {matchingAcknowledgement,overlapWindows} from '../overlaps/model';
import type {BlockLook} from './DayGrid';
import {agendaTimeColumn,collapseEmptyRuns,nothingPlanned} from './viewModel';
import {loggedSessions,sessionCaption} from './loggedSessions';

import {DueRow} from './DueRow';
export {DueRow} from './DueRow';

/** PLAN §6.5 Agenda: sticky day headings, a time column, one row design for every kind of item, runs of empty days as one line. */
export default function AgendaList({date,today,zone,clock,entries,blocks,dues,projects,lookOf,onEdit,onAdd,clock24h,onOpenEntry,v12:frame}:{
 date:string;today:string;zone:string;clock:(instant:string)=>string;clock24h:boolean;entries:StudyEntryRecord[];blocks:CalendarBlockRecord[];dues:CalendarDues;
 projects:readonly ProjectSummary[];lookOf:(block:CalendarBlockRecord)=>BlockLook;onEdit:(block:CalendarBlockRecord)=>void;onAdd:(day:string)=>void;
 /** N168: tapping logged study opens its session sheet. */
 onOpenEntry?:(entry:StudyEntryRecord)=>void;
 /** V12 (frame cal10-05): the week's day tiles, and a free-time row that starts a block at its start. */
 v12?:{firstDay:number;onPick:(day:string)=>void;onCreate:(startsAt:string)=>void};
}){
 const look12=v12On()&&!!frame;
 const range=useMemo(()=>calendarRange(date,zone,14),[date,zone]);
 const controls=useCalendarOverlaps(range);
 const groups=useMemo(()=>{
  const first=agendaGroups(date,zone,entries,blocks);
  const more=agendaGroups(shiftDay(date,7),zone,entries,blocks);
  return [...first,...more];
 },[date,zone,entries,blocks]);
 const runs=useMemo(()=>collapseEmptyRuns(groups.map(group=>({day:group.day,empty:!group.entries.length&&!group.blocks.length&&!dueForDay(group.day,date,zone,dues).length}))),[groups,date,zone,dues]);
 const byDay=new Map(groups.map(group=>[group.day,group]));
 const label=(day:string)=>(day===today?'Today · ':'')+formatShortDate(day,{zone});
 return <div className="v7-ag" aria-label="Agenda">
  {runs.map(run=>{
   if(run.empty){
    const heading=run.from===run.to?label(run.from):formatShortDate(run.from,{zone})+' – '+formatShortDate(run.to,{zone});
    return <section key={run.from} className={look12?'v7-ag-day v12-ag-card':'v7-ag-day'} aria-labelledby={'ag-'+run.from}>
     <h2 id={'ag-'+run.from} className="v7-ag-heading">{heading}</h2>
     <p className="v7-ag-empty">{nothingPlanned} · <button type="button" onClick={()=>onAdd(run.from)}>Add</button></p>
    </section>;
   }
   const group=byDay.get(run.from)!;
   const timed=[...group.blocks].sort((a,b)=>Date.parse(a.startsAt)-Date.parse(b.startsAt));
   const open=overlapWindows([],group.blocks,calendarRange(group.day,zone)).filter(row=>!matchingAcknowledgement(row,controls.records));
   const due=dueForDay(group.day,date,zone,dues);
   return <section key={group.day} className={look12?'v7-ag-day v12-ag-card':'v7-ag-day'} aria-labelledby={'ag-'+group.day}>
    <h2 id={'ag-'+group.day} className="v7-ag-heading">{label(group.day)}</h2>
    {look12&&group.day===date&&<ol className="v12-cal-tiles" aria-label="Days of the week">{weekCells(weekStartDay(date,frame!.firstDay)).map(cell=><li key={cell.day}>
     <button type="button" data-v7-state="chip" aria-pressed={cell.day===date} aria-current={cell.day===today?'date':undefined} aria-label={cell.long+(cell.day===today?', today':'')}
      onClick={()=>frame!.onPick(cell.day)}><small aria-hidden="true">{cell.short}</small><strong aria-hidden="true">{cell.number}</strong></button></li>)}</ol>}
    {open.length>0&&<OverlapMarkers v7 zone={zone} controls={controls} clock24h={clock24h} windows={open}/>}
    <ul>
     {/* N168: one row per saved session, pauses included in its span; tap for the session's details. */}
     {loggedSessions(entries,calendarRange(group.day,zone)).map(session=>{const look=lookOf({projectId:session.entry.projectId} as CalendarBlockRecord);
      return <li key={session.id} className={'v7-ag-row '+look.subjectClass} data-kind="logged">
       <button type="button" data-logged-entry={session.entry.id} aria-label={'Logged study '+(session.entry.intent||'Study')+', '+sessionCaption(session,formatDuration)+'. Open for details.'} onClick={()=>onOpenEntry?.(session.entry)}>
        <span className="v7-ag-time">{agendaTimeColumn(session.start,session.end,clock)}</span>
        <span className="v7-ag-body"><strong>{session.entry.intent||'Study'}</strong><small>Logged · {sessionCaption(session,formatDuration)}{look.path?' · '+look.path:''}</small></span>
       </button></li>;})}
     {(look12?timed:group.blocks).map((block,index,all)=>{const look=lookOf(block);
      const next=all[index+1],gap=look12&&next?Math.round((Date.parse(next.startsAt)-Date.parse(block.endsAt))/60000):0;
      return <Fragment key={block.id}><li className={'v7-ag-row '+look.subjectClass} data-kind={block.kind==='busy'?'busy':block.status==='done'?'done':'study'}>
       <button type="button" aria-label={'Edit block '+block.title} onClick={()=>onEdit(block)}>
        <span className="v7-ag-time">{agendaTimeColumn(block.startsAt,block.endsAt,clock)}</span>
        <span className="v7-ag-body"><strong>{look.subjectClass&&block.kind!=='busy'?<SubjectMark subject={subjectFromClass(look.subjectClass)}/>:null}{block.title}</strong>
         <small>{block.kind==='busy'?'Busy':block.status==='done'?'Done':'Planned study'}{look.path?' · '+look.path:''}</small></span>
       </button></li>
       {gap>=15&&<li className="v12-ag-free"><button type="button" aria-label={'Free time '+clock(block.endsAt)+' to '+clock(next!.startsAt)+', '+formatDuration(gap)+'. Add a block'} onClick={()=>frame!.onCreate(block.endsAt)}>
        <span aria-hidden="true">+</span><strong>{clock(block.endsAt)}–{clock(next!.startsAt)}</strong><small>{formatDuration(gap)} free</small></button></li>}</Fragment>;})}
     {due.map(item=><DueRow key={item.key} item={item} zone={zone} projects={projects}/>)}
    </ul>
   </section>;
  })}
 </div>;
}
