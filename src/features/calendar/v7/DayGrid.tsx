import {Fragment,useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type KeyboardEvent,type MouseEvent,type PointerEvent,type RefObject} from 'react';
import {fromEdge} from '../../../ui/v7/edges';
import {Check,MoveVertical,Plus} from 'lucide-react';
import {MEANING_ICON} from '../../../ui/v7/meanings';
import type {CalendarBlockPatch,CalendarBlockRecord,StudyEntryRecord} from '../../../data/study/contract';
import {haptic} from '../../../ui/v7/haptics';
import {useMotionReduced} from '../../../ui/v7/effects';
import {durations,easings} from '../../../ui/v7/motion';
import {MetaChip,StatusBadge} from '../../../ui/v7/Status';
import {calendarRange,dayKey} from '../model';
import {dayOpeningMinute,elapsedMinuteAt,openDaySlots,wallMinuteAt} from './dayModel';
import {dayMinutes,layoutDayIntervals,moveInterval,resizeInterval,snapDragMinutes,type GridItem} from '../grid/layout';

// This grid is also lazy-loaded by Today; it owns its presentation at either entry.
import type {EnterMark} from '../../../ui/v7/useEnterMarks';
import {v12On} from '../../../ui/v12/flag';
import './calendar.css';
import {isFlagOn} from '../../../flags';
import {useSurfaceBeta} from '../../../app/surfaceBeta';
import {formatDuration} from '../../../lib/format';
import {loggedSessions,sessionCaption,type LoggedSession} from './loggedSessions';

export const HOUR_PX=64;
const MINUTE=60_000;
export interface BlockLook{subjectClass:string;path:string;}
/** N220: `lastY` is the pointer now and `scroll0` the grid's scroll when the drag began, so the block follows the finger
 *  while the grid scrolls under it; `frame` drives the edge auto-scroll. */
type Drag={id:string;pointerId:number;y:number;lastY:number;scroll0:number;delta:number;mode:'move'|'resize';lifted:boolean;lastStep:number;frame:number|null};
/** Edge auto-scroll: within this many pixels of the grid's top or bottom, scroll up to this many pixels a frame. */
const EDGE_ZONE=56,EDGE_SPEED=9;
type Props={
 /** A1: entrance marks for blocks added since the day loaded (accepted suggestions, quick-add). */
 enterOf?:(id:string)=>EnterMark;
 date:string;zone:string;clock:(instant:string)=>string;entries:StudyEntryRecord[];blocks:CalendarBlockRecord[];busy?:boolean;
 now:number;lookOf:(block:CalendarBlockRecord)=>BlockLook;
 onCreate:(startsAt:string)=>void;onEdit:(block:CalendarBlockRecord)=>void;
 /** N168: tapping logged study opens its session sheet. */
 onOpenEntry?:(entry:StudyEntryRecord)=>void;
 onAdjust:(block:CalendarBlockRecord,patch:Pick<CalendarBlockPatch,'startsAt'|'endsAt'>)=>void;
 /** Dropping a lifted block on another day in the week strip keeps its local start time. */
 onDropDay:(block:CalendarBlockRecord,day:string)=>void;
 onSwipe:(direction:1|-1)=>void;
 /** Planner suggestions drawn as outlined, non-interactive blocks until they are added. */
 suggested?:readonly SuggestedBlock[];
 /** QA4: the block quick-add is drafting, drawn on the grid and scrolled to sit just above the sheet. */
 draft?:{start:string;minutes:number}|null;
 /** Owner-selected elapsed minute of this local day, including 23/25-hour DST days. */
 scrubTo?:number|null;
 anchor?:RefObject<number|null>;
 calendarOpening?:boolean;
 emptyHint?:boolean;
 pendingId?:string;
 rollback?:{block:CalendarBlockRecord;startsAt:string;endsAt:string}|null;
};
export interface SuggestedBlock{id:string;title:string;start:string;end:string;onAccept?:()=>void;busy?:boolean}
/** PLAN §6.5. An hour is 64 px, so 15 minutes is 16 px; the gutter is 44 px. */
export function layoutKind(height:number):'full'|'line'|'title'{return height>=60?'full':height>=30?'line':'title';}
/** N168: a title line and a caption line need 46 px; below that a card is one centred row (title, then caption),
 *  and below 26 px that row is set small, so text is never cut through the middle. */
export const COMPACT_PX=46,TINY_PX=26;
export function quarterHour(elapsedMinutes:number,wholeMinutes:number):number{
 return Math.max(0,Math.min(wholeMinutes-15,Math.floor(elapsedMinutes/15)*15));
}
export function openingScroll(input:{sameDay:boolean;nowY:number;viewport:number;firstBlockTop:number|null;windowTop:number}):number{
 const target=input.sameDay?input.nowY-input.viewport/3:(input.firstBlockTop??input.windowTop)-HOUR_PX/2;
 return Math.max(0,target);
}
export default function DayGrid({date,zone,clock,entries,blocks,busy=false,now,lookOf,onCreate,onEdit,onOpenEntry,onAdjust,onDropDay,onSwipe,suggested=[],draft=null,enterOf,scrubTo=null,anchor,pendingId,rollback,calendarOpening=false,emptyHint=false}:Props){
 // Room's one-tap suggestions need room for a full touch target without covering the next suggested interval.
 const beta=useSurfaceBeta();
 const fontMeasure=useRef<HTMLSpanElement>(null),[hourScale,setHourScale]=useState(1);
 useLayoutEffect(()=>{
  const marker=fontMeasure.current;
  if(!beta||!marker)return;
  const measure=()=>setHourScale(Math.max(1,marker.getBoundingClientRect().width/16));
  measure();
  const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure);
  observer?.observe(marker);
  return()=>observer?.disconnect();
 },[beta]);
 const scale=beta?hourScale:1;
 const HOUR_PX=calendarOpening&&v12On()?56:beta||isFlagOn('v7Room')||suggested.some(item=>item.onAccept)?96*scale:64;
 const scroll=useRef<HTMLDivElement>(null),drag=useRef<Drag|null>(null),suppress=useRef(false),swipe=useRef<{x:number;y:number}|null>(null);
 const slotButton=useRef<HTMLButtonElement>(null),positionedByReader=useRef(false),slotHelp=useId();
 const [slotMinute,setSlotMinute]=useState<number|null>(null);
 const [preview,setPreview]=useState<{id:string;delta:number;mode:'move'|'resize';lifted:boolean}|null>(null);
 const [movingByTap,setMovingByTap]=useState<string|null>(null),reduced=useMotionReduced();
 const range=useMemo(()=>calendarRange(date,zone),[date,zone]);
 const from=Date.parse(range.start),until=Date.parse(range.end),whole=dayMinutes(range);
 const visible=useMemo(()=>blocks.filter(block=>block.status!=='cancelled'),[blocks]);
 const byId=useMemo(()=>new Map(visible.map(block=>[block.id,block])),[visible]);
 // N168: one card per saved session, from its first focus to its last; pauses and breaks are drawn inside it.
 const sessions=useMemo(()=>loggedSessions(entries,range),[entries,range]);
 const sessionById=useMemo(()=>new Map(sessions.map(session=>[session.id,session])),[sessions]);
 const inputs=useMemo(()=>[...visible.map(block=>({id:'block:'+block.id,start:block.startsAt,end:block.endsAt})),...sessions.map(session=>({id:session.id,start:session.start,end:session.end}))],[visible,sessions]);
 const items=useMemo(()=>layoutDayIntervals(inputs,range,HOUR_PX),[inputs,range,HOUR_PX]);
 const openingAnchor=useRef(anchor?.current);
 const anchored=openingAnchor.current!=null?elapsedMinuteAt(date,zone,from,openingAnchor.current):null;
 const programmaticScroll=useRef<number|null>(null);
 const previousHour=useRef(HOUR_PX);
 const first=beta||calendarOpening?0:Math.min(anchored===null?360:Math.floor(anchored/60)*60,360,...items.map(item=>Math.floor(item.startMinute/60)*60),scrubTo===null?360:Math.floor(scrubTo/60)*60);
 const height=(whole-first)*HOUR_PX/60;
 const ticks=Array.from({length:Math.ceil((whole-first)/60)+1},(_,index)=>first+index*60).filter(minute=>minute<whole);
 const ghosts=useMemo(()=>suggested.filter(item=>Date.parse(item.start)>=from+first*MINUTE&&Date.parse(item.end)<=until),[suggested,from,until,first]);
 const earliest=Math.min(items[0]?.startMinute??Infinity,...ghosts.map(item=>(Date.parse(item.start)-from)/MINUTE));
 const openingMinute=beta&&!calendarOpening?dayOpeningMinute(Number.isFinite(earliest)?earliest:undefined):null;
 const openingRoom=openingMinute===null?undefined:{'--v7-cal-day-remaining':((whole-openingMinute)*HOUR_PX/60)+'px'} as CSSProperties;
 const slots=useMemo(()=>openDaySlots(first,whole,[
  ...items,...ghosts.filter(item=>item.onAccept).map(item=>({startMinute:(Date.parse(item.start)-from)/MINUTE,endMinute:(Date.parse(item.end)-from)/MINUTE})),
 ]),[first,whole,items,ghosts,from]);
 const nextSlot=slots.findIndex(minute=>minute>=(slotMinute??first));
 const slotIndex=nextSlot<0?slots.length-1:nextSlot,activeSlot=slots[slotIndex];
 const slotClock=activeSlot===undefined?'':clock(new Date(from+activeSlot*MINUTE).toISOString());
 const sameDay=now>=from&&now<until,nowY=(now-from)/(60*MINUTE)*HOUR_PX-first/60*HOUR_PX;
 const workStart=elapsedMinuteAt(date,zone,from,480);
 const hintStart=sameDay?Math.ceil((now-from)/MINUTE/60)*60:workStart;
 const hintMinute=emptyHint&&!draft?(slots.find(minute=>minute>=hintStart&&minute%60===0)??slots.filter(minute=>minute%60===0).at(-1)):undefined;
 const openingTarget=useRef<(viewport:number)=>number>(()=>0);
 openingTarget.current=viewport=>calendarOpening&&!sameDay?Math.max(0,(workStart-first)*HOUR_PX/60):openingScroll({sameDay,nowY,viewport,
  firstBlockTop:items.length?items[0].top-first*HOUR_PX/60:null,windowTop:(480-first)*HOUR_PX/60});
 // Without an anchor (Today's side grid) the opening position depends on the grid's height, which can still settle
 // after mount while the page around it loads. Re-apply it until the reader scrolls.
 useLayoutEffect(()=>{
  const node=scroll.current;
  if(!node||(!calendarOpening&&anchor)||openingMinute!==null||typeof ResizeObserver==='undefined')return;
  // A height change can clamp scrollTop and fire a scroll event that looks like reading, so only real input
  // (wheel, touch, pointer or keys on the grid) ends the re-anchoring.
  let height=node.clientHeight,read=false;
  const reading=()=>{read=true;};
  const inputs=['wheel','touchstart','pointerdown','keydown'] as const;
  for(const type of inputs)node.addEventListener(type,reading,{passive:true});
  const observer=new ResizeObserver(()=>{
   if(read||node.clientHeight===height)return;
   height=node.clientHeight;
   node.scrollTop=openingTarget.current(height||480);
   programmaticScroll.current=node.scrollTop;
  });
  observer.observe(node);
  return()=>{observer.disconnect();for(const type of inputs)node.removeEventListener(type,reading);};
 },[anchor,openingMinute,calendarOpening]);
 useLayoutEffect(()=>{
  const node=scroll.current;if(!node)return;
  const before=previousHour.current;
  previousHour.current=HOUR_PX;
  if((beta||calendarOpening)&&positionedByReader.current){
   if(before===HOUR_PX)return;
   node.scrollTop=node.scrollTop*HOUR_PX/before;
  }else if(!calendarOpening&&anchor?.current!=null)node.scrollTop=Math.max(0,(elapsedMinuteAt(date,zone,from,anchor.current)-first)*HOUR_PX/60);
  else if(openingMinute!==null)node.scrollTop=(openingMinute-first)*HOUR_PX/60;
  else node.scrollTop=openingTarget.current(node.clientHeight||480);
  programmaticScroll.current=node.scrollTop;
  setSlotMinute(first+Math.ceil(node.scrollTop*4/HOUR_PX)*15);
  if(!beta&&anchor&&anchor.current==null)anchor.current=wallMinuteAt(from+(first+node.scrollTop*60/HOUR_PX)*MINUTE,zone);
  // Clock ticks must not steal the reader's scroll.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[date,zone,first,HOUR_PX,anchor,beta,openingMinute,calendarOpening]);
 useLayoutEffect(()=>{
  const control=slotButton.current;
  if(control&&document.activeElement===control)control.scrollIntoView?.({block:'nearest',inline:'nearest'});
 },[activeSlot]);
 useLayoutEffect(()=>{
  if(reduced||!rollback)return;
  const node=[...(scroll.current?.querySelectorAll<HTMLElement>('[data-block-id]')??[])].find(card=>card.dataset.blockId===rollback.block.id);
  if(!node||typeof node.animate!=='function')return;
  const before=Date.parse(rollback.block.startsAt),after=Date.parse(rollback.startsAt);
  const targetDay=dayKey(new Date(after),zone),targetMinute=wallMinuteAt(after,zone);
  const rollbackStart=targetDay===date?after:from+elapsedMinuteAt(date,zone,from,targetMinute)*MINUTE;
  const start=Math.max(from,Math.min(until,rollbackStart)),offset=(start-Math.max(from,before))*HOUR_PX/(60*MINUTE);
  const oldHeight=Math.min(until,rollbackStart+Date.parse(rollback.endsAt)-after)-start;
  const newHeight=Math.min(until,Date.parse(rollback.block.endsAt))-Math.max(from,before);
  node.animate([{transform:`translateY(${offset}px)`,height:`${Math.max(15,oldHeight*HOUR_PX/(60*MINUTE))}px`},
   {transform:'none',height:`${Math.max(15,newHeight*HOUR_PX/(60*MINUTE))}px`}],
   {duration:durations.base*1000,easing:`cubic-bezier(${easings.standard.join(',')})`});
 },[rollback,reduced,date,zone,from,until,HOUR_PX]);
 useEffect(()=>{
  const node=scroll.current;if(!node||scrubTo===null)return;
  positionedByReader.current=true;
  node.scrollTop=Math.max(0,(scrubTo-first)*HOUR_PX/60-node.clientHeight/3);
 },[scrubTo,first,HOUR_PX]);
 useEffect(()=>()=>{
  if(drag.current?.frame!=null)cancelAnimationFrame(drag.current.frame);
 },[]);
 const draftTop=draft?(Date.parse(draft.start)-from)/MINUTE*HOUR_PX/60-first*HOUR_PX/60:null;
 useLayoutEffect(()=>{
  const node=scroll.current;if(!node||draftTop===null)return;
  const calendar=node.closest<HTMLElement>('.v7-cal');
  let live=true;
  const measure=()=>{
   if(!live)return;
   node.scrollTop=Math.max(0,draftTop-HOUR_PX/4);
   const box=node.querySelector<HTMLElement>('[data-kind="draft"]')?.getBoundingClientRect();
   // The modal locks the page, so scrolling window cannot clear its top edge.
   // Reserve the measured preview, including wrapped action/header rows.
   if(box&&calendar)calendar.style.setProperty('--v7-calendar-draft-bottom',Math.ceil(box.bottom)+'px');
  };
  measure();
  const frame=requestAnimationFrame(measure);
  const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure);
  observer?.observe(node);if(calendar)observer?.observe(calendar);
  window.addEventListener('resize',measure);
  void document.fonts?.ready.then(measure);
  return()=>{live=false;cancelAnimationFrame(frame);observer?.disconnect();window.removeEventListener('resize',measure);calendar?.style.removeProperty('--v7-calendar-draft-bottom');};
 },[draftTop,draft?.minutes,HOUR_PX]);
 function createAt(event:MouseEvent<HTMLDivElement>){
  if(event.target!==event.currentTarget||busy||suppress.current)return;
  const bounds=event.currentTarget.getBoundingClientRect();
  createAtMinute(quarterHour(first+(event.clientY-bounds.top)*60/HOUR_PX,whole));
 }
 function createAtMinute(minute:number){
  positionedByReader.current=true;
  const start=from+minute*MINUTE;
  const block=movingByTap?blockOf(movingByTap):undefined;
  if(block){
   setMovingByTap(null);
   onAdjust(block,{startsAt:new Date(start).toISOString(),endsAt:new Date(start+Date.parse(block.endsAt)-Date.parse(block.startsAt)).toISOString()});
  }else onCreate(new Date(start).toISOString());
 }
 function chooseKeyboardSlot(event:KeyboardEvent<HTMLButtonElement>){
  if(event.altKey||event.ctrlKey||event.metaKey)return;
  const {key}=event;
  if(key!=='ArrowUp'&&key!=='ArrowDown'&&key!=='Home'&&key!=='End')return;
  const target=key==='Home'?0:key==='End'?slots.length-1:slotIndex+(key==='ArrowUp'?-1:1);
  event.preventDefault();
  positionedByReader.current=true;
  setSlotMinute(slots[Math.min(slots.length-1,Math.max(0,target))]);
 }
 function blockOf(id:string){return byId.get(id);}
 function lift(active:Drag){
  active.lifted=true;haptic('snap');
  setPreview({id:active.id,delta:0,mode:active.mode,lifted:true});
 }
 function startDrag(event:PointerEvent<HTMLElement>,block:CalendarBlockRecord,mode:'move'|'resize'){
  if(busy||drag.current||event.button!==0||fromEdge(event.clientX))return;
  const target=event.target as Element,handle=target.closest('[data-grid-move]');
  if(event.pointerType==='touch'&&!handle&&!target.closest('[data-grid-resize]'))return;
  if(event.pointerType==='touch')swipe.current=null;
  event.currentTarget.setPointerCapture?.(event.pointerId);
  const active:Drag={id:block.id,pointerId:event.pointerId,y:event.clientY,lastY:event.clientY,scroll0:scroll.current?.scrollTop??0,delta:0,mode,lifted:false,lastStep:0,frame:null};
  drag.current=active;
  if(handle||target.closest('[data-grid-resize]'))lift(active);
 }
 function moveDrag(event:PointerEvent<HTMLElement>){
  const active=drag.current;if(!active||event.pointerId!==active.pointerId)return;
  const dy=event.clientY-active.y;
  if(!active.lifted){
   if(Math.abs(dy)<7)return;
   lift(active);
  }
  active.lastY=event.clientY;
  follow(active);
  if(active.frame===null)active.frame=requestAnimationFrame(()=>edgeScroll(active));
 }
 /** N220 (Owner report): the offset counts the pointer's travel and the grid's own scroll since the drag began. Before,
  *  the grid scrolled 18 px on every move near an edge while the block kept the pointer's screen offset, so the block
  *  slid away from the finger and out of view. */
 function follow(active:Drag){
  const node=scroll.current;
  const delta=snapDragMinutes(active.lastY-active.y+(node?node.scrollTop-active.scroll0:0),HOUR_PX);
  if(delta===active.delta)return;
  if(delta!==active.lastStep){active.lastStep=delta;haptic('snap');}
  active.delta=delta;setPreview({id:active.id,delta,mode:active.mode,lifted:true});
 }
 /** Scrolls while the finger rests near the grid's top or bottom edge, faster the closer it is, and keeps the block under it. */
 function edgeScroll(active:Drag){
  const node=scroll.current;
  if(!node||drag.current!==active||!active.lifted){active.frame=null;return;}
  const rect=node.getBoundingClientRect(),zone=Math.min(EDGE_ZONE,rect.height/4);
  const depth=active.lastY>rect.bottom-zone?(active.lastY-(rect.bottom-zone))/zone:active.lastY<rect.top+zone?-((rect.top+zone)-active.lastY)/zone:0;
  if(!depth){active.frame=null;return;}
  const before=node.scrollTop;
  node.scrollTop=before+Math.sign(depth)*Math.max(1,Math.round(Math.min(1,Math.abs(depth))*EDGE_SPEED));
  if(node.scrollTop!==before)follow(active);
  active.frame=requestAnimationFrame(()=>edgeScroll(active));
 }
 function endDrag(event:PointerEvent<HTMLElement>){
  const active=drag.current;if(!active||event.pointerId!==active.pointerId)return;
  if(active.frame!==null){cancelAnimationFrame(active.frame);active.frame=null;}
  drag.current=null;setPreview(null);
  if(!active.lifted)return;
  const block=blockOf(active.id);if(!block)return;
  const droppedDay=active.mode==='move'
   ?document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>('[data-strip-day]')?.dataset.stripDay
   :undefined;
  const node=scroll.current;
  const delta=droppedDay?0:snapDragMinutes(event.clientY-active.y+(node?node.scrollTop-active.scroll0:0),HOUR_PX);
  if(!delta&&!droppedDay)return;
  suppress.current=true;window.setTimeout(()=>{suppress.current=false;},0);setMovingByTap(null);
  if(droppedDay){
   if(droppedDay!==date)onDropDay(block,droppedDay);
   return;
  }
  const result=active.mode==='move'?moveInterval(block.startsAt,block.endsAt,delta):resizeInterval(block.startsAt,block.endsAt,delta);
  onAdjust(block,{startsAt:result.start,endsAt:result.end});
 }
 function cancelDrag(){
  if(drag.current?.frame!=null)cancelAnimationFrame(drag.current.frame);
  drag.current=null;setPreview(null);
 }
 function keyAdjust(event:KeyboardEvent<HTMLButtonElement>,block:CalendarBlockRecord){
  if(!event.altKey||busy||!['ArrowUp','ArrowDown'].includes(event.key))return;
  event.preventDefault();
  const step=event.key==='ArrowDown'?15:-15,value=event.shiftKey?resizeInterval(block.startsAt,block.endsAt,step):moveInterval(block.startsAt,block.endsAt,step);
  if(value.start!==block.startsAt||value.end!==block.endsAt)onAdjust(block,{startsAt:value.start,endsAt:value.end});
 }
 function card(item:GridItem){
  const id=item.id.startsWith('block:')?item.id.slice(6):null,block=id?blockOf(id):undefined;
  const session=!block?sessionById.get(item.id):undefined,entry=session?.entry;
  const moving=preview?.id===id,shift=moving&&preview.mode==='move'?preview.delta*HOUR_PX/60:0,grow=moving&&preview.mode==='resize'?preview.delta*HOUR_PX/60:0;
  const top=item.top-first*HOUR_PX/60+shift,shown=Math.max(15,item.height+grow),relative=shown/scale;
  const size=layoutKind(relative),compact=relative<COMPACT_PX,tiny=relative<TINY_PX;
  const look=block?lookOf(block):entry?lookOf({projectId:entry.projectId} as CalendarBlockRecord):{subjectClass:'',path:''};
  const done=block?.status==='done',past=sameDay&&Date.parse(item.end)<now;
  const kind=block?(block.kind==='busy'?'busy':done?'done':'study'):'logged';
  const label=block?.title??entry?.intent??'Saved study',fullBusy=kind==='busy'&&!beta;
  const busyUnderlay=beta&&kind==='busy'&&item.lanes>1&&items.some(other=>
   other.startMinute<item.endMinute&&other.endMinute>item.startMinute&&
   (!other.id.startsWith('block:')||byId.get(other.id.slice(6))?.kind==='study'));
  const lane:CSSProperties={top,height:shown,left:fullBusy?1:'calc('+item.lane/item.lanes*100+'% + 1px)',width:fullBusy?'calc(100% - 2px)':'calc('+100/item.lanes+'% - 2px)'};
  const range=clock(item.start)+'–'+clock(item.end);
  const body=<>
   {kind==='logged'||done?<Check className="v7-cal-check" aria-hidden="true"/>:null}
   <strong>{label}{beta&&kind==='busy'&&<> · busy</>}</strong>
   {size!=='title'&&<small>{session?sessionCaption(session,formatDuration):range}</small>}
   {size==='full'&&(session?<small>{range}{look.path?' · '+look.path:''}</small>:look.path&&<small>{look.path}</small>)}
   {block?.checkpointId&&size!=='title'&&<MEANING_ICON.checkpoint className="v7-cal-link" aria-hidden="true"/>}
   {block?.taskId&&size!=='title'&&<MEANING_ICON.task className="v7-cal-link" aria-hidden="true"/>}
   {item.continuesBefore||item.continuesAfter?<span className="v7-sr-only">Continues across midnight</span>:null}
  </>;
  const mark=block&&enterOf?enterOf(block.id):{};
  return <Fragment key={item.id}>
   {busyUnderlay&&<div className="v7-cal-busy-underlay" aria-hidden="true" style={{top,height:shown}}/>}
   <div className={'v7-cal-block '+look.subjectClass} data-kind={kind} data-size={size} data-compact={compact?'true':undefined} data-tiny={tiny?'true':undefined} data-past={past?'true':'false'} data-lifted={moving&&preview.lifted?'true':'false'}
   data-pending={block&&block.id===pendingId?true:undefined} data-block-id={block?.id} data-busy-underlay={busyUnderlay||undefined}
   data-v7-enter={mark['data-v7-enter']} style={mark.style?{...lane,...mark.style}:lane}>
   {block?<><button type="button" data-calendar-block={block.id} data-v7-state="row" aria-busy={block.id===pendingId||undefined}
    aria-label={block.title+', '+(kind==='busy'?'Busy':done?'Completed study':'Planned study')+(look.path?', '+look.path:'')+', '+range+'. Enter for details; Alt+Up/Down to move, Alt+Shift+Up/Down to resize.'}
    onClick={()=>{if(suppress.current){suppress.current=false;return;}if(block.id!==pendingId)onEdit(block);}}
    onPointerDown={event=>startDrag(event,block,(event.target as Element).closest('[data-grid-resize]')?'resize':'move')} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={cancelDrag}
    onKeyDown={event=>keyAdjust(event,block)}>{body}<span data-grid-resize="" aria-hidden="true"/></button>
   <button type="button" className="v7-cal-move v7-target" data-grid-move="" data-v7-state="icon" aria-label={'Move '+block.title}
    aria-pressed={movingByTap===block.id} disabled={busy}
    onClick={()=>{if(!suppress.current)setMovingByTap(current=>current===block.id?null:block.id);}}
    onPointerDown={event=>startDrag(event,block,'move')} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={cancelDrag}
    onKeyDown={event=>keyAdjust(event,block)}><MoveVertical aria-hidden="true"/></button></>
   :session?<button type="button" data-logged-entry={session.entry.id} data-v7-state="row"
    aria-label={label+', Logged study, '+sessionCaption(session,formatDuration)+(look.path?', '+look.path:'')+', '+range+'. Open for details.'}
    onClick={()=>{if(suppress.current){suppress.current=false;return;}onOpenEntry?.(session.entry);}}>
    <SessionGaps session={session} from={Math.max(from,Date.parse(session.start))} height={shown} hourPx={HOUR_PX}/>{body}</button>
   :<div aria-label={label+', Logged study'}>{body}</div>}
   </div>
  </Fragment>;
 }
 return <section className="v7-cal-grid" aria-label="Day calendar" data-day-minutes={whole} data-large-text={beta&&scale>=1.25||undefined}
  onKeyDown={event=>{if(event.key==='Escape'&&movingByTap){event.stopPropagation();setMovingByTap(null);}}}>
  {beta&&<span ref={fontMeasure} className="v7-cal-font-measure" aria-hidden="true"/>}
  {movingByTap&&<p className="v7-cal-move-hint v7-meta" role="status">Choose a time for {blockOf(movingByTap)?.title}.</p>}
  <div ref={scroll} role="region" aria-label="Day time grid" tabIndex={0} className="v7-cal-scroll" style={openingRoom}
   onScroll={event=>{
    const scrollTop=event.currentTarget.scrollTop;
    if(programmaticScroll.current===scrollTop){programmaticScroll.current=null;return;}
    programmaticScroll.current=null;
    positionedByReader.current=true;
    if(!draft&&document.activeElement!==slotButton.current)setSlotMinute(first+Math.ceil(scrollTop*4/HOUR_PX)*15);
    if(anchor)anchor.current=wallMinuteAt(from+(first+scrollTop*60/HOUR_PX)*MINUTE,zone);
   }}
   onTouchStart={event=>{
    const t=event.touches[0];
    swipe.current=fromEdge(t.clientX)?null:{x:t.clientX,y:t.clientY};
    if((event.target as Element).closest('[data-grid-move],[data-grid-resize]'))swipe.current=null;
   }}
   onTouchEnd={event=>{const start=swipe.current,t=event.changedTouches[0];swipe.current=null;
    if(!start||drag.current?.lifted)return;const dx=t.clientX-start.x,dy=t.clientY-start.y;
    if(Math.abs(dx)>80&&Math.abs(dx)>Math.abs(dy)*2)onSwipe(dx<0?1:-1);}}>
   <div className="v7-cal-plane" style={{height}}>
    <div className="v7-cal-gutter" aria-hidden="true">
     {ticks.map(minute=><time key={minute} dateTime={new Date(from+minute*MINUTE).toISOString()} style={{top:(minute-first)*HOUR_PX/60-7}}>{clock(new Date(from+minute*MINUTE).toISOString())}</time>)}
     {sameDay&&nowY>=0&&nowY<=height&&<span className="v7-cal-now-pill" style={{top:beta?nowY:nowY-11}}>{clock(new Date(now).toISOString())}</span>}
    </div>
    <div className="v7-cal-slots" onClick={createAt}>
     {ticks.map(minute=><i key={minute} aria-hidden="true" style={{top:(minute-first)*HOUR_PX/60}}/>)}
     {sameDay&&nowY>=0&&nowY<=height&&<b className="v7-cal-now" data-calendar-now="" aria-hidden="true" style={{top:nowY}}/>}
     {hintMinute!==undefined&&<p className="v7-cal-empty-state" style={{top:(hintMinute-first)*HOUR_PX/60+5}}>Tap a free time to add a block · or use Plan my day</p>}
     {activeSlot!==undefined&&<>
      <span id={slotHelp} className="v7-sr-only">Use the Up and Down arrows to choose an open time. Press Enter or Space to continue.</span>
      <button ref={slotButton} type="button" className="v7-cal-key-slot" style={{top:(activeSlot-first)*HOUR_PX/60,height:HOUR_PX/4}}
       aria-label={movingByTap?'Move '+blockOf(movingByTap)?.title+' to '+slotClock:'Add a block at '+slotClock}
       aria-describedby={slotHelp} disabled={busy} onKeyDown={chooseKeyboardSlot} onClick={()=>createAtMinute(activeSlot)}>
       <Plus aria-hidden="true"/><span>{slotClock}</span>
      </button>
     </>}
     {items.map(card)}
     {ghosts.map(item=><div key={'suggested:'+item.id} className="v7-cal-block v7-cal-suggested" data-kind="suggested" data-accept={item.onAccept?'':undefined} role={item.onAccept?undefined:'img'}
      aria-label={'Suggested block: '+item.title+', '+clock(item.start)+'–'+clock(item.end)}
      style={{top:(Date.parse(item.start)-from)/MINUTE*HOUR_PX/60-first*HOUR_PX/60,height:Math.max(15,(Date.parse(item.end)-Date.parse(item.start))/MINUTE*HOUR_PX/60),left:1,width:'calc(100% - 2px)'}}>
      {item.onAccept?<button type="button" data-v7-state="row" disabled={item.busy} onClick={item.onAccept} aria-label={'Add suggested block '+item.title+', '+clock(item.start)+'–'+clock(item.end)}>
       <span className="v7-cal-suggestion-copy">
        <strong>{item.title}</strong>
        {beta&&<small className="v7-cal-suggestion-status"><span className="v7-sr-only">Suggested · </span>{clock(item.start)}–{clock(item.end)}</small>}
       </span>
       <small>{item.busy?'Adding…':'Add'}</small>
      </button>
       :<div><span className="v7-cal-suggested-line"><MetaChip kind="suggested" className="v7-cal-suggested-badge">Suggested</MetaChip><strong>{item.title}</strong></span></div>}</div>)}
     {draft&&draftTop!==null&&<div className="v7-cal-block v7-cal-suggested" data-kind="draft" role="img" aria-label={'New block at '+clock(draft.start)}
      style={{top:draftTop,height:Math.max(15,draft.minutes*HOUR_PX/60),left:1,width:'calc(100% - 2px)'}}>
      <div><strong>New block · {clock(draft.start)}</strong></div></div>}
    </div>
   </div>
  </div>
 </section>;
}
/** N168: a session's pauses (hatched) and breaks (dotted) drawn at their times inside its card. */
export function SessionGaps({session,from,height,hourPx}:{session:LoggedSession;from:number;height:number;hourPx:number}){
 return <>{session.stretches.filter(stretch=>stretch.kind!=='focus').map(stretch=>{
  const top=Math.max(0,(Date.parse(stretch.start)-from)/MINUTE*hourPx/60),bottom=Math.min(height,(Date.parse(stretch.end)-from)/MINUTE*hourPx/60);
  return bottom>top?<i key={stretch.start} className="v7-cal-gap" data-gap={stretch.kind} aria-hidden="true" style={{top,height:bottom-top}}/>:null;
 })}</>;
}
