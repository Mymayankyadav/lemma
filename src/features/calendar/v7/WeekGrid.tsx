import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {CSSProperties,RefObject} from 'react';
import {v12On} from '../../../ui/v12/flag';
import {Plus} from 'lucide-react';
import type {CalendarBlockRecord,StudyEntryRecord} from '../../../data/study/contract';
import {calendarRange,dayCapacity} from '../model';
import {dayMinutes,layoutDayIntervals} from '../grid/layout';
import {elapsedMinuteAt,wallMinuteAt,weekCells} from './dayModel';
import {SessionGaps,type BlockLook,type SuggestedBlock} from './DayGrid';
import {loggedSessions,sessionCaption} from './loggedSessions';
import {formatDuration} from '../../../lib/format';
import {loggedCaption,WEEK_COMPACT_DAYS,weekWindowStart} from './viewModel';
import {fromEdge} from '../../../ui/v7/edges';
import {useSurfaceBeta} from '../../../app/surfaceBeta';

export const WEEK_HOUR_PX=48;
/** V12: the frames' multi-day grids (cal10-02, -03) run about 40 px an hour. */
export const weekHourPx=()=>v12On()?40:WEEK_HOUR_PX;
const MINUTE=60_000;
const NO_SUGGESTIONS:readonly SuggestedBlock[]=[];
/** Week shows a three-day window around the selected date on phones. */
export default function WeekGrid({weekStart,date,today,zone,clock,entries,blocks,now,lookOf,onDay,onEdit,onOpenEntry,suggested=NO_SUGGESTIONS,anchor:timeAnchor,pendingId,onWindowShift}:{
 weekStart:string;date:string;today:string;zone:string;clock:(instant:string)=>string;entries:StudyEntryRecord[];blocks:CalendarBlockRecord[];now:number;
 lookOf:(block:CalendarBlockRecord)=>BlockLook;onDay:(day:string)=>void;onEdit:(block:CalendarBlockRecord)=>void;
 /** N168: tapping logged study opens its session sheet. */
 onOpenEntry?:(entry:StudyEntryRecord)=>void;
 suggested?:readonly SuggestedBlock[];
 anchor?:RefObject<number|null>;pendingId?:string;
 onWindowShift?:(direction:1|-1)=>void;
}){
 const scroll=useRef<HTMLDivElement>(null),screens=useSurfaceBeta();
 const week=useRef<HTMLElement>(null),fontMeasure=useRef<HTMLSpanElement>(null);
 const [textList,setTextList]=useState(false);
 const swipe=useRef<{id:number;x:number;y:number}|null>(null),suppressClick=useRef(false);
 const compact=onWindowShift!==undefined;
 useLayoutEffect(()=>{
  const frame=week.current,ruler=fontMeasure.current;
  if(!screens||!frame||!ruler)return;
  const measure=()=>{
   const rem=ruler.getBoundingClientRect().width;
   // Leave room for weekday columns before asking them to hold large event text.
   setTextList(rem>=20&&frame.clientWidth<rem*(compact?18:42));
  };
  measure();
  const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure);
  observer?.observe(frame);observer?.observe(ruler);
  return()=>observer?.disconnect();
 },[screens,compact]);
 const startDay=compact?weekWindowStart(date):weekStart,dayCount=compact?WEEK_COMPACT_DAYS:7;
 const cells=useMemo(()=>weekCells(startDay,dayCount),[startDay,dayCount]);
 const candidates=useMemo(()=>new Map(suggested.map(item=>['suggested:'+item.id,item])),[suggested]);
 const columns=useMemo(()=>{
  const planned=blocks.filter(block=>block.status!=='cancelled')
   .map(block=>({id:'block:'+block.id,start:block.startsAt,end:block.endsAt}));
  const openings=suggested.map(item=>({id:'suggested:'+item.id,start:item.start,end:item.end}));
  // Group pauses and breaks once, then place each session in every civil
  // day it overlaps, including intervals that span midnight.
  const sessionGroups=loggedSessions(entries,calendarRange(startDay,zone,dayCount));
  return cells.map(cell=>{
   const range=calendarRange(cell.day,zone),start=Date.parse(range.start),end=Date.parse(range.end);
   // N168: one bar per saved session, its pauses and breaks drawn inside.
   const within=(item:{start:string;end:string})=>Date.parse(item.end)>start&&Date.parse(item.start)<end;
   const sessions=sessionGroups.filter(within);
   const inputs=[...planned.filter(within),...openings.filter(item=>Date.parse(item.start)>=start&&Date.parse(item.end)<=end),
    ...sessions.map(session=>({id:session.id,start:session.start,end:session.end}))];
   return {cell,range,whole:dayMinutes(range),items:layoutDayIntervals(inputs,range,weekHourPx()),sessions:new Map(sessions.map(session=>[session.id,session])),capacity:dayCapacity(cell.day,zone,entries,blocks)};
  });
 },[startDay,dayCount,cells,zone,blocks,entries,suggested]);
 const anchor=columns.find(column=>column.cell.day===date)?.range.start??columns[0].range.start;
 const from=Date.parse(anchor);
 const openingAnchor=useRef(timeAnchor?.current).current,programmaticScroll=useRef<number|null>(null);
 const anchored=useMemo(()=>openingAnchor!=null?elapsedMinuteAt(date,zone,from,openingAnchor):null,[date,zone,from,openingAnchor]);
 const first=Math.min(anchored===null?360:Math.floor(anchored/60)*60,360,...columns.flatMap(column=>column.items.map(item=>Math.floor(item.startMinute/60)*60)));
 const whole=Math.max(...columns.map(column=>column.whole));
 const height=(whole-first)*weekHourPx()/60;
 const ticks=Array.from({length:Math.ceil((whole-first)/60)+1},(_,index)=>first+index*60).filter(minute=>minute<whole);
 const byId=useMemo(()=>new Map(blocks.map(block=>[block.id,block])),[blocks]);
 useLayoutEffect(()=>{
  const node=scroll.current;if(!node)return;
  if(textList){node.scrollTop=0;return;}
  const current=timeAnchor?.current;
  const minute=current==null?450:current===openingAnchor&&anchored!==null?anchored:elapsedMinuteAt(date,zone,from,current);
  node.scrollTop=Math.max(0,(minute-first)*weekHourPx()/60);
  const applied=node.scrollTop;
  programmaticScroll.current=applied;
  if(!screens&&timeAnchor&&timeAnchor.current==null)timeAnchor.current=wallMinuteAt(from+(first+applied*60/weekHourPx())*MINUTE,zone);
 },[weekStart,date,zone,from,first,timeAnchor,openingAnchor,anchored,screens,textList]);
 return <section className="v7-wk" aria-label="Week calendar" ref={week} data-compact={compact||undefined} data-text-list={textList||undefined}>
  {screens&&<span ref={fontMeasure} className="v7-wk-font-measure" aria-hidden="true"/>}
  <div className="v7-wk-head" role="group" aria-label="Week">
   <span aria-hidden="true"/>
   {columns.map(({cell,capacity})=><button key={cell.day} type="button" data-strip-day={cell.day} aria-label={cell.long+(cell.day===today?', today':'')+(capacity.logged>0?', '+loggedCaption(capacity.logged)+' logged':'')+'. Open day'}
    data-today={cell.day===today?'true':'false'} aria-current={cell.day===today?'date':undefined} data-selected={cell.day===date?'true':'false'} data-v7-state="chip" className="v7-wk-day" onClick={()=>onDay(cell.day)}>
    <small aria-hidden="true">{cell.short}</small><span aria-hidden="true">{cell.number}</span><em aria-hidden="true">{loggedCaption(capacity.logged)}</em>
   </button>)}
  </div>
  <div ref={scroll} className="v7-wk-scroll" role="region" aria-label={textList?'Week events':'Week time grid'} tabIndex={textList?undefined:0}
   onPointerDown={event=>{
    suppressClick.current=false;
    if(!onWindowShift||event.pointerType!=='touch'||!event.isPrimary||fromEdge(event.clientX))return;
    swipe.current={id:event.pointerId,x:event.clientX,y:event.clientY};
   }}
   onPointerCancel={()=>{swipe.current=null;}}
   onPointerUp={event=>{
    const start=swipe.current;
    if(!start||start.id!==event.pointerId)return;
    swipe.current=null;
    const dx=event.clientX-start.x,dy=event.clientY-start.y;
    if(Math.abs(dx)<80||Math.abs(dx)<=2*Math.abs(dy))return;
    suppressClick.current=true;
    onWindowShift?.(dx<0?1:-1);
   }}
   onClickCapture={event=>{
    if(!suppressClick.current||event.detail===0)return;
    suppressClick.current=false;
    event.stopPropagation();
   }}
   onScroll={event=>{
    if(textList)return;
    const scrollTop=event.currentTarget.scrollTop;
    if(programmaticScroll.current===scrollTop){programmaticScroll.current=null;return;}
    programmaticScroll.current=null;
    if(timeAnchor)timeAnchor.current=wallMinuteAt(from+(first+scrollTop*60/weekHourPx())*MINUTE,zone);
   }}>
   <div className="v7-wk-plane" style={textList?undefined:{height}}>
    {!textList&&<div className="v7-wk-gutter" aria-hidden="true">{ticks.map(minute=>{const at=new Date(Date.parse(anchor)+minute*MINUTE).toISOString();
     return <time key={minute} dateTime={at} style={{top:(minute-first)*weekHourPx()/60-7}}>{clock(at)}</time>;})}</div>}
    <div className="v7-wk-cols">
     {!textList&&ticks.map(minute=><i key={minute} aria-hidden="true" style={{top:(minute-first)*weekHourPx()/60}}/>)}
     {columns.map(({cell,range,whole:dayLength,items,sessions})=><div key={cell.day} className="v7-wk-col" data-day={cell.day} data-today={cell.day===today?'true':'false'}>
      {textList&&<><h3 className="v7-subhead">{cell.long}</h3>{items.length===0&&<p className="v7-meta">Nothing planned</p>}</>}
      {items.map(item=>{
       const top=item.top-first*weekHourPx()/60;
       const laneWidth=100/item.lanes;
       const style:CSSProperties|undefined=textList?undefined:{top,height:item.height,insetInlineStart:laneWidth*(item.lane+.015)+'%',width:laneWidth*.97+'%'};
       const time=clock(item.start)+'–'+clock(item.end);
       const suggestion=candidates.get(item.id);
       if(suggestion){
        if(style)style.height=Math.min(Math.max(22,item.height),(dayLength-item.startMinute)*weekHourPx()/60);
        const className="v7-wk-block v7-cal-suggested";
        const copy=textList?<><span className="v7-wk-title">{suggestion.title}</span><small>Suggested · {time}</small></>:<Plus aria-hidden="true"/>;
        return suggestion.onAccept?<button key={item.id} type="button" className={className} data-kind="suggested" data-accept="" data-v7-state="icon"
         style={style} disabled={suggestion.busy} onClick={suggestion.onAccept} aria-label={'Add suggested block '+suggestion.title} title={time}>{copy}</button>
         :<div key={item.id} className={className} data-kind="suggested" style={style} role="img" aria-label={'Suggested block: '+suggestion.title+', '+time}>{copy}</div>;
       }
       const id=item.id.startsWith('block:')?item.id.slice(6):null,block=id?byId.get(id):undefined;
       const session=!block?sessions.get(item.id):undefined,entry=session?.entry;
       const look=block?lookOf(block):entry?lookOf({projectId:entry.projectId} as CalendarBlockRecord):{subjectClass:'',path:''};
       const kind=block?(block.kind==='busy'?'busy':block.status==='done'?'done':'study'):'logged';
       const label=block?.title??(entry?.intent.trim()||'Saved study');
       const spoken=label+', '+(kind==='busy'?'Busy':kind==='logged'?'Logged study'+(session?', '+sessionCaption(session,formatDuration):''):kind==='done'?'Completed study':'Planned study')+(look.path?', '+look.path:'')+', '+time;
       const past=Date.parse(item.end)<now&&now>=Date.parse(range.start)&&now<Date.parse(range.end);
       const inner=<><span className="v7-wk-title" data-overlap={item.lanes>1||undefined} aria-hidden="true">{label}</span>
        {textList&&<small>{time}</small>}</>;
       return block?<button key={item.id} type="button" data-calendar-block={block.id} data-pending={block.id===pendingId||undefined} aria-busy={block.id===pendingId||undefined} data-kind={kind} data-past={past?'true':'false'} data-v7-state="row" aria-label={spoken+'. Enter for details.'}
        className={'v7-wk-block '+look.subjectClass} style={style} onClick={()=>{if(block.id!==pendingId)onEdit(block);}}>{inner}</button>
       :session?<button key={item.id} type="button" data-logged-entry={session.entry.id} data-kind={kind} data-past={past?'true':'false'} data-v7-state="row" aria-label={spoken+'. Open for details.'}
        className={'v7-wk-block '+look.subjectClass} style={style} onClick={()=>onOpenEntry?.(session.entry)}>
        {!textList&&<SessionGaps session={session} from={Math.max(Date.parse(range.start),Date.parse(session.start))} height={item.height} hourPx={weekHourPx()}/>}{inner}</button>
       :<div key={item.id} role="img" aria-label={spoken} data-kind={kind} className={'v7-wk-block '+look.subjectClass} style={style}>{inner}</div>;
      })}
     </div>)}
    </div>
   </div>
  </div>
 </section>;
}
