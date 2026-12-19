import {useStudyUi} from '../../data/StudyUiRelease';
import {v12On} from '../../ui/v12/flag';
import {useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {Link} from 'react-router';
import type {TaskRecord} from '../../data/tasks';
import {Button,Checkbox,DatePicker,Picker,Sheet} from '../../ui/v7/components';
import {ExpandPanel} from '../../ui/v7/Disclosure';
import {TimeRange} from '../../ui/v7/KitPrimitives';
import {formatClock,formatDuration,formatShortDate,formatTimeLeft} from '../../lib/format';
import {restoreLayerFocus} from '../../ui/v7/layers';
import {localWallParts} from '../time-log/local-time';
import type {PlannerResult} from './model';
type PlannerUnplaced={taskId:string;reason:string;estimateMinutes?:number|null};

type Move={date:string;start:string;end:string};
const rangeLabel=(n:number)=>n===1?'Today only':n+' days';
const ranges=[1,2,3,4,5,6,7];

/** PL2: a specific reason for each task that was not placed, with the action that fixes it. */
const tasks0=(task:TaskRecord|undefined)=>task?.estimateMinutes??null;
export function unplacedLine(entry:PlannerUnplaced,task:TaskRecord|undefined,preview:PlannerResult|null,zone:string,rangeDays:number):{text:string;action:{label:string;to?:string;range?:number}|null}{
 const estimate=entry.estimateMinutes??tasks0(task);
 switch(entry.reason){
  case 'after_due':{
   const due=task?formatTimeLeft(task.due.kind==='none'?{kind:'date',date:preview?.days[0]?.date??''}:task.due,{zone,clock24h:true}):'Due soon';
   const window=preview?.days.find(day=>day.windowStart)?.windowStart;
   return {text:due+(window?' · your first free slot is '+formatClock(window,{zone,clock24h:true}):' · no free slot before then'),action:{label:'Change due date',to:'/tasks'}};
  }
  case 'too_long':return {text:(estimate?formatDuration(estimate)+' is':'It is')+' longer than your longest sitting',action:{label:'Split it',to:'/tasks'}};
  case 'no_estimate':return {text:'No time estimate yet',action:{label:'Add an estimate',to:'/tasks'}};
  case 'no_capacity':return {text:'No free study time left in '+(rangeDays===1?'today':'these '+rangeDays+' days'),action:rangeDays<7?{label:'Plan '+(rangeDays+1)+' days',range:rangeDays+1}:{label:'Free up time',to:'/calendar?view=day'}};
  default:return {text:'Could not be placed',action:{label:'Open tasks',to:'/tasks'}};
 }
}

/** B1: the planner's Adjust panel as the kit's Sheet — 24 px top corners, surface.overlay, header and footer — with the kit's
 *  Select (a sheet of radio rows on phones), Checkbox, Date and Time range fields, and an action.bg primary. */
export default function V7PlannerSheet({anchor,zone,busy,loading,error,selectionError,preview,tasks,selected,overrides,unplaced,count,rangeDays,onClose,onCommit,onToggle,onMove,onRange,suggestedTimes}:{
 anchor:string;zone:string;busy:boolean;loading:boolean;error:string|null;selectionError:string|null;preview:PlannerResult|null;tasks:TaskRecord[];
 selected:Set<string>;overrides:Map<string,Move>;unplaced:PlannerUnplaced[];count:number;rangeDays:number;suggestedTimes?:ReactNode;
 onClose:()=>void;onCommit:()=>void;onToggle:(key:string,on:boolean)=>void;onMove:(key:string,part:'date'|'start'|'end',value:string,original:Move)=>void;onRange:(days:number)=>void;
}){
 const repair=useStudyUi();
 const [editing,setEditing]=useState<string|null>(null);
 const focusRow=useRef<HTMLDivElement|null>(null);
 const returnToTrigger=useRef(false);
 useLayoutEffect(()=>{
  const row=focusRow.current;
  if(editing)restoreLayerFocus(row?.querySelector<HTMLInputElement>('.v7-time-pair input')??null);
  else if(returnToTrigger.current){
   returnToTrigger.current=false;
   restoreLayerFocus(row?.querySelector<HTMLButtonElement>('[data-planner-change-time]')??null);
  }
 },[editing]);
 // V12 (frame cal10-16): the planner is a page: the weekday's planning sheet, a task selection card and a daily allowance card.
 const page=v12On();
 const longDay=new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',weekday:'long'}).format(new Date(anchor+'T12:00:00Z'));
 const eyebrowDay=new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',weekday:'long',day:'numeric',month:'long'}).format(new Date(anchor+'T12:00:00Z')).replace(',','');
 const commit=(!repair||count>0)&&<Button variant="primary" disabled={busy||loading||!!selectionError||!count} onClick={onCommit}>{busy?'Saving…':count===1?'Add 1 block':'Add '+count+' blocks'}</Button>;
 const day=preview?.days[0],chosenMinutes=(preview?.placements??[]).filter(place=>selected.has(place.taskId+':'+place.part)).reduce((sum,place)=>sum+place.minutes,0);
 const fixed=day?.occupiedMinutes??0,capacity=day?.capacityMinutes??null,total=capacity??fixed+chosenMinutes,open=Math.max(0,(day?.remainingMinutes??Math.max(0,total-fixed))-chosenMinutes);
 const share=(minutes:number)=>total>0?Math.min(100,minutes/total*100)+'%':'0%';
 const allowance=page&&day&&<section className="v12-card v12-allow" aria-label="Daily allowance">
  <p className="v12-kicker">Daily allowance</p>
  <p className="v12-allow-open"><strong>{formatDuration(open)}</strong><span>still open</span></p>
  <div className="v12-allow-bar" aria-hidden="true"><i data-part="fixed" style={{flexBasis:share(fixed)}}/><i data-part="chosen" style={{flexBasis:share(chosenMinutes)}}/><i data-part="open" style={{flexBasis:share(open)}}/></div>
  <dl className="v12-allow-rows"><div><dt>Fixed study</dt><dd>{formatDuration(fixed)}</dd></div><div><dt>Chosen work</dt><dd>{formatDuration(chosenMinutes)}</dd></div></dl>
 </section>;
 const taskBody=<>
   <Picker label="Days to plan" value={rangeLabel(rangeDays)} options={ranges.map(rangeLabel)} disabled={loading||busy}
    onChange={label=>onRange(ranges.find(n=>rangeLabel(n)===label)??1)}/>
   {suggestedTimes}
   {loading&&<p role="status" className="v7-meta">Finding free time for your tasks…</p>}
   {error&&<p role="alert" className="v7-alert">{error}</p>}
   {selectionError&&<p role="alert" className="v7-alert">{selectionError}</p>}
   {preview&&<section aria-label="Planner preview" className="v7-plan-list">
    {repair&&preview.placements.length===0&&unplaced.length===0&&<div><p>No eligible tasks to plan.</p><Link className="v7-button v7-primary" to="/tasks?new=1" onClick={onClose}>Add task</Link></div>}
    {preview.placements.length===0&&(!repair||unplaced.some(item=>item.reason==='no_capacity'))&&<p className="v7-meta">No free slots left in these days. Try more days, or free up time in Calendar.</p>}
    {preview.placements.map(place=>{
     const key=place.taskId+':'+place.part,chosen=selected.has(key),moved=overrides.get(key)??place;
     const moving=editing===key;
     const title=tasks.find(task=>task.id===place.taskId)?.title??'Study task';
     const startWall=moved.start?localWallParts(moved.start,zone):{day:moved.date,clock:''};
     const endWall=moved.end?localWallParts(moved.end,zone):{day:moved.date,clock:''};
     return <div key={key} className="v7-plan-row">
      <Checkbox label={title} checked={chosen} disabled={busy} onChange={on=>onToggle(key,on)}/>
      <p className="v7-meta">{formatShortDate(moved.date,{zone})} · {moved.start&&moved.end?formatClock(moved.start,{zone})+'–'+formatClock(moved.end,{zone}):'choose valid times'} · {formatDuration(place.minutes)}</p>
      {chosen&&<>
       <Button variant="ghost" small data-planner-change-time aria-expanded={moving} onClick={event=>{
        focusRow.current=event.currentTarget.closest('.v7-plan-row');
        returnToTrigger.current=moving;
        setEditing(moving?null:key);
       }}>Change time</Button>
       <ExpandPanel open={moving} mountWhenOpen><div className="v7-plan-move">
       <DatePicker label={'Date for '+title} value={startWall.day} onChange={value=>onMove(key,'date',value,place)}/>
       <TimeRange legend={'Time for '+title} start={startWall.clock||'09:00'} end={endWall.clock||'10:00'} onChange={(start,end)=>{
        if(start!==startWall.clock)onMove(key,'start',start,place);
        else if(end!==endWall.clock)onMove(key,'end',end,place);
       }}/>
       <Button variant="ghost" small onClick={()=>{returnToTrigger.current=true;setEditing(null);}}>Done</Button>
       </div></ExpandPanel>
      </>}
     </div>;
    })}
    {unplaced.length>0&&<section aria-label="Not placed" className="v7-plan-unplaced">
     <h3 className="v7-eyebrow">Not placed</h3>
     {unplaced.map((entry,index)=>{const task=tasks.find(item=>item.id===entry.taskId),line=unplacedLine(entry,task,preview,zone,rangeDays);
      return <div key={entry.taskId+':'+index} className="v7-plan-row">
       <p><strong>{task?.title??'Study task'}</strong></p><p className="v7-meta">{line.text}</p>
       {line.action&&(line.action.to?<Link className="v7-button v7-ghost v7-small" to={line.action.to} onClick={onClose}><span>{line.action.label}</span></Link>
        :<Button variant="ghost" small onClick={()=>onRange(line.action!.range!)}>{line.action.label}</Button>)}
      </div>;})}
    </section>}
   </section>}
 </>;
 return <Sheet open onClose={onClose} page={page?'Calendar':undefined}
  title={page?<><span className="v7-sr-only">Plan study tasks</span><span aria-hidden="true">{longDay} planning sheet</span></>:'Plan study tasks'}
  eyebrow={page?undefined:'Plan · '+formatShortDate(anchor,{zone})}
  footer={page?<><p className="v12-eyebrow v12-page-eyebrow">{eyebrowDay}</p>
   <div className="v12-page-actions">{commit}<Button variant="ghost" onClick={onClose}>Cancel</Button></div></>
   :<><Button variant="secondary" onClick={onClose}>Cancel</Button>{commit}</>}>
  <div className={page?'v7-plan v12-plan':'v7-plan'}>
   {page?<section className="v12-card v12-plan-tasks"><p className="v12-kicker">Task selection</p><h3 className="v12-card-title">Study work</h3>{taskBody}</section>:taskBody}
   {allowance}
  </div>
 </Sheet>;
}

