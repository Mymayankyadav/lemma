import MoneyCalendar from '../../../app/v7/MoneyCalendar';
import {Suspense,startTransition,useCallback,useEffect,useLayoutEffect,useMemo,useOptimistic,useRef,useState,type ReactNode} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {authSignedOut} from '../../../data/authBoundary';
import {calendarRangeQuery,useCalendarIdentity,useCalendarRange,useCalendarRangeCache,type CalendarRangeData} from '../../../data/study/calendarRange';
import {useBaseSurfaceMotion,useSurfaceBeta} from '../../../app/surfaceBeta';
import {useMotionReduced} from '../../../ui/v7/effects';
import {durations} from '../../../ui/v7/motion';
import {Disclosure} from '../../../ui/v7/Disclosure';
import {ViewMenu} from './ViewMenu';
import {useAtlasModel} from '../../../data/adaptive/atlas-api';
import {Link,useLocation,useNavigate,useSearchParams} from 'react-router';
import {CalendarDays,Check,ChevronDown,ChevronLeft,ChevronRight,Clock,Globe,Landmark,ListTodo,RotateCcw,Settings,WandSparkles} from 'lucide-react';
import {ActionSheet,MoreActions,type ActionItem} from '../../../ui/v7/ActionSheet';
import {MEANING_ICON} from '../../../ui/v7/meanings';
import {useHome,useSettings} from '../../../data/hooks';
import {getStudyApi} from '../../../data/study';
import type {CalendarBlockPatch,CalendarBlockRecord,StudyEntryRecord} from '../../../data/study/contract';
import {HubHeader} from '../../../app/v7/PageHeaders';
import {useMinWidth} from '../../../app/v7/useMinWidth';
import {Button,IconButton} from '../../../ui/v7/Controls';
import {Sheet} from '../../../ui/v7/Sheet';
import {Segmented} from '../../../ui/v7/Segmented';
import {createLazyModule,lazyFromModule,retryLazy,retryNamed} from '../../../app/lazyModule';
import {SubjectGlyph,subjectClass} from '../../../ui/v7/Subject';
import {StatusBadge} from '../../../ui/v7/Status';
import {formatDuration,formatShortDate} from '../../../lib/format';
import {overdueSummary} from './overdue';
import {readTasks} from '../../planner/readTasks';
import {useToast} from '../../../ui/Toast';
import {kitSubject} from '../../atlas/v7/model';
import BlockSheetActions from '../block-sheet/BlockSheetActions';
import {dueForDay,emptyCalendarDues,type CalendarDues} from '../deadlines/DueDayItems';
import {loadCalendarDues} from '../deadlines/load';
import {calendarRange,dayKey,savedSlices,shiftDay,validDayKey,weekStartDay} from '../model';
import {calendarTimeFormatter,civilRangeLabel} from '../views/labels';
import DayGrid,{type BlockLook,type SuggestedBlock} from './DayGrid';
import {DueRow} from './DueRow';
import SuggestionsBanner from './SuggestionsBanner';
import {DEFAULT_LENGTH,lengthFromParam,quickStart} from './quickAddModel';
import {adjacentPeriod,dotClasses,loadRange,parseView,viewLabel,WEEK_COMPACT_BREAKPOINT,weekWindowStart,type CalendarView} from './viewModel';
import {weekCells,monthLabel,moveToDay,movedLabel} from './dayModel';
import {useEnterMarks} from '../../../ui/v7/useEnterMarks';
import './calendar.css';
import {isFlagOn} from '../../../flags';
import {RulerSlider} from '../../../ui/v7/RulerSlider';
import {AnimatedCalendarTransition} from './transitionChunk';
import {v12On} from '../../../ui/v12/flag';
import {BarSlot} from '../../../ui/v12/AppBar';
import {v12DaySummary,v12RangeLabel,zoneShortName} from './v12Calendar';

const views=['Day','Week','Month','Agenda'] as const;
const v12Views=['Day','3 days','Week','Month','Agenda'] as const;
const noBlocks:CalendarBlockRecord[]=[],noEntries:StudyEntryRecord[]=[];
const viewChunks={
 week:createLazyModule(()=>import('./WeekGrid')),
 month:createLazyModule(()=>import('./MonthGrid')),
 agenda:createLazyModule(()=>import('./AgendaList')),
};
const WeekGrid=lazyFromModule(viewChunks.week.read),MonthGrid=lazyFromModule(viewChunks.month.read),AgendaList=lazyFromModule(viewChunks.agenda.read);
const OverdueSheetV7=retryLazy(()=>import('./OverdueSheetV7'));
const DatePicker=retryNamed(()=>import('../../../ui/v7/DatePicker'),module=>module.DatePicker);
const JumpToDate=retryNamed(()=>import('./JumpToDate'),module=>module.JumpToDate);
const LoggedSessionSheet=retryNamed(()=>import('./LoggedSessionSheet'),module=>module.LoggedSessionSheet);
const EntrySheetV7=retryNamed(()=>import('../../time-log/v7/EntrySheetV7'),module=>module.EntrySheetV7);
/** How long the first Calendar paint waits for the due rows and overdue tasks before showing the day without them. */
const ACTIONS_GRACE_MS=1500;
type Move={identity:string;block:CalendarBlockRecord;startsAt:string;endsAt:string;day?:string;origin:string};
type PageAnchor={view:CalendarView;date:string;identity:string;data:CalendarRangeData};

/** PLAN §6.5: the shape of the day, with a week strip above and a time grid below. */
export default function V7CalendarDay(){
 const atlas=useAtlasModel(),continuity=useBaseSurfaceMotion(),beta=useSurfaceBeta();
 const navigate=useNavigate(),location=useLocation();
 const home=useHome(),settings=useSettings(),notify=useToast();
 const [params,setParams]=useSearchParams();
 const zone=settings.data?.timeZone??Intl.DateTimeFormat().resolvedOptions().timeZone??'UTC';
 const firstDay=settings.data?.weekStart??1,clock24h=settings.data?.clock24h??true;
 const desktop=useMinWidth(1100),wideControls=useMinWidth(700),compactWeek=!useMinWidth(WEEK_COMPACT_BREAKPOINT);
 const v12=v12On();
 const [remembered,setRemembered]=useState(()=>{try{return localStorage.getItem('lemma.calendar.view')??'';}catch{return '';}});
 const requested=params.get('view'),raw=params.get('date'),today=dayKey(new Date(),zone),date=validDayKey(raw)?raw:today,view=parseView(requested??(v12&&remembered?(remembered==='3 days'?'week':remembered):(desktop?'week':'day')));
 const pinch=useRef<number|null>(null);
 const [monthChoice,setMonthChoice]=useState('');
 const [calendarMenu,setCalendarMenu]=useState(false),menuTrigger=useRef<HTMLButtonElement|null>(null);
 const [zoneOpen,setZoneOpen]=useState(false);
 const compactHeader=beta&&!wideControls&&(view==='day'||view==='month');
 useEffect(()=>{if(view!=='day')viewChunks[view].warm();},[view]);
 // V12 (frame cal10-02): "3 days" is the week view with a three-day window, kept as ?span=3.
 const three=v12&&view==='week'&&(requested?params.get('span')==='3':remembered==='3 days');
 const compactWindow=view==='week'&&(v12?three:compactWeek);
 const identity=useCalendarIdentity(),currentIdentity=useRef(identity);currentIdentity.current=identity;
 const client=useQueryClient(),cache=useCalendarRangeCache(identity);
 const range=useMemo(()=>loadRange(view,date,zone,firstDay,compactWindow),[view,date,zone,firstDay,compactWindow]);
 const schedule=useCalendarRange(identity,range,continuity);
 const dueQuery=useQuery({queryKey:['calendar-dues',identity],enabled:()=>!authSignedOut(),staleTime:30_000,
  queryFn:()=>loadCalendarDues().catch(()=>emptyCalendarDues)});
 const showsOverdue=desktop||view!=='month';
 const overdueTasks=useQuery({queryKey:['calendar-dues',identity,'tasks'],enabled:()=>(showsOverdue||compactHeader||v12)&&!authSignedOut(),
  staleTime:30_000,queryFn:()=>readTasks().catch(()=>[])});
 const lastPage=useRef<PageAnchor|null>(null);
 const last=lastPage.current?.identity===identity?lastPage.current:null;
 const data=schedule.data??(continuity?last?.data:undefined);
 const entries=data?.entries??noEntries,dues=dueQuery.data??emptyCalendarDues;
 const [saving,setSaving]=useState(false),[actionError,setActionError]=useState('');
 const undoVersions=useRef(new Map<string,CalendarBlockRecord>());
 const [pendingMove,setPendingMove]=useState<Move|null>(null),[rollback,setRollback]=useState<Move|null>(null),moving=useRef(false);
 const refresh=()=>{void cache.refresh();void client.invalidateQueries({queryKey:['calendar-dues',identity]});};
 const rawBlocks=data?.blocks??noBlocks;
 const blocks=useMemo(()=>{
  if(!pendingMove||pendingMove.identity!==identity)return rawBlocks;
  const {block,startsAt,endsAt}=pendingMove;
  const adjusted={...block,startsAt,endsAt};
  return rawBlocks.some(item=>item.id===block.id)?rawBlocks.map(item=>item.id===block.id?adjusted:item):[...rawBlocks,adjusted];
 },[pendingMove,rawBlocks,identity]);
 const [now,setNow]=useState(()=>Date.now()),[suggested,setSuggested]=useState<SuggestedBlock[]>([]);
 const [scrub,setScrub]=useState<{date:string;minute:number}|null>(null);
 const [pickingDate,setPickingDate]=useState<boolean|null>(null),[browse,setBrowse]=useState(false),[collapsed,setCollapsed]=useState(v12&&!wideControls);
 // V12: Money dates come from the Calendar menu (frames draw no Money card on the schedule).
 const [moneyDates,setMoneyDates]=useState(false);
 const [addedSlots,setAddedSlots]=useState<ReadonlyMap<string,CalendarBlockRecord>>(new Map()),changingSlot=useRef(false);
 const opener=useRef<HTMLElement|null>(null),[overdueOpen,setOverdueOpen]=useState<boolean|null>(null);
 // The initial action row and grid commit together. Cached or paused reads can
 // still display the saved calendar before network access resumes.
 const waitingOnActions=dueQuery.isPending&&dueQuery.isFetching||overdueTasks.isPending&&overdueTasks.isFetching;
 // OS-F9 (Owner: the Day view kept showing grey blocks): the due rows and overdue tasks are secondary reads (three paged
 // lists); a slow or stalled one no longer holds the day back. After a moment the grid shows and those rows fill in.
 const [actionsLate,setActionsLate]=useState(false);
 useEffect(()=>{
  if(!waitingOnActions){setActionsLate(false);return;}
  const timer=window.setTimeout(()=>setActionsLate(true),ACTIONS_GRACE_MS);
  return ()=>window.clearTimeout(timer);
 },[waitingOnActions]);
 const ready=!!schedule.data&&!schedule.isPlaceholderData&&(!!last||!waitingOnActions||actionsLate);
 const shown=ready?{view,date}:continuity?last:null;
 const swap=useRef<'earlier'|'later'|'view'>('view');
 if(ready&&last){
  if(last.view!==view)swap.current='view';
  else if(last.date!==date)swap.current=date>last.date?'later':'earlier';
 }
 useLayoutEffect(()=>{if(ready&&schedule.data)lastPage.current={view,date,identity,data:schedule.data};},[ready,view,date,identity,schedule.data]);
 const [loadingSignal,setLoadingSignal]=useState<{key:string;at:number}|null>(null);
 const waiting=!ready&&!schedule.isError,waitKey=[identity,view,range.start,range.end].join('|');
 useEffect(()=>{
  setLoadingSignal(null);
  if(!waiting||!continuity)return;
  const timer=window.setTimeout(()=>setLoadingSignal({key:waitKey,at:Date.now()}),durations.skeletonDelay*1000);
  return ()=>window.clearTimeout(timer);
 },[waiting,waitKey,continuity]);
 const loadingAt=waiting&&loadingSignal?.key===waitKey?loadingSignal.at:null;
 const showSkeleton=continuity?loadingAt!==null&&(!shown||shown.view!==view):waiting;
 const anchor=useRef<number|null>(null),reduced=useMotionReduced();
 const paneMotion={swap:swap.current,reduced};
 const handoff=!!location.state?.calendarBlockDraft;
 const [handoffReady,setHandoffReady]=useState<string|null>(null);
 useEffect(()=>{
  if(!handoff||!ready||reduced)return;
  const timer=window.setTimeout(()=>setHandoffReady(location.key),durations.quick*1000);
  return ()=>window.clearTimeout(timer);
 },[handoff,ready,reduced,location.key]);
 const planOpen=params.get('plan')==='1';
 const blockMinutes=lengthFromParam(params.get('len'))??DEFAULT_LENGTH;
 const weekStart=weekStartDay(date,firstDay),cells=useMemo(()=>weekCells(weekStart),[weekStart]);
 const monthStart=date.slice(0,8)+'01';
 const miniMonth=useMemo(()=>{
  if(!desktop)return [];
  const start=weekStartDay(monthStart,firstDay);
  return Array.from({length:42},(_,index)=>{
   const day=shiftDay(start,index);
   return {day,label:formatShortDate(day,{zone})};
  });
 },[desktop,firstDay,monthStart,today,zone]);
 const enter=useEnterMarks(blocks.map(block=>block.id),ready,date+'|'+view);
 useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),30_000);return()=>window.clearInterval(timer);},[]);
 useEffect(()=>{
  if(!continuity||!ready||authSignedOut())return;
  const prefetch=()=>{
   for(const direction of [-1,1]){
    const adjacent=loadRange(view,adjacentPeriod(view,date,direction),zone,firstDay,compactWindow);
    void client.prefetchQuery(calendarRangeQuery(identity,adjacent));
   }
  };
  if(typeof window.requestIdleCallback==='function'){
   const id=window.requestIdleCallback(prefetch,{timeout:400});
   return ()=>window.cancelIdleCallback(id);
  }
  const id=window.setTimeout(prefetch,0);
  return ()=>window.clearTimeout(id);
 },[continuity,ready,view,date,zone,firstDay,compactWindow,identity,client]);
 const projects=useMemo(()=>(home.data?.projects??[]).filter(project=>!project.system),[home.data]);
 const lookOf=useCallback((block:CalendarBlockRecord):BlockLook=>{
  const project=projects.find(candidate=>candidate.id===block.projectId);
  return project?{subjectClass:subjectClass(kitSubject(project.subject.name)),path:project.title}:{subjectClass:'',path:''};
 },[projects]);
 const clock=useMemo(()=>calendarTimeFormatter(zone,clock24h),[zone,clock24h]);
 const shownDay=shown?.date??date,shownView=shown?.view??view;
 const dayRange=useMemo(()=>calendarRange(shownDay,zone),[shownDay,zone]);
 const dayBlocks=useMemo(()=>blocks.filter(block=>block.status!=='cancelled'&&Date.parse(block.endsAt)>Date.parse(dayRange.start)&&Date.parse(block.startsAt)<Date.parse(dayRange.end)),[blocks,dayRange]);
 const dayBlocksOf=(day:string)=>{const shownRange=calendarRange(day,zone);
  return blocks.filter(block=>block.status!=='cancelled'&&Date.parse(block.endsAt)>Date.parse(shownRange.start)&&Date.parse(block.startsAt)<Date.parse(shownRange.end));};
 // B3: one shared overdue count — tasks, deadlines and practice topics together, the same number Today and Tasks show.
 // Hide until tomorrow is kept per owner civil day (the v6 banner's key); the sheet also tells this page at once.
 const [dismissedOverdue,setDismissedOverdue]=useState<string|null>(null);
 const overdueDayKey='lemma.v6.overdue-hidden.'+today;
 const overdueHidden=useMemo(()=>{
  if(dismissedOverdue===identity+':'+today)return true;
  try{return localStorage.getItem(overdueDayKey)==='1';}catch{return false;}
 },[dismissedOverdue,identity,today,overdueDayKey]);
 const overdueCount=useMemo(()=>overdueSummary({tasks:overdueTasks.data??[],dues},zone,new Date(now)).total,[overdueTasks.data,dues,zone,now]);
 const dueToday=useMemo(()=>dueForDay(date,date,zone,dues),[date,zone,dues]);
 const currentPage=useRef({date,view,params});currentPage.current={date,view,params};
 const dueRows=useMemo(()=>dueToday.map(item=><DueRow key={item.key} item={item} zone={zone} projects={projects}/>),[dueToday,zone,projects]);
 function go(key:'view'|'date',value:string){
  const next=new URLSearchParams(params);next.set('view',view);if(three)next.set('span','3');next.set('date',date);next.set(key,value);setParams(next);
 }
 function chooseView(value:string){
  if(v12){const choice=value.toLowerCase();setRemembered(choice);try{localStorage.setItem('lemma.calendar.view',choice);}catch{/* storage unavailable */}}
  const next=new URLSearchParams(params);next.set('date',date);
  if(value==='3 days'){next.set('view','week');next.set('span','3');}
  else{next.set('view',value.toLowerCase());next.delete('span');}
  return navigate({search:'?'+next.toString()});
 }
 function openDay(day:string){
  const next=new URLSearchParams(params);next.set('view','day');next.delete('span');next.set('date',day);next.delete('new');next.delete('edit');next.delete('start');setParams(next);
 }
 function sheetParams(startsAt?:string,edit?:string){
  opener.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
  const next=new URLSearchParams(params);next.set('view',view);next.set('date',date);
  if(edit){next.set('edit',edit);next.delete('new');next.delete('start');}
  else{next.set('new','block');next.delete('edit');if(startsAt)next.set('start',startsAt);else next.delete('start');}
  next.delete('quick');next.delete('task');next.delete('len');next.delete('title');
  setParams(next);
 }
 // Today's links: Triage opens the overdue sheet, Details opens a block, Plan tomorrow plans the next day.
 useEffect(()=>{
  const overdueLink=params.get('overdue')==='1',blockLink=params.get('block'),tomorrow=params.get('plan')==='tomorrow';
  const quick=params.get('quick')==='1';
  if(!overdueLink&&!blockLink&&!tomorrow&&!quick)return;
  const next=new URLSearchParams(params);
  if(quick){next.set('new','block');next.delete('quick');}
  if(overdueLink){setOverdueOpen(true);next.delete('overdue');}
  if(blockLink){next.set('edit',blockLink);next.delete('block');}
  if(tomorrow){next.set('plan','1');next.set('view','day');next.set('date',shiftDay(today,1));}
  setParams(next,{replace:true});
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[params]);
 const restoreFocus=()=>{const target=opener.current;opener.current=null;if(target?.isConnected)target.focus();};
 // N168: tapping logged study opens its session; the id rides in the URL so Back closes the sheet.
 const loggedId=params.get('logged'),loggedEntry=loggedId?entries.find(entry=>entry.id===loggedId)??null:null;
 const [editingEntry,setEditingEntry]=useState<StudyEntryRecord|null>(null);
 function openEntry(entry:StudyEntryRecord){
  opener.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
  const next=new URLSearchParams(params);next.set('logged',entry.id);setParams(next);
 }
 function closeEntry(){const next=new URLSearchParams(params);next.delete('logged');setParams(next,{replace:true});restoreFocus();}
 function adjust(block:CalendarBlockRecord,patch:Pick<CalendarBlockPatch,'startsAt'|'endsAt'>,day?:string){
  if(!patch.startsAt||!patch.endsAt||Date.parse(patch.endsAt)<=Date.parse(patch.startsAt)){
   setActionError('Block must finish after it starts.');return;
  }
  if(patch.startsAt===block.startsAt&&patch.endsAt===block.endsAt)return;
  void saveMove({identity,block,startsAt:patch.startsAt,endsAt:patch.endsAt,day,origin:date});
 }
 async function saveMove(move:Move,retrying=false){
  if(moving.current||changingSlot.current||currentIdentity.current!==move.identity)return;
  moving.current=true;
  const {block,startsAt,endsAt,day,origin}=move,api=getStudyApi(),before={startsAt:block.startsAt,endsAt:block.endsAt};
  setPendingMove(move);setRollback(null);setSaving(true);setActionError('');
  const jump=(destination:string)=>{
   const next=new URLSearchParams(currentPage.current.params);next.set('view','day');next.set('date',destination);setParams(next);
  };
  if(day&&currentPage.current.date===origin&&currentPage.current.view==='day')jump(day);
  function isConflict(error:unknown){
   const reason=error as {code?:string;message?:string}|null;
   return reason?.code==='conflict'||/conflict|version|stale/i.test(reason?.message??'');
  }
  async function save(){
   try{return {moved:(await api.updateCalendarBlock(block.id,block.version,{startsAt,endsAt})).record,confirmed:true};}
   catch(error){
    // A lost response can leave a confirmed move behind. Verify the target after a conflicting retry.
    if(!retrying||!isConflict(error)||currentIdentity.current!==identity)throw error;
    const matching=(await api.listCalendarBlocks(calendarRange(dayKey(new Date(startsAt),zone),zone))).find(candidate=>
     candidate.id===block.id&&candidate.version===block.version+1&&candidate.status===block.status
      &&Date.parse(candidate.startsAt)===Date.parse(startsAt)&&Date.parse(candidate.endsAt)===Date.parse(endsAt));
    if(!matching)throw error;
    return {moved:matching,confirmed:false};
   }
  }
  try{
   const {moved,confirmed}=await save();
   if(currentIdentity.current!==identity)return;
   undoVersions.current.delete(block.id);
   await cache.changeBlock(moved);
   if(!confirmed){notify('The block is already at that time.',{tone:'success'});return;}
   notify(movedLabel(startsAt,endsAt,clock),{tone:'success',action:{label:'Undo',onClick:async()=>{
    try{
     if(currentIdentity.current!==identity)return;
     const newestUndo=undoVersions.current.get(block.id);
     const version=newestUndo&&Date.parse(newestUndo.startsAt)===Date.parse(moved.startsAt)&&Date.parse(newestUndo.endsAt)===Date.parse(moved.endsAt)?newestUndo.version:moved.version;
     const restored=await api.updateCalendarBlock(block.id,version,before);
     undoVersions.current.set(block.id,restored.record);
     await cache.changeBlock(restored.record);
    }catch{notify('Could not undo the move. Reload the calendar and try again.',{tone:'danger'});}
   }}});
  }catch(error){
   if(currentIdentity.current!==identity)return;
   const conflict=isConflict(error);
   setRollback(move);
   if(day&&currentPage.current.date===day&&currentPage.current.view==='day')jump(origin);
   notify(conflict?'This block changed elsewhere. Reload the calendar to try again.':'Could not move the block.',{
    tone:'danger',action:conflict?{label:'Reload',onClick:refresh}:{label:'Retry',onClick:()=>saveMove(move,true)},
   });
  }finally{
   moving.current=false;setPendingMove(null);setSaving(false);
  }
 }
 const dropDay=(block:CalendarBlockRecord,day:string)=>{
  try{adjust(block,moveToDay(block,date,day,0,zone),day);}
  catch{notify('That local time does not exist on the selected day.',{tone:'danger'});}
 };
 const monthWord=monthLabel(date);
 const shiftWindow=(direction:1|-1)=>go('date',shiftDay(date,direction));
 const movePeriod=(direction:1|-1)=>v12&&view==='day'?shiftWindow(direction):three?go('date',shiftDay(date,3*direction)):compactWindow&&!v12?shiftWindow(direction):go('date',adjacentPeriod(view,date,direction));
 const periodName=view==='month'?'month':three?'3 days':(v12&&view==='day'||compactWindow&&!v12)?'day':'week';
 useEffect(()=>setCollapsed(v12&&!wideControls),[view,wideControls,v12]);
 const rankedSlots=(atlas.data?.slots??[]).filter(({slot})=>addedSlots.has(slot.id)
  ||!blocks.some(block=>block.status!=='cancelled'&&Date.parse(block.startsAt)<Date.parse(slot.ends_at)&&Date.parse(block.endsAt)>Date.parse(slot.starts_at)));
 const slotRange=view==='week'?range:dayRange;
 const visibleSlots=rankedSlots.flatMap(({slot}):SuggestedBlock[]=>{
  if(addedSlots.has(slot.id)||Date.parse(slot.starts_at)<Date.parse(slotRange.start)||Date.parse(slot.ends_at)>Date.parse(slotRange.end)
   ||suggested.some(item=>Date.parse(item.start)<Date.parse(slot.ends_at)&&Date.parse(item.end)>Date.parse(slot.starts_at)))return [];
  return [{id:slot.id,start:slot.starts_at,end:slot.ends_at,title:'Study time',busy:saving,onAccept:()=>{void acceptSlot(slot);}}];
 });
 async function acceptSlot(slot:{id:string;starts_at:string;ends_at:string}) {
  if(saving||moving.current||changingSlot.current||addedSlots.has(slot.id))return;
  changingSlot.current=true;setSaving(true);
  try{
   const receipt=await getStudyApi().createCalendarBlock({kind:'study',title:'Study block',startsAt:slot.starts_at,endsAt:slot.ends_at,timeZone:zone});
   setAddedSlots(values=>new Map(values).set(slot.id,receipt.record));await cache.changeBlock(receipt.record);
   notify('Study block added',{tone:'success',action:{label:'Undo',onClick:()=>undoSlot(slot.id,receipt.record)}});
  }catch{notify('Could not add the study block.',{tone:'danger'});}
  finally{changingSlot.current=false;setSaving(false);}
 }
 async function undoSlot(id:string,block:CalendarBlockRecord) {
  if(changingSlot.current||moving.current)return;
  changingSlot.current=true;setSaving(true);
  try{
   await getStudyApi().deleteCalendarBlock(block.id,block.version);
   setAddedSlots(values=>{const next=new Map(values);next.delete(id);return next;});
   await cache.changeBlock({...block,status:'cancelled'});
  }catch{notify('Could not undo the block.',{tone:'danger'});}
  finally{changingSlot.current=false;setSaving(false);}
 }
 const stripDots=(day:string)=>{
  const range=calendarRange(day,zone);
  return dotClasses(blocks.filter(block=>Date.parse(block.startsAt)<Date.parse(range.end)&&Date.parse(block.endsAt)>Date.parse(range.start)),block=>lookOf(block).subjectClass);
 };
 const taskCount=overdueTasks.data?.filter(task=>task.status==='backlog'||task.status==='in_progress').length??0;
 const dateText=view==='month'?monthWord:formatShortDate(date,{zone});
 const dateButtonText=view==='month'?monthLabel(date,'short'):dateText;
 // V12: the strip names the whole period the view shows (spec 7.3; frames cal10-01..05).
 const stripStart=view==='month'?date.slice(0,7)+'-01':view==='week'?(compactWindow&&(three||!v12)?weekWindowStart(date):weekStartDay(date,firstDay)):date;
 const stripEnd=view==='month'?shiftDay(adjacentPeriod('month',stripStart,1),-1):view==='week'?(compactWindow&&(three||!v12)?shiftDay(date,v12?2:1):shiftDay(stripStart,6)):view==='agenda'?shiftDay(date,13):date;
 const stripText=view==='agenda'&&v12?'Agenda':view==='month'?monthWord:view==='day'?dateText:v12?v12RangeLabel(stripStart,stripEnd):civilRangeLabel(stripStart,stripEnd);
 const selectedView=three?'3 days':viewLabel(view);
 const rangeStart=Date.parse(calendarRange(stripStart,zone).start),rangeEnd=Date.parse(calendarRange(stripEnd,zone).end);
 const planned=blocks.filter(block=>block.status==='planned'&&block.kind!=='busy').reduce((sum,block)=>sum+Math.max(0,Math.round((Math.min(rangeEnd,Date.parse(block.endsAt))-Math.max(rangeStart,Date.parse(block.startsAt)))/60000)),0);
 const inPeriod=v12?date===today:view==='month'?today.slice(0,7)===date.slice(0,7):today>=stripStart&&today<=stripEnd;
 const calendarActions:ActionItem[]=[
  {label:'Go to today',icon:<RotateCcw/>,onClick:()=>go('date',today)},
  {label:'Browse day',icon:<Clock/>,onClick:()=>{if(view!=='day')openDay(date);setBrowse(true);}},
  {label:'Plan study tasks',icon:<ListTodo/>,onClick:()=>{const next=new URLSearchParams(params);next.set('plan','1');setParams(next);}},
 ];
 const compactActions:ActionItem[]=[
  {label:'Previous '+periodName,icon:<ChevronLeft/>,onClick:()=>movePeriod(-1)},
  {label:'Next '+periodName,icon:<ChevronRight/>,onClick:()=>movePeriod(1)},
  ...calendarActions.slice(1),
 ];

 const paneKey=showSkeleton?'loading:'+view:shown?shownView+'|'+shownDay:null;
 const skeleton=<CalendarSkeleton view={view} compactWeek={compactWindow} shownAt={loadingAt} shaped={continuity}/>;
 const pane=showSkeleton?skeleton:shown&&<Suspense fallback={skeleton}>
     {shownView==='week'&&<WeekGrid weekStart={weekStartDay(shownDay,firstDay)} date={shownDay} today={today} zone={zone} clock={clock} entries={entries} blocks={blocks} now={now} lookOf={lookOf}
      anchor={continuity?anchor:undefined} pendingId={pendingMove?.identity===identity?pendingMove.block.id:undefined} suggested={[...suggested,...visibleSlots]}
      onWindowShift={compactWindow?shiftWindow:undefined} onDay={openDay} onEdit={block=>sheetParams(undefined,block.id)} onOpenEntry={openEntry}/>}
     {shownView==='month'&&<MonthSection v12={v12} date={shownDay} today={today} zone={zone} firstDay={firstDay} clock={clock} entries={entries} blocks={blocks} dues={dues} lookOf={lookOf}
      onPick={day=>go('date',day)} onOpen={openDay} onEdit={block=>sheetParams(undefined,block.id)}/>}
     {shownView==='agenda'&&<AgendaList date={shownDay} today={today} zone={zone} clock={clock} clock24h={clock24h} entries={entries} blocks={blocks} dues={dues} projects={projects}
      lookOf={lookOf} onEdit={block=>sheetParams(undefined,block.id)} onOpenEntry={openEntry} v12={v12?{firstDay,onPick:day=>go('date',day),onCreate:startsAt=>sheetParams(startsAt)}:undefined} onAdd={day=>{
       const next=new URLSearchParams(params);next.set('view','day');next.set('date',day);next.set('quick','1');next.delete('new');next.delete('edit');next.delete('start');setParams(next);}}/>}
     {shownView==='day'&&<div className="v7-cal-day-stack" onWheel={()=>{if(!compactHeader)setCollapsed(true);}}
      onTouchMove={event=>{if(!compactHeader&&!(event.target as Element).closest('[data-grid-move],[data-grid-resize]'))setCollapsed(true);}}>
      {v12&&zone!==Intl.DateTimeFormat().resolvedOptions().timeZone&&<span className="v7-meta v12-e-zone">{zoneShortName(zone)}</span>}
      <DayGrid calendarOpening emptyHint={dayBlocks.length===0&&savedSlices(entries,dayRange).length===0&&!suggested.length&&!visibleSlots.length} scrubTo={scrub?.date===shownDay?scrub.minute:null} enterOf={enter} suggested={[...suggested,...visibleSlots]}
       draft={ready&&params.get('new')==='block'?{start:quickStart(date,zone,params.get('start')),minutes:blockMinutes}:null}
       date={shownDay} zone={zone} clock={clock} entries={entries} blocks={blocks} busy={saving} now={now} lookOf={lookOf}
       anchor={continuity?anchor:undefined} pendingId={pendingMove?.identity===identity?pendingMove.block.id:undefined} rollback={continuity&&rollback?.identity===identity?rollback:null}
       onCreate={startsAt=>sheetParams(startsAt)} onEdit={block=>sheetParams(undefined,block.id)} onOpenEntry={openEntry} onAdjust={adjust}
       onDropDay={dropDay} onSwipe={direction=>go('date',shiftDay(date,direction))}/>
      {v12&&!desktop&&<p className="v12-cal-help" aria-hidden="true">Tap to edit. Hold to move or create.</p>}
     </div>}
 </Suspense>;
 return <main id="main-content" className="v7-page v7-cal" aria-label="Calendar" data-calendar-view={view}
  data-calendar-continuity={continuity||undefined} data-compact-header={compactHeader||undefined}>
  <HubHeader title="Calendar" titleFollowsTab={false}
   titleControl={!v12&&compactHeader&&<button type="button" className="v7-cal-date-picker" data-v7-state="button"
    aria-label={'Choose date: '+dateText} aria-haspopup="dialog" aria-expanded={!!pickingDate}
    onClick={event=>{event.currentTarget.focus({preventScroll:true});setPickingDate(true);}}><span>{dateButtonText}</span><ChevronDown aria-hidden="true"/></button>}
   control={!v12&&compactHeader&&<CalendarViewControls value={three?'3 days':viewLabel(view)} onChange={chooseView} wide={false} continuity={continuity} actions={compactActions}/>}
   extraAction={v12?<span className="v12-e-more"><BarSlot icon="more" label="Calendar actions" aria-haspopup="menu" aria-expanded={calendarMenu} onClick={event=>{menuTrigger.current=event.currentTarget;setCalendarMenu(true);}}/>{overdueCount>0&&<span className="v12-e-overdue-dot" role="img" aria-label={overdueCount+" overdue (tasks, deadlines and practice)"}/>}</span>:!compactHeader&&<MoreActions label="Calendar actions" title="Calendar" items={[
    ...calendarActions,{label:'Choose date',icon:<CalendarDays/>,onClick:()=>setPickingDate(true)},
    ...(v12&&isFlagOn('money')&&!moneyDates?[{label:'Show money dates',icon:<Landmark/>,onClick:()=>setMoneyDates(true)}]:[]),
   ]}/>}>
   {!v12&&<nav className="v7-hub-tabs" aria-label="Calendar sections">
    <Link to="/calendar" aria-current="page">Schedule</Link>
    <Link to="/tasks" aria-label={compactHeader&&taskCount?'Tasks, '+taskCount+' open':undefined}>Tasks{compactHeader&&taskCount>0&&<> {taskCount}</>}</Link>
   </nav>}
  </HubHeader>
  {v12&&<div className="v12-strip v12-e-calendar-row" role="toolbar" aria-label="Calendar controls" data-v12-chrome="strip">
   <BarSlot icon="chevron-left" label={'Previous '+periodName} onClick={()=>movePeriod(-1)}/>
   <button type="button" className="v12-strip-date" aria-label={'Choose date, '+stripText} aria-haspopup="dialog" aria-expanded={!!pickingDate}
    onClick={event=>{event.currentTarget.focus({preventScroll:true});setMonthChoice(date.slice(0,7));setPickingDate(true);}}>{stripText}</button>
   <BarSlot icon="chevron-right" label={'Next '+periodName} onClick={()=>movePeriod(1)}/>
   <span className="v12-e-calendar-status" aria-live="polite">{!ready?'':planned?formatDuration(planned)+' planned':'Nothing planned'}</span>
   {loadingAt!==null&&shown&&!showSkeleton&&<span className="v7-sr-only" role="status">Updating calendar…</span>}
   <CalendarIcon icon={<WandSparkles aria-hidden="true"/>} label="Plan my day" onClick={calendarActions[2].onClick}/>
   {!inPeriod&&<CalendarIcon icon={<CalendarDays aria-hidden="true"/>} label="Go to today" onClick={()=>go('date',today)}/>}
  </div>}
  {v12&&calendarMenu&&<ActionSheet open onClose={()=>setCalendarMenu(false)} title="Calendar" label="Calendar actions" anchor={()=>menuTrigger.current} items={[
   {label:'Tasks',icon:<ListTodo/>,hint:overdueCount?overdueCount+' overdue (tasks, deadlines and practice)':undefined,onClick:()=>{void navigate('/tasks');}},
   ...v12Views.map(label=>({label,icon:label===selectedView?<Check/>:<CalendarDays/>,hint:label===selectedView?'Current view':undefined,onClick:()=>{void chooseView(label);}})),
   {label:'Time zone',icon:<Globe/>,hint:zone,onClick:()=>setZoneOpen(true)},
   {label:'Calendar settings',icon:<Settings/>,onClick:()=>{void navigate('/settings?section=planning');}},
   ...(isFlagOn('money')&&!moneyDates?[{label:'Show money dates',icon:<Landmark/>,onClick:()=>setMoneyDates(true)}]:[]),
  ]}/>}
  {v12&&<Sheet open={zoneOpen} onClose={()=>setZoneOpen(false)} title="Time zone"><p>{zone}</p><Button onClick={()=>{setZoneOpen(false);void navigate('/settings?section=planning');}}>Calendar settings</Button></Sheet>}
  {!v12&&!compactHeader&&<div className="v7-cal-toolbar" role="group" aria-label="Calendar navigation">
   <CalendarViewControls value={three?'3 days':viewLabel(view)} onChange={chooseView} wide={wideControls} continuity={continuity}/>
   {compactWindow&&<span className="v7-cal-period-label" aria-live="polite">{civilRangeLabel(weekWindowStart(date),shiftDay(date,1))}</span>}
   {loadingAt!==null&&shown&&!showSkeleton&&<span className="v7-cal-updating v7-meta" role="status">Updating…</span>}
   <span className="v7-cal-toolbar-gap" aria-hidden="true"/>
   {view==='day'&&<IconButton label="Browse day" onClick={()=>setBrowse(true)}><Clock aria-hidden="true"/></IconButton>}
   <IconButton label={'Previous '+periodName} onClick={()=>movePeriod(-1)}><ChevronLeft aria-hidden="true"/></IconButton>
   <IconButton label={'Next '+periodName} onClick={()=>movePeriod(1)}><ChevronRight aria-hidden="true"/></IconButton>
  </div>}
  {isFlagOn('money')&&(!v12||moneyDates)&&<MoneyCalendar date={date} view={view} firstDay={firstDay} onClose={v12?()=>setMoneyDates(false):undefined}/>}
  {!v12&&compactHeader&&loadingAt!==null&&shown&&!showSkeleton&&<span className="v7-sr-only" role="status">Updating calendar…</span>}
  {v12&&view==='month'&&<Sheet open={!!pickingDate} title="Choose month" onClose={()=>setPickingDate(false)} footer={<Button disabled={!/^\d{4}-\d{2}$/.test(monthChoice)} onClick={()=>{if(validDayKey(monthChoice+'-01')){go('date',monthChoice+'-01');setPickingDate(false);}}}>Show month</Button>}><label>Month <input type="month" value={monthChoice} onChange={event=>setMonthChoice(event.currentTarget.value)}/></label></Sheet>}
  {v12&&view!=='month'&&pickingDate!==null&&<Suspense fallback={null}><JumpToDate open={pickingDate} date={date} today={today} zone={zone} firstDay={firstDay} dotsOf={stripDots}
   {...v12DaySummary(dayBlocksOf(date))} onClose={()=>setPickingDate(false)} onPick={day=>{setPickingDate(false);go('date',day);}}
   onAgenda={()=>{setPickingDate(false);const next=new URLSearchParams(params);next.set('view','agenda');next.set('date',date);next.delete('span');setParams(next);}}/></Suspense>}
  {!v12&&pickingDate!==null&&<Suspense fallback={null}><DatePicker hideTrigger compact open={pickingDate} onOpenChange={setPickingDate} label="Calendar date" value={date} today={today} onChange={day=>go('date',day)}/></Suspense>}
  {desktop&&<aside className="v7-cal-desktop-panel" data-v7-layer="raised" aria-label="Selected day">
   <h2 className="v7-headline">{monthWord}</h2>
   <div className="v7-mini-month" role="group" aria-label="Choose a date">
    {miniMonth.map(({day,label})=><button key={day} type="button" className="v7-target" data-v7-state="chip" aria-pressed={day===date} aria-current={day===today?'date':undefined}
     data-outside={day.slice(0,7)!==date.slice(0,7)||undefined} aria-label={label} onClick={()=>go('date',day)}>{Number(day.slice(8))}</button>)}
   </div>
   <h3 className="v7-subhead">{formatShortDate(date,{zone})}</h3>
   {dueQuery.isPending?null:dueToday.length?<ul className="v7-mini-dues">{dueRows}</ul>:<p className="v7-meta">Nothing due on this day.</p>}
   {overdueCount>0&&!overdueHidden&&<StatusBadge tone="warning" onClick={()=>setOverdueOpen(true)} label={overdueCount+' overdue. Triage'}>{overdueCount} overdue · Triage</StatusBadge>}
  </aside>}
  {!v12&&view==='day'&&(compactHeader||!collapsed)&&<nav className="v7-cal-strip" aria-label="Week">
   {cells.map(cell=>{const dots=stripDots(cell.day),due=compactHeader&&dueForDay(cell.day,date,zone,dues).length>0;
    return <button key={cell.day} type="button" data-strip-day={cell.day} data-v7-state="chip" aria-label={cell.long+(cell.day===today?', today':'')+(due?', due items':'')} aria-pressed={cell.day===date}
     data-today={cell.day===today?'true':'false'} className="v7-cal-cell" onClick={()=>go('date',cell.day)}>
     <small aria-hidden="true">{cell.initial}</small><span>{cell.number}</span>
     <i aria-hidden="true">{compactHeader?<>
      {dots.map(klass=><span key={klass} className={'v7-cal-day-dot '+klass}/>)}
      {due&&<span className="v7-cal-day-dot" data-due="true"/>}
     </>:dots.map(klass=><SubjectGlyph key={klass} klass={klass}/>)}</i>
    </button>;})}
  </nav>}
  {(view==='day'||view==='week'||view==='agenda'&&!desktop&&overdueCount>0&&!overdueHidden||planOpen)&&<div className="v7-cal-grid-actions" data-view={view} data-v12-planner-only={v12||undefined}>
   {!v12&&ready&&overdueCount>0&&!overdueHidden&&<StatusBadge tone="warning" onClick={()=>setOverdueOpen(true)} label={overdueCount+' overdue. Triage'}>{overdueCount} overdue</StatusBadge>}
   {!v12&&ready&&view==='day'&&!desktop&&dueToday.length>0&&<DayDueDisclosure key={date} count={dueToday.length}>{dueRows}</DayDueDisclosure>}
   {((view==='day'||view==='week')&&date>=today||planOpen)&&<SuggestionsBanner inline hideBanner={v12} date={date} zone={zone} openPlanner={planOpen}
    suggestedTimes={rankedSlots.length>0&&<Disclosure label="Suggested study times"><ul className="v7-cal-ranked-slots" aria-label="Ranked study times">
     {rankedSlots.map(({slot,evidence})=>{
      const added=addedSlots.get(slot.id);
      return <li key={slot.id}>
       <p><strong>{formatShortDate(dayKey(new Date(slot.starts_at),zone),{zone})} · {clock(slot.starts_at)}–{clock(slot.ends_at)}</strong>
        <small>{formatDuration(slot.minutes)} · {evidence}</small></p>
       {added?<span><span role="status">Added</span> <Button small disabled={saving} onClick={()=>{void undoSlot(slot.id,added);}}>Undo</Button></span>
        :<Button small disabled={saving} onClick={()=>{void acceptSlot(slot);}}>Add study block</Button>}
      </li>;
     })}
    </ul></Disclosure>}
    onSuggest={setSuggested} onChanged={refresh}
    onPlannerClosed={()=>{if(!planOpen)return;const next=new URLSearchParams(params);next.delete('plan');setParams(next,{replace:true});}}/>}
  </div>}
  {schedule.isError&&!ready&&<div role="alert" className="v7-alert"><p>Erratum: the calendar didn’t load.</p><Button small onClick={refresh}>Reload</Button></div>}
  {!!actionError&&<div role="alert" className="v7-alert"><p>{actionError}</p><Button small onClick={()=>{setActionError('');refresh();}}>Reload</Button></div>}
  <Sheet open={browse&&view==='day'&&ready} onClose={()=>setBrowse(false)} title="Browse day">
   <RulerSlider label="Time" min={0} max={Math.round((Date.parse(dayRange.end)-Date.parse(dayRange.start))/60000)-5}
    value={scrub?.date===date?scrub.minute:Math.max(0,Math.min(1435,Math.round((now-Date.parse(dayRange.start))/300000)*5))}
    onChange={minute=>setScrub({date,minute})} format={minute=>clock(new Date(Date.parse(dayRange.start)+minute*60000).toISOString())}/>
  </Sheet>
  <div className="v7-cal-content-slot" onTouchStartCapture={event=>{if(!v12||event.touches.length!==2||!['day','week'].includes(view))return;const [a,b]=Array.from(event.touches);pinch.current=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);}}
   onTouchMoveCapture={event=>{if(pinch.current===null||event.touches.length!==2)return;const [a,b]=Array.from(event.touches);const ratio=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)/pinch.current;if(ratio<.75||ratio>1.33){pinch.current=null;const i=three?1:view==='day'?0:2;const next=['Day','3 days','Week'][i+(ratio<.75?1:-1)];if(next)void chooseView(next);}}}
   onTouchEndCapture={()=>{pinch.current=null;}} onTouchCancelCapture={()=>{pinch.current=null;}} data-updating={loadingAt!==null&&shown&&!showSkeleton?true:undefined}>
   {continuity?<Suspense fallback={<div className="v7-cal-pane">{skeleton}</div>}>
    <AnimatedCalendarTransition paneKey={paneKey} busy={!showSkeleton&&!ready} transition={paneMotion}>{pane}</AnimatedCalendarTransition>
   </Suspense>:paneKey!==null&&<div key={paneKey} className="v7-cal-pane">{pane}</div>}
  </div>
  {v12&&ready&&view==='day'&&!desktop&&dueToday.length>0&&<DayDueDisclosure key={date} count={dueToday.length}>{dueRows}</DayDueDisclosure>}
  {overdueOpen!==null&&<Suspense fallback={null}><OverdueSheetV7 open={overdueOpen} dues={dues} zone={zone} onHide={()=>setDismissedOverdue(identity+':'+today)} onClose={()=>setOverdueOpen(false)} onRefresh={refresh}/></Suspense>}
  {loggedEntry&&<Suspense fallback={null}><LoggedSessionSheet key={loggedEntry.id+'-'+loggedEntry.version} entry={loggedEntry} look={lookOf({projectId:loggedEntry.projectId} as CalendarBlockRecord)} zone={zone} clock={clock}
   onClose={closeEntry} onChanged={refresh} onEdit={entry=>{const next=new URLSearchParams(params);next.delete('logged');setParams(next,{replace:true});setEditingEntry(entry);}}/></Suspense>}
  {editingEntry&&<Suspense fallback={null}><EntrySheetV7 key={editingEntry.id+'-'+editingEntry.version} entry={editingEntry} busy={false} zone={zone} onClose={()=>{setEditingEntry(null);restoreFocus();}}
   onChange={async()=>{setEditingEntry(null);refresh();notify('Session updated',{tone:'success'});}}/></Suspense>}
  <BlockSheetActions v7 deleteWithUndo={isFlagOn('v8Look')&&view!=='day'} showLaunchers={false} blocks={blocks} date={date} zone={zone} ready={ready&&(!handoff||reduced||handoffReady===location.key)} startingMinutes={blockMinutes} onRefresh={refresh} onClosed={restoreFocus}/>
 </main>;
}

/** The compact strip uses the same labelled target for mouse, keyboard and touch. */
function CalendarIcon({icon,label,onClick}:{icon:ReactNode;label:string;onClick:()=>void}){
 const [tip,setTip]=useState(false),timer=useRef<number|undefined>(undefined),hide=useRef<number|undefined>(undefined),held=useRef(false);
 useEffect(()=>()=>{window.clearTimeout(timer.current);window.clearTimeout(hide.current);},[]);
 const stop=()=>{window.clearTimeout(timer.current);};
 return <span className="v12-e-cal-icon" data-today-icon={label==='Go to today'||undefined}>
  <BarSlot icon={icon} label={label} onPointerDown={event=>{held.current=false;if(event.pointerType==='touch'){stop();timer.current=window.setTimeout(()=>{held.current=true;setTip(true);window.clearTimeout(hide.current);hide.current=window.setTimeout(()=>setTip(false),1800);},500);}}}
   onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop} onContextMenu={event=>event.preventDefault()}
   onClick={event=>{if(!held.current||event.detail===0){setTip(false);onClick();}held.current=false;}}/>
  {tip&&<span role="tooltip" className="v12-e-cal-tip">{label}</span>}
 </span>;
}

function CalendarViewControls({value,onChange,wide,continuity,actions}:{
 value:string;onChange:(value:string)=>void|Promise<void>;wide:boolean;continuity:boolean;actions?:ActionItem[];
}){
 const [choice,setChoice]=useOptimistic(value);
 const choose=(next:string)=>{
  if(next===choice)return;
  if(!continuity){void onChange(next);return;}
  // Commit only the control's selection at input priority. The grid follows
  // the actual navigation, so Back, cancellation and saved query state agree.
  startTransition(async()=>{setChoice(next);await onChange(next);});
 };
 const options=v12On()?v12Views:views;
 return wide?<Segmented label="Calendar view" options={[...options]} value={choice} onChange={choose}/>
  :<ViewMenu value={choice} options={options} onChange={choose} actions={actions}/>;
}
function CalendarSkeleton({view,compactWeek,shownAt,shaped}:{view:CalendarView;compactWeek:boolean;shownAt:number|null;shaped:boolean}){
 const cells=!shaped?3:view==='month'?42:view==='week'?(compactWeek?21:49):view==='day'?7:4;
 return <div className="v7-cal-skeleton" data-view={shaped?view:undefined} data-compact={compactWeek||undefined} data-loading-surface={shaped?'section':undefined} data-shown-at={shownAt??undefined} role="status" aria-label={shaped?viewLabel(view)+' calendar loading':'Loading calendar'}>
  {Array.from({length:cells},(_,index)=><span key={index} aria-hidden="true"/>)}
 </div>;
}

function DayDueDisclosure({count,children}:{count:number;children:ReactNode}){
 const [open,setOpen]=useState(false);
 return <>
  <StatusBadge tone="info" label={'View '+count+' due '+(count===1?'item':'items')} onClick={()=>setOpen(true)}>{count} due</StatusBadge>
  <Sheet open={open} onClose={()=>setOpen(false)} title="Deadlines and practice">
   {open&&<ul className="v7-ag-list v7-cal-day-dues">{children}</ul>}
  </Sheet>
 </>;
}

/** Month's day list: the picked day's items as Agenda-style rows with an Open day button. */
function MonthSection({v12=false,date,today,zone,firstDay,clock,entries,blocks,dues,lookOf,onPick,onOpen,onEdit}:{
 v12?:boolean;
 date:string;today:string;zone:string;firstDay:number;clock:(instant:string)=>string;entries:StudyEntryRecord[];blocks:CalendarBlockRecord[];dues:CalendarDues;
 lookOf:(block:CalendarBlockRecord)=>BlockLook;onPick:(day:string)=>void;onOpen:(day:string)=>void;onEdit:(block:CalendarBlockRecord)=>void;
}){
 const range=calendarRange(date,zone),items=blocks.filter(block=>block.status!=='cancelled'&&Date.parse(block.endsAt)>Date.parse(range.start)&&Date.parse(block.startsAt)<Date.parse(range.end))
  .sort((a,b)=>a.startsAt.localeCompare(b.startsAt));
 const due=dueForDay(date,date,zone,dues),logged=savedSlices(entries,range);
 return <>
  {v12?<section className="v12-cal-card" aria-label="Calendar month"><div className="v12-cal-card-head"><h2>Calendar month</h2></div>
   <MonthGrid date={date} today={today} zone={zone} firstDay={firstDay} entries={entries} blocks={blocks} dues={dues} lookOf={lookOf} onPick={onPick}/></section>
   :<MonthGrid date={date} today={today} zone={zone} firstDay={firstDay} entries={entries} blocks={blocks} dues={dues} lookOf={lookOf} onPick={onPick}/>}
  <section className="v7-mo-day" aria-label="Selected day">
   <div className="v7-mo-day-head"><h2 className="v7-subhead">{date===today?'Today':formatShortDate(date,{zone})}</h2>
    <button type="button" className="v7-button v7-secondary v7-small" onClick={()=>onOpen(date)}><span>Open day</span></button></div>
   {items.length===0&&due.length===0&&logged.length===0&&<p className="v7-cal-empty">Nothing planned.</p>}
   <ul className="v7-ag-list">{logged.map((slice,index)=><li key={slice.entry.id+':'+index} className="v7-ag-row" data-kind="logged"><span className="v7-ag-time">{clock(slice.start)}–{clock(slice.end)}</span>
     <span className="v7-ag-body"><strong>{slice.entry.intent||'Study'}</strong><small>Logged</small></span></li>)}{items.map(block=>{const look=lookOf(block);
    return <li key={block.id} className={'v7-ag-row '+look.subjectClass} data-kind={block.kind==='busy'?'busy':block.status==='done'?'done':'study'}>
     <button type="button" aria-label={'Edit block '+block.title} onClick={()=>onEdit(block)}><span className="v7-ag-time">{clock(block.startsAt)}–{clock(block.endsAt)}</span>
      <span className="v7-ag-body"><strong>{block.title}</strong><small>{block.kind==='busy'?'Busy':block.status==='done'?'Done':look.path??'Study'}</small></span></button></li>;})}
    {due.map(item=><DueRow key={item.key} item={item} zone={zone}/>)}</ul>
 </section></>;
}
