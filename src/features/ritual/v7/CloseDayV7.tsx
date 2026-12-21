import {Dock} from '../../../ui/v7/Dock';
import {authGeneration} from '../../../data/authBoundary';
import {useStudyUi} from '../../../data/StudyUiRelease';
import {isFlagOn} from '../../../flags';
import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Link,useNavigate,useSearchParams} from 'react-router';
import {Check,Share2,X} from 'lucide-react';
import {getApi} from '../../../data';
import {useHome,useSettings} from '../../../data/hooks';
import {getDayPlanApi,type DayPlanRecord} from '../../../data/day-plans';
import {civilPlanDate} from '../../../data/day-plans/model';
import {getThoughtApi,type ParkedThought} from '../../../data/parked-thoughts';
import {getStudyApi,type StudyEntryRecord} from '../../../data/study';
import type {CalendarBlockRecord} from '../../../data/study/contract';
import {getTaskApi,type TaskRecord} from '../../../data/tasks';
import {ImmersiveHeader} from '../../../app/v7/PageHeaders';
import {Button,Meter as MeterRow,Picker} from '../../../ui/v7/components';
import {AppBar} from '../../../ui/v8';
import {v12On} from '../../../ui/v12/flag';
import {loadSuggestions} from '../../calendar/v7/suggestions';
import {DEFAULT_PLANNING} from '../../planner/model';
import {formatClock,formatDuration,formatShortDate,ownerZone} from '../../../lib/format';
import {useToast} from '../../../ui/Toast';
import {calendarRange} from '../../calendar/model';
import {moveDueToDate} from '../../calendar/deadlines/moveDueToDate';
import {loadAllPracticeTopics} from '../../practice/Page';
import {ownerCivilDate,savedDayFocus,savedFocusTouchesOwnerDay} from '../model';
import {STEPS,blockTomorrow,closeDayPracticeProgress,closeDayRecord,looseEnds,meters,nextDay,type CloseStep,type LooseEnd} from './closeModel';
import {Illustration} from '../../../ui/v7/Illustration';
import {haptic} from '../../../ui/v7/haptics';
import {playSound,soundsOn} from '../../../ui/v7/sounds';
import './close.css';
import {Loader} from '../../../ui/v7/Loader';
import {ProofEnd} from '../../../ui/v7/ProofEnd';

/** LT3 (v7 UX audit r3, Owner decision E20): how long Day closed stays before Today, unless Done is pressed first. The
 *  same with or without motion: reduced motion means less movement, not less time to read the day's ending. */
export const DAY_CLOSED_MS=5000;

interface DayData{plan:DayPlanRecord|null;tasks:TaskRecord[];thoughts:ParkedThought[];saved:StudyEntryRecord[];blocks:CalendarBlockRecord[];
 tomorrow:{title:string;startsAt:string;endsAt:string;suggested:boolean}|null;reviewsDone:number|null;practice:{done:number;due:number}|null}
async function collect<T>(fetch:(cursor:string|null)=>Promise<{items:T[];nextCursor:string|null}>,pages=20):Promise<T[]>{
 const out:T[]=[],seen=new Set<string>();let cursor:string|null=null;
 for(let page=0;page<pages;page++){
  const batch=await fetch(cursor);
  out.push(...batch.items);
  if(!batch.nextCursor)return out;
  if(seen.has(batch.nextCursor)||!batch.items.length)throw new Error('A list did not advance; reload');
  seen.add(batch.nextCursor);cursor=batch.nextCursor;
 }
 throw new Error('A list is too long for this screen');
}

/** PLAN §6.7: Close the day as three steps over the same records as the existing ritual. */
export default function CloseDayV7(){
 const settings=useSettings(),[params]=useSearchParams();
 const zone=ownerZone(settings.data),today=ownerCivilDate(new Date(),zone);
 const given=params.get('date');
 const {date,invalid}=useMemo(()=>{if(given===null)return {date:today,invalid:false};try{return {date:civilPlanDate(given),invalid:false};}catch{return {date:today,invalid:true};}},[given,today]);
 // The day closing lands with the completion haptic (it used to ride on the day-closed animation).
 useEffect(()=>{haptic('complete');},[]);
 return <CloseDayForDate key={JSON.stringify([authGeneration(),date,zone,invalid])}
  date={date} zone={zone} invalid={invalid} settings={settings}/>;
}

function CloseDayForDate({date,zone,invalid,settings}:{
 date:string;zone:string;invalid:boolean;settings:ReturnType<typeof useSettings>;
}){
 const studyRepair=useStudyUi(),v8=isFlagOn('v8Look');
 const navigate=useNavigate(),notify=useToast(),home=useHome();
 // N157 · U4 S3 / V25 (flag v7Qed): Close the day as one page written like a proof: Today, Left open, Tomorrow
 // opens with, and one button "Close the day ∎". Without the flag, the three steps as before.
 const page=isFlagOn('v7Qed');
 const [step,setStep]=useState<CloseStep>(0),[data,setData]=useState<DayData|null>(null),[error,setError]=useState(''),[reload,setReload]=useState(0);
 const [saving,setSaving]=useState(false),[loadError,setLoadError]=useState(''),[closed,setClosed]=useState(false);
 const [editedAim,setAim]=useState<string>(),[editedFirst,setFirst]=useState<string>();
 const ritual=data?.plan?.ritual;
 const aim=editedAim??(typeof ritual?.tomorrowAim==='string'?ritual.tomorrowAim:'');
 const requestedFirst=editedFirst??(typeof ritual?.tomorrowFirstTaskId==='string'?ritual.tomorrowFirstTaskId:data?.plan?.tomorrowFirstTaskId??'');
 const first=data?.tasks.some(task=>task.id===requestedFirst)?requestedFirst:'';
 const busy=saving||Boolean(loadError);
 const timer=useRef<number|null>(null);
 const mounted=useRef(false);
 useLayoutEffect(()=>{
  mounted.current=true;
  return ()=>{mounted.current=false;if(timer.current!==null)window.clearTimeout(timer.current);};
 },[]);
 useEffect(()=>{
  if(invalid||settings.isPending)return;
  let live=true;
  void (async()=>{
   const planZone=zone;
   const plans=await getDayPlanApi().listPlans({from:date,through:date,limit:1});
   const plan=plans.items[0]??null,tz=plan?.timeZone??planZone;
   const [tasks,thoughts]=await Promise.all([
    collect(cursor=>getTaskApi().listTasks({status:['backlog','in_progress'],limit:50,cursor})),
    collect(cursor=>getThoughtApi().listThoughts({status:['open'],limit:50,cursor}),10)]);
   const range=calendarRange(date,tz),baseline=Date.parse(date+'T00:00:00Z');
   const [entries,blocks]=await Promise.all([
    getStudyApi().listStudyEntries({start:new Date(baseline-86_400_000).toISOString(),end:new Date(baseline+2*86_400_000).toISOString()}),
    getStudyApi().listCalendarBlocks(range)]);
   const firstStudy=await getStudyApi().listCalendarBlocks(calendarRange(nextDay(date),tz)).then(list=>list.filter(block=>block.status==='planned'&&block.kind==='study').sort((a,b)=>a.startsAt.localeCompare(b.startsAt))[0]??null).catch(()=>null);
   const tomorrow=firstStudy?{title:firstStudy.title,startsAt:firstStudy.startsAt,endsAt:firstStudy.endsAt,suggested:false}
    :await loadSuggestions(nextDay(date),tz).then(next=>{const place=next.result.placements[0];return place?{title:next.tasks.find(task=>task.id===place.taskId)?.title??'Study task',startsAt:place.start,endsAt:place.end,suggested:true}:null;}).catch(()=>null);
   // Live insights are bounded aggregates without raw rows: count the owner's civil day exactly.
   let reviewsDone:number|null=null;
   try{reviewsDone=await getApi().getReviewCountInRange(range.start,range.end);}
   catch{/* Optional meter. A failed count must not prevent closing the day. */}
   const practice=await loadAllPracticeTopics('active').then(topics=>closeDayPracticeProgress(topics,date,tz,range)).catch(()=>null);
   if(!live)return;
   setData({plan,tasks,thoughts,saved:entries.filter(entry=>savedFocusTouchesOwnerDay(entry,date,tz)),blocks,tomorrow,reviewsDone,practice});
   setLoadError('');
  })().catch(failure=>{if(live)setLoadError(failure instanceof Error?failure.message:'Erratum: the day didn’t load. Try again.');})
   .finally(()=>{if(live)setSaving(false);});
  return()=>{live=false;};
 },[date,zone,invalid,settings.isPending,reload]);
 const tz=data?.plan?.timeZone??zone;
 const {total:studied,byEntry}=useMemo(()=>savedDayFocus(data?.saved??[],date,tz),[data,date,tz]);
 const focusGoal=Math.max(0,Number((settings.data?.planning??DEFAULT_PLANNING).daily_minimum_minutes)||0);
 const rows=useMemo(()=>meters({focus:studied,focusGoal,reviewsDone:data?.reviewsDone??null,reviewsDue:home.data?.due??0,practiceDone:data?.practice?.done??null,practiceDue:data?.practice?.due??0}),[studied,focusGoal,data,home.data]);
 const ends=useMemo(()=>data?looseEnds({date,zone:tz,blocks:data.blocks,tasks:data.tasks,thoughts:data.thoughts}):[],[data,date,tz]);
 async function act(work:()=>Promise<unknown>){
  if(busy)return;
  setSaving(true);setError('');
  try{await work();}catch(failure){setError(failure instanceof Error?failure.message:'Could not save this change.');}
  // Some versioned writes may already have committed. Wait for fresh rows before enabling retry.
  finally{setReload(value=>value+1);}
 }
 const tomorrowDate=nextDay(date),study=getStudyApi();
 const settle=(end:LooseEnd,choice:'tomorrow'|'drop'|'task'|'dismiss')=>act(async()=>{
  if(end.kind==='block'){
   if(choice==='tomorrow')await study.updateCalendarBlock(end.block.id,end.block.version,blockTomorrow(end.block,tz));
   else await study.updateCalendarBlock(end.block.id,end.block.version,{status:'cancelled'});
  }else if(end.kind==='task'){
   await getTaskApi().updateTask(end.task.id,end.task.version,{due:choice==='tomorrow'?moveDueToDate(end.task.due,tomorrowDate,tz):{kind:'none'}});
  }else if(choice==='task')await getThoughtApi().convertToTask(end.thought.id,end.thought.version,{title:end.thought.text.slice(0,120),body:end.thought.text});
  else await getThoughtApi().dismissThought(end.thought.id,end.thought.version);
 });
 const moveAll=()=>act(async()=>{
  // Validate the destination wall times before a spring-forward gap can interrupt a batch of writes.
  const blocks=ends.filter(end=>end.kind==='block').map(({block})=>({block,patch:blockTomorrow(block,tz)}));
  const tasks=ends.filter(end=>end.kind==='task').map(({task})=>({task,due:moveDueToDate(task.due,tomorrowDate,tz)}));
  for(const {block,patch} of blocks)await study.updateCalendarBlock(block.id,block.version,patch);
  for(const {task,due} of tasks)await getTaskApi().updateTask(task.id,task.version,{due});
 });
 async function finish(){
  if(!data||busy)return;
  setSaving(true);setError('');
  try{
   await closeDayRecord(getDayPlanApi(),{plan:data.plan,date,zone:tz,aim,first,taskIds:data.tasks.map(task=>task.id)},plan=>setData(previous=>previous?{...previous,plan}:previous));
   if(!mounted.current)return;
   setClosed(true);
   setSaving(false);
   // N131 · A5: the low chime, when Sounds is on.
   void playSound('chime',soundsOn(settings.data?.ui));
   // LT3 (E20): Day closed stays until Done, or DAY_CLOSED_MS, the same with or without motion.
   if(!studyRepair)timer.current=window.setTimeout(()=>navigate('/'),DAY_CLOSED_MS);
  }catch(failure){setError(failure instanceof Error?failure.message:'Could not close the day.');setReload(value=>value+1);}
 }
 const dayName=invalid?'':formatShortDate(date,{zone});
 // CL2/PA8: when no focus was saved, lead with the day's best real figure instead of "0 min".
 const lead=studied>0?{value:String(Math.round(studied)),unit:'min',line:'of focus saved'}
  :(data?.reviewsDone??0)>0?{value:String(data!.reviewsDone),unit:data!.reviewsDone===1?'review':'reviews',line:'answered today'}
  :(data?.practice?.done??0)>0?{value:String(data!.practice!.done),unit:data!.practice!.done===1?'topic':'topics',line:'practised today'}
  :{value:'0',unit:'min',line:'of focus saved — a rest day counts too'};
 /** N131 · A5′ "Share the page": the closed day as a 1200 × 630 notebook page (the drawing module loads only now). Sharing
  *  stops the walk back to Today, since the learner is still here. */
 async function shareDay(){
  if(timer.current){window.clearTimeout(timer.current);timer.current=0;}
  try{
   const {shareCard}=await import('../../../ui/v7/shareImage');
   if(await shareCard({kind:'day',date:dayName||date,figure:lead.value+' '+lead.unit,line:lead.line,aim})==='saved')notify('Image saved',{tone:'success'});
  }catch{notify('Could not make the image',{tone:'danger'});}
 }
 const leave=<Link className="v7-icon-button" to="/" aria-label="Close"><X aria-hidden="true"/></Link>;
 const dots=<ol className="v7-cd-dots" aria-label={'Step '+(step+1)+' of 3: '+STEPS[step]}>{STEPS.map((name,index)=><li key={name} data-state={index<step?'done':index===step?'now':'next'}><span className="v7-sr-only">{name}</span></li>)}</ol>;
 if(closed)return <main id="main-content" className="v7-cd v7-cd-closed" aria-label="Day closed"><ImmersiveHeader leave={leave} center={dots}/>
  {page&&!v12On()?<ProofEnd large/>:<Illustration name="closed" width={160} className="v7-cd-art"/>}<h1 className="v7-hub-title">Day closed</h1><p className="v7-meta" role="status">See you tomorrow.</p>
  {page&&<div className="v7-progress-stats" aria-label="Day statistics">{[[String(Math.round(studied)),'Minutes'],[String(data?.reviewsDone??0),'Reviews'],[String(data?.practice?.done??0),'Practice topics']].map(([value,label])=><div key={label}><p className="v7-figure-m">{value}</p><p className="v7-meta">{label}</p></div>)}</div>}
  <Button variant="ghost" className="v7-cd-share" onClick={()=>{void shareDay();}}><Share2 aria-hidden="true"/>Share the page</Button>
  <Button variant="primary" className="v7-cd-done" onClick={()=>{if(timer.current)window.clearTimeout(timer.current);navigate('/');}}>Done</Button></main>;
 const already=data?.plan?.status==='closed';
 return <main id="main-content" className="v7-cd" aria-label="Close the day">
  {v8?<AppBar title="Close the day" eyebrow={page?dayName:`Step ${step+1} of 3`} {...(v12On()?{tier:'focus' as const,onClose:()=>{void navigate('/');}}:{onBack:()=>{void navigate('/');}})}/>
    :<ImmersiveHeader leave={leave} center={page?<span className="v7-meta">{dayName}</span>:dots}/>}
  {!v8&&(page||!data)&&<h1 className={'v7-hub-title v7-cd-page-title'+(!data?' v7-sr-only':'')}>Close the day</h1>}
  {invalid&&<p role="alert" className="v7-alert">Choose a real YYYY-MM-DD date.</p>}
  {!!error&&<p role="alert" className="v7-alert">{error}</p>}
  {!!loadError&&<p role="alert" className="v7-alert">{loadError} <Button small disabled={saving} onClick={()=>{setSaving(true);setReload(value=>value+1);}}>Retry</Button></p>}
  {!invalid&&!data&&!loadError&&<Loader className="v7-meta" label="Loading your day…"/>}
  {data&&(page||step===0)&&<section className="v7-cd-step" aria-label={page?'Today':'Today'}>
   {!page&&<p className="v7-eyebrow">{dayName}</p>}
   {page||v8?<h2 className="v7-subhead">Today</h2>:<h1 className="v7-hub-title">Today</h1>}
   <p className="v7-cd-figure" aria-label={lead.value+' '+lead.unit+' '+lead.line}>{lead.value}<small>{'\u00a0'+lead.unit}</small></p>
   <p className="v7-meta">{lead.line}</p>
   {rows.length>0&&<div className="v7-cd-meters">{rows.map(row=><MeterRow key={row.key} label={row.label} value={row.value} max={row.max}/>)}</div>}
   {data.saved.length>0&&<ul className="v7-cd-sessions" aria-label="Sessions">{data.saved.map(entry=><li key={entry.id}><span>{entry.intent||'Study session'}</span><span className="v7-meta">{formatDuration(byEntry.get(entry.id)??0)}</span></li>)}</ul>}
  </section>}
  {data&&(page||step===1)&&<section className="v7-cd-step" aria-label={page?'Left open':'Loose ends'}>
   {page||v8?<h2 className="v7-subhead">{page?'Left open':'Loose ends'}</h2>:<h1 className="v7-hub-title">Loose ends</h1>}
   {ends.length===0?<p className="v7-cd-clear"><span className="v7-qed" aria-hidden="true">∎</span>Nothing left open</p>:<>
    {ends.some(end=>end.kind!=='thought')&&<div className="v7-cd-row-actions"><Button variant="ghost" small disabled={busy} onClick={()=>{void moveAll();}}>Move all to tomorrow</Button></div>}
    <ul className="v7-cd-ends" aria-label="Loose ends">{ends.map(end=><li key={end.kind+end.id}>
     <div><p className="v7-cd-title">{end.title}</p><p className="v7-meta">{end.meta}</p></div>
     <div className="v7-cd-pair">{end.kind==='thought'?<>
      <Button small disabled={busy} aria-label={'Make a task from '+end.title} onClick={()=>{void settle(end,'task');}}>Make a task</Button>
      <Button small variant="ghost" disabled={busy} aria-label={'Dismiss '+end.title} onClick={()=>{void settle(end,'dismiss');}}>Dismiss</Button></>:<>
      <Button small disabled={busy} aria-label={'Move '+end.title+' to tomorrow'} onClick={()=>{void settle(end,'tomorrow');}}>Tomorrow</Button>
      <Button small variant="ghost" disabled={busy} aria-label={'Drop '+end.title} onClick={()=>{void settle(end,'drop');}}>Drop</Button></>}</div></li>)}</ul></>}
  </section>}
  {data&&(page||step===2)&&<section className="v7-cd-step" aria-label={page?'Tomorrow opens with':'Tomorrow'}>
   {page||v8?<h2 className="v7-subhead">{page?'Tomorrow opens with':'Tomorrow'}</h2>:<h1 className="v7-hub-title">Tomorrow</h1>}
   <div className="v7-cd-hero">{data.tomorrow?<><p className="v7-eyebrow">{data.tomorrow.suggested?'Suggested first block':'First block'}</p><p className="v7-cd-title">{data.tomorrow.title}</p>
     <p className="v7-meta">{formatClock(data.tomorrow.startsAt,{zone:tz})}–{formatClock(data.tomorrow.endsAt,{zone:tz})}</p></>:
     <><p className="v7-cd-title">Nothing planned yet</p><Link className="v7-button v7-secondary v7-small" to={'/calendar?view=day&date='+tomorrowDate}><span>Start a plan for tomorrow</span></Link></>}</div>
   <label className="v7-cd-field">Aim for tomorrow<input maxLength={200} placeholder="What will you understand?" value={aim} onChange={event=>setAim(event.target.value)}/></label>
   {data.tasks.length>0&&<Picker label="First task tomorrow" value={first} options={['',...data.tasks.map(task=>task.id)]}
    optionLabel={id=>data.tasks.find(task=>task.id===id)?.title??'Not chosen yet'} onChange={setFirst}/>}
   {already&&<p className="v7-meta" role="status"><Check aria-hidden="true"/> This day is closed.</p>}
  </section>}
  {data&&page&&<Dock inset="edge" className="v7-cd-footer v7-cd-footer-page">
   <Button variant="primary" loading={saving} disabled={already||Boolean(loadError)} onClick={()=>{void finish();}}>{already?'Day already closed':<>Close the day<span className="v7-qed-mark" aria-hidden="true"> ∎</span></>}</Button>
  </Dock>}
  {data&&!page&&<Dock inset="edge" className="v7-cd-footer">
   {step>0?<Button variant="ghost" onClick={()=>setStep((step-1) as CloseStep)}>Back</Button>:<span/>}
   {step<2?<Button variant="primary" onClick={()=>setStep((step+1) as CloseStep)}>Next</Button>
    :<Button variant="primary" loading={saving} disabled={already||Boolean(loadError)} onClick={()=>{void finish();}}>{already?'Day already closed':'Close the day'}</Button>}
  </Dock>}
 </main>;
}
