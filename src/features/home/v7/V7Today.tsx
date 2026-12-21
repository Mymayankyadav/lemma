import {LifeTodayCard} from './LifeTodayCard';
import {useHideLifeOnToday} from '../../life/todayPreference';
import MoneyTodayCard from '../../money/MoneyTodayCard';
import {RadioGroup} from '../../../ui/v7/RadioGroup';
import {Disclosure} from '../../../ui/v7/Disclosure';
import {formatClock,formatShortDate} from '../../../lib/format';
import {NextStep,TodayFirstRun,TodayUpNext} from './NextStep';
import {retryLazy,retryNamed} from '../../../app/lazyModule';
import {Suspense,useCallback,useEffect,useMemo,useRef,useState,useSyncExternalStore,type CSSProperties,type ReactNode} from 'react';
import {haptic} from '../../../ui/v7/haptics';
import {Link,useNavigate,useSearchParams} from 'react-router';
import {BookOpen,Check,ChevronRight,CircleAlert,Clock3,GraduationCap,Inbox,LayoutGrid,ListChecks,Moon,NotebookPen,Pause,Play,Settings} from 'lucide-react';
import {MEANING_ICON} from '../../../ui/v7/meanings';
import {readWeekdayMinutes,weekdayOwner} from '../../../data/study-weekdays';
import {notifyManager,useQuery,useQueryClient} from '@tanstack/react-query';
import {useHome,useSettings} from '../../../data/hooks';
import {authOwner,authSignedOut} from '../../../data/authBoundary';
import type {HomeSummary} from '../../../data/types';
import {getMode} from '../../../data/mode';
import {getStudyApi} from '../../../data/study';
import {getTaskApi,type TaskRecord} from '../../../data/tasks';
import type {PresetRecord} from '../../../data/presets/contract';
import {useToast} from '../../../ui/Toast';
import type {CalendarBlockRecord,StudyEntryRecord} from '../../../data/study/contract';
import {Button} from '../../../ui/v7/Controls';
import {Sheet} from '../../../ui/v7/Sheet';
import {LiveChip,MetaChip,StatusBadge} from '../../../ui/v7/Status';
import {AsOf} from '../../../ui/v7/AsOf';
import {useOnline,useSavedCopyAt} from '../../../ui/v7/savedCopy';
import {DEFAULT_PLANNING} from '../../planner/model';
import {Emblem} from '../../../ui/v7/Emblem';
import {SubjectMark,subjectClass,type Subject} from '../../../ui/v7/Subject';
import {openCalendarAfterSheet} from '../../../app/v7/calendarHandoff';
import {TodayExams} from '../../exam/TodayExams';
import {recentExamReturn} from '../../../../supabase/functions/_shared/exam/return';
import {HubHeader} from '../../../app/v7/PageHeaders';
import {AppBar,Banner,Skeleton,UniversalBarSlot} from '../../../ui/v8';
import {v12On} from '../../../ui/v12/flag';
import {useDevicePrefValue} from '../../../platform/useDevicePref';
import {useReadingIntent} from '../../../app/v7/readingIntent';
import {useSignatureElement,useSignatureNavigation} from '../../../app/v7/signatureTransition';
import {useMinWidth} from '../../../app/v7/useMinWidth';
import {useSurfaceBeta} from '../../../app/surfaceBeta';
import {announceFocusChange,focusClock,focusWord,useActiveFocus,useNow} from '../../../app/v7/focus';
import {kitSubject} from '../../atlas/v7/model';
import {practiceProgress} from '../../practice/progress';
import {useReviewEstimate} from '../../review/v6/estimate';
import {estimatedReviewMinutes} from '../../../lib/insights';
import {QUICK_NO_TIMER,needsRows,offerClose,practiceToday,presetLine,targetDone,targetRows,tasksDueToday} from './needsModel';
import {isFlagOn} from '../../../flags';
import {Ruler} from './Ruler';
import {clockTime,heroState,localDay,localMinute,minutesLabel,nextStudyBlock,startsIn,stripSegment,stripTicks,stripWindow,todayBriefing,todayGreeting,todayLayoutStatus,type HeroState} from './todayModel';
import {useTodayDay} from './useTodayDay';
import TodayNeedsYou from './TodayNeedsYou';
import './today.css';
import {SCENE_FOR, V12Art} from '../../../ui/v12/Artwork';
import {V12Icon} from '../../../ui/v12/icons';
import {v12TodayDate} from './v12Today';
import {settledNowKind} from './nextStepModel';
import {SettledDay,SettledPaths,missedStudyPlan,minutesWithinDay} from './SettledToday';
import {dueDay} from '../../tasks/v7/tasksModel';
import {clearOldTaskDates,dismissOldTasks,oldTodayTasks,readDismissedOldTasks} from './oldTasks';
import {recentSession,recentStorageKey,subscribeRecentSession} from '../../../ui/v7/recentScope';
import {todayActionScope} from './todayNeedsYouActions';
import {useTodayReviewRound} from './useTodayReviewRound';

const MorningBrief=retryNamed(()=>import('../../life/brief/View'),module=>module.MorningBrief);
const BlockSheet=retryLazy(()=>import('../../calendar/block-sheet/BlockSheet'));
const DesktopDayGrid=retryLazy(()=>import('../../calendar/v7/DayGrid'));
function SubjectChip({subject,name}:{subject:Subject;name:string}){
 return <span className={'v7-tag '+subjectClass(subject)}><SubjectMark subject={subject}/><span>{name}</span></span>;
}

/** The workspace observer drops placeholder data on a cold error. Observe the
 * existing owner-cleared Home cache without issuing another Home request. */
function useCachedHome(enabled:boolean){
 const client=useQueryClient();
 const subscribe=useCallback((changed:()=>void)=>enabled?client.getQueryCache().subscribe(notifyManager.batchCalls(event=>{
  if(event.query.queryKey.length===1&&event.query.queryKey[0]==='home')changed();
 })):()=>{},[client,enabled]);
 const snapshot=useCallback(()=>enabled?client.getQueryState<HomeSummary>(['home']):undefined,[client,enabled]);
 return useSyncExternalStore(subscribe,snapshot,snapshot);
}

function TodayAppBar({date,pending,firstRun,longDate,art}:{date:string;pending:number;firstRun:boolean;longDate:string;art?:ReactNode}){
 // V12 (frames today-after and today-first-use, OS-F8 VP10): the hub bar says Today; first use shows its hero scene;
 // the page opens on the long date with Schedule beside it.
 const navigate=useNavigate();
 // OS-F9 (Owner: the "…" sheet with one row, Settings, "looks unfinished"): no frame draws a Today menu, so it holds what
 // Today really has: closing the day, a quick note, the other spaces (the frame "more") and, last, Settings.
 const menu=[
  {label:'Close the day',icon:<Moon/>,onClick:()=>{void navigate('/today/close');}},
  {label:'Quick note',icon:<NotebookPen/>,onClick:()=>{void navigate('/more/notebook');}},
  {label:'All spaces',icon:<LayoutGrid/>,onClick:()=>{void navigate('/more');}},
 ];
 if(v12On())return <div className="v8-today-header v12-today-header">
  <AppBar title="Today" tier="hub" inbox={!firstRun||pending>0} menu={menu}/>
  {art}
  <div className="v12-today-dateline"><span>{longDate}</span>
   <Link className="v12-today-schedule" to="/calendar"><V12Icon name="calendar" size={18}/>Schedule</Link></div>
 </div>;
 return <V8TodayAppBar date={date} pending={pending} firstRun={firstRun}/>;
}
function V8TodayAppBar({date,pending,firstRun}:{date:string;pending:number;firstRun:boolean}){
 const update=useDevicePrefValue<number|null>('updateAvailable',null);
 return <div className="v8-today-header">
  <AppBar title="Today" eyebrow={date}/>
  <nav aria-label="Page actions" className="v8-today-header-actions">
   {(!firstRun||pending>0)&&<Link className="v8-control v8-icon-button" to="/proposals" aria-label={pending?'Inbox, '+pending+' pending':'Inbox'}>
    <span className="v8-icon" aria-hidden="true"><Inbox/>{pending>0&&<span className="v7-count-badge">{pending>99?'99+':pending}</span>}</span>
   </Link>}
   <Link className="v8-control v8-icon-button" to="/settings" aria-label={update!==null?'Settings, a newer version is available':'Settings'}>
    <span className="v8-icon" aria-hidden="true"><Settings/></span>{update!==null&&<span className="v7-update-dot" aria-hidden="true"/>}
   </Link>
  </nav>
 </div>;
}

/** OS-F9 (frame today-loading, Owner: a grey skeleton, then another, then "Finding your next step…" made loading jump): the
 *  loading Today is the frame's: the search field, "Checking your day" with Open calendar, and Ready when you are. The
 *  next-step card keeps the same words while the agenda loads, so nothing changes shape when it arrives. */
function V12TodayLoading(){
 return <>
  <div data-today-lemma-bar=""><UniversalBarSlot placeholder="Search Lemma and the web"/></div>
  <p role="status" className="v7-sr-only">Loading Today</p>
  <div className="v12-today-loading">
  <section className="v12-today-card v12-today-focus" aria-label="Your next step" aria-busy="true">
   <span className="v12-today-eyebrow">Updating today</span>
   <h2>Checking your day</h2>
   <p>Your schedule is loading. Your spaces are still available.</p>
   <div className="v12-today-focus-actions"><Link className="v12-today-primary" to="/calendar">Open calendar<V12Icon name="arrow-right" size={18}/></Link></div>
  </section>
  <section className="v12-today-card v12-today-ready" aria-label="Ready when you are">
   <h2>Ready when you are</h2>
   <p>Your calendar, study paths and saved work remain available.</p>
   <div className="v12-today-ready-tiles">
    <Link to="/calendar"><V12Icon name="calendar"/>Calendar</Link>
    <Link to="/projects"><V12Icon name="study"/>Study</Link>
   </div>
  </section>
  </div>
 </>;
}

/** V12 (frame today-after, .v93-home-row): a tile, a title and its line, and a chevron. */
function TodayRow({to,href,icon,title,line}:{to?:string;href?:string;icon:ReactNode;title:string;line:string}){
 const body=<><span className="v12-today-row-symbol" aria-hidden="true">{icon}</span>
  <span className="v12-today-row-copy"><strong>{title}</strong><small>{line}</small></span><V12Icon name="chevron-right" size={18}/></>;
 return href?<a className="v12-today-row" href={href}>{body}</a>:<Link className="v12-today-row" to={to??'/'}>{body}</Link>;
}

/** PLAN §6.2: Today decides what to do now, in one glance. */
export default function V7Today(){
 const workspaceHome=useHome(),settings=useSettings(),navigate=useNavigate(),notify=useToast();
 const readingIntent=useReadingIntent();
 const online=useOnline(),canLoad=online||getMode()==='demo';
 const desktop=useMinWidth(1100),beta=useSurfaceBeta(),v8=isFlagOn('v8Look');
 const lifeEnabled=isFlagOn('life'),hideLife=useHideLifeOnToday();
 const compactToday=lifeEnabled&&getMode()!=='demo'&&workspaceHome.data?.todayWorkspace!==null;
 const cachedHome=useCachedHome(v8&&compactToday&&workspaceHome.isError&&!workspaceHome.data&&!authSignedOut()&&!!authOwner());
 const home=cachedHome?.data?{...workspaceHome,data:cachedHome.data,dataUpdatedAt:cachedHome.dataUpdatedAt}:workspaceHome;
 const workspace=home.data?.todayWorkspace;
 const money=isFlagOn('money')?home.data?.money:undefined;
 const {entry:observedEntry,loading:focusLoading,remember}=useActiveFocus(compactToday);
 const entry=focusLoading&&compactToday?workspace?.active??null:observedEntry;
 const signature=useSignatureElement('focus'),sharedNavigation=useSignatureNavigation();
 const openFocus=()=>navigate('/focus',{viewTransition:sharedNavigation});
 const now=useNow(entry&&v12On()?1000:30_000),date=new Date(now);
 const zone=workspace?.zone??settings.data?.timeZone??Intl.DateTimeFormat().resolvedOptions().timeZone??'UTC';
 const day=workspace?.day??localDay(zone,date);
 const blockOpener=useRef<HTMLElement|null>(null);
 const [briefOpen,setBriefOpen]=useState(false);
 const [editingBlock,setEditingBlock]=useState<CalendarBlockRecord|null>(null);
 const [busy,setBusy]=useState(false),[actionError,setActionError]=useState(''),[quick,setQuick]=useState(false);
 const [intention,setIntention]=useState(''),[pathId,setPathId]=useState<string|null>(null);
 const [presets,setPresets]=useState<PresetRecord[]>([]),[presetId,setPresetId]=useState<string|null>(null),[showAll,setShowAll]=useState(false);
 const [params,setParams]=useSearchParams();
 useEffect(()=>{if(params.get('quick')!=='1')return;setQuick(true);const next=new URLSearchParams(params);next.delete('quick');setParams(next,{replace:true});},[params,setParams]);
 useEffect(()=>{if(!quick)return;let live=true;void import('../../focus/PresetPicker').then(module=>module.loadActiveFocusPresets()).then(rows=>{if(live)setPresets(rows);}).catch(()=>{});return()=>{live=false;};},[quick]);
 const dayQuery=useTodayDay(day,zone,canLoad&&!compactToday);
 const data=compactToday?workspace:dayQuery.data;
 const error=compactToday?home.isError:dayQuery.isError;
 const reload=async()=>{if(compactToday)await home.refetch();else await dayQuery.refetch();};
 const retryToday=()=>{void home.refetch();if(!settings.data&&settings.isError)void settings.refetch();if(!compactToday)void reload();};
 const projects=useMemo(()=>(home.data?.projects??[]).filter(project=>!project.system&&project.status!=='archived'),[home.data]);
 const projectOf=(id:string|null|undefined)=>projects.find(project=>project.id===id);
 const subjectOf=(id:string|null|undefined)=>{const project=projectOf(id);return {subject:kitSubject(project?.subject.name??''),name:project?.subject.name??''};};
 const blocks=(data?.blocks??[]).slice().sort((a,b)=>Date.parse(a.startsAt)-Date.parse(b.startsAt));
 const next=nextStudyBlock(blocks,now);
 const left=blocks.filter(block=>block.kind==='study'&&block.status==='planned'&&Date.parse(block.endsAt)>now).length;
 const due=home.data?.due??0,pending=home.data?.pendingProposals??0;
 const todayUnavailable=!canLoad||error||home.isError||(!settings.data&&settings.isError);
 // OS-F10 Part D (R6): a warm start draws Today from the saved notebook at once; Settings and the running timer refine it
 // when they arrive. Data fetched in this page load still waits for both, so a cold start's Now card never flips from a guess.
 const warmStart=!!home.data&&!!data&&home.dataUpdatedAt>0&&home.dataUpdatedAt<performance.timeOrigin;
 const baseStatus=todayLayoutStatus({hasHome:!!home.data,hasDay:!!data,settingsPending:canLoad&&!warmStart&&!settings.data&&!!settings.isPending,focusPending:canLoad&&!warmStart&&!compactToday&&focusLoading,unavailable:todayUnavailable});
 const ready=baseStatus==='ready';
 const partial=!!home.data&&(v8?todayUnavailable:!canLoad||error);
 // N151 · AN3: "as of HH:MM" beside the briefing when any of its numbers come from the saved copy, not the server.
 const asOf=useSavedCopyAt(compactToday?[home,settings]:[home,settings,dayQuery]);
 // V03: the same estimate the Review hub prints ("About n min at your pace"); asked for after first paint.
 const savedReviewMinutes=useReviewEstimate(due,ready&&!beta&&!compactToday);
 const reviewMinutes=savedReviewMinutes??(compactToday&&ready?Math.max(1,estimatedReviewMinutes(due)):null);
 const state:HeroState=heroState({session:!!entry,next,now,closed:!!data?.closed,hasPaths:projects.length>0});
 const word=entry?focusWord(entry):null;
 // TD5: the owner's daily focus minimum, or the deployed default (20 min) until it is changed in Settings.
 const planning=settings.data?.planning??DEFAULT_PLANNING;
 const focusGoal=Math.max(0,Number(planning.daily_minimum_minutes)||0);
 const logged=Math.round(data?.logged??0);
 const planned=blocks.filter(block=>block.kind==='study').reduce((sum,block)=>sum+Math.max(0,(Date.parse(block.endsAt)-Date.parse(block.startsAt))/60_000),0);
 const heroLink=entry?.projectId??next?.projectId??null,hero=subjectOf(heroLink);
 async function act(action:()=>Promise<unknown>,after?:()=>void){
  if(busy)return;setBusy(true);setActionError('');
  try{await action();announceFocusChange();void reload();after?.();}
  catch(reason){setActionError(reason instanceof Error?reason.message:'That did not work. Try again.');void reload();}
  finally{setBusy(false);}
 }
 // One tap from a cold open: start the next block (verified against the latest plan) and open Focus.
 const startBlock=(block:CalendarBlockRecord)=>act(async()=>{
  const plan=await import('../V6TodayPlan'),latest=await plan.readTodayPlan(day,zone);
  if(latest.plan?.status==='committed'&&latest.items.some(item=>item.disposition==='placed'&&item.blockId===block.id)){
   remember((await plan.startVerifiedPlannedBlock(day,zone,latest.plan,block)).record);return;
  }
  const study=getStudyApi();
  if(await study.activeStudyEntry())throw Error('Finish or resume your active focus session first.');
  const fresh=latest.blocks.find(item=>item.id===block.id);
  if(!fresh||fresh.status!=='planned'||fresh.version!==block.version)throw Error('This block changed. Refresh Today.');
  remember((await study.startStudyEntry({source:'timer',intent:fresh.title,calendarBlockId:fresh.id,subjectId:fresh.subjectId??null,projectId:fresh.projectId??null,checkpointId:fresh.checkpointId??null,sessionId:fresh.sessionId??null})).record);
 },openFocus);
 const startQuick=()=>act(async()=>{
  const study=getStudyApi();
  if(await study.activeStudyEntry())throw Error('A focus session is already running.');
  const project=projectOf(pathId);
  const preset=presets.find(item=>item.id===presetId);
  remember((await study.startStudyEntry({source:'timer',intent:intention.trim()||preset?.label||'Focused study',projectId:project?.id??preset?.projectId??null,subjectId:project?.subject.id??preset?.subjectId??null,...(preset?{presetId:preset.id}:{})})).record);
 },()=>{setQuick(false);setIntention('');setPresetId(null);openFocus();});
 const toggle=(active:StudyEntryRecord)=>act(async()=>{
  const study=getStudyApi(),fresh=await study.activeStudyEntry();
  if(!fresh||fresh.id!==active.id)throw Error('The session changed on another device.');
  if(fresh.status==='paused')await study.resumeStudyEntry(fresh.id,fresh.version);else await study.pauseStudyEntry(fresh.id,fresh.version);
 });
 const needTasks=useMemo(()=>tasksDueToday(data?.tasks??[],day,zone),[data?.tasks,day,zone]);
 const practice=useMemo(()=>practiceToday(data?.topics??[],day,zone),[data?.topics,day,zone]);
 // V03: the Practice target counts as Close the day does (overdue topics are still owed today).
 const owed=useMemo(()=>practiceProgress(data?.topics??[],day,zone),[data?.topics,day,zone]);
 const targets=targetRows({focus:logged,focusGoal,answered:data?.answered??0,reviewsDue:due,practiceDone:owed.done,practiceDue:owed.due});
 const needs=needsRows({due,tasks:needTasks,topics:practice.due,overdue:data?.overdue??0},4,showAll);
 const hourNow=Math.floor(localMinute(date,zone)/60);
 async function completeTask(task:TaskRecord){
  if(busy)return;setBusy(true);
  try{
   const receipt=await getTaskApi().updateTask(task.id,task.version,{status:'completed'});void reload();
   haptic('check');
   notify('Task completed',{tone:'success',action:{label:'Undo',onClick:()=>{void getTaskApi().updateTask(task.id,receipt.record.version,{status:task.status}).then(()=>reload()).catch(()=>notify('Could not undo that',{tone:'danger'}));}}});
  }catch{notify('Could not complete that task. Try again.',{tone:'danger'});void reload();}finally{setBusy(false);}
 }
 const clock=entry?focusClock(entry,Date.now()):null;
 const briefing=todayBriefing({session:word,nextIn:next&&state==='upcoming'?startsIn(next.startsAt,now):null,studyBlocksLeft:left,due,overdue:data?.overdue??0});
 // PA10/TD6: the strip shows the owner's planning window (widened to fit the day's blocks and now), not 06:00–24:00.
 const windowMinutes=stripWindow({start:planning.window_start,end:planning.window_end,
  blocks:blocks.map(block=>[localMinute(block.startsAt,zone),localMinute(block.startsAt,zone)+(Date.parse(block.endsAt)-Date.parse(block.startsAt))/60_000] as [number,number]),now:localMinute(date,zone)});
 const heroCopy:Record<HeroState,{chip:string;title:string;line:string}>={
  session:{chip:word??'Focus',title:entry?.intent??'',line:clock?(clock.mode==='remaining'?clock.label+' left':clock.label+' focused'):''},
  now:{chip:next?'Now · until '+clockTime(next.endsAt,zone):'',title:next?.title??'',line:next?clockTime(next.startsAt,zone)+'–'+clockTime(next.endsAt,zone)+' · '+minutesLabel((Date.parse(next.endsAt)-Date.parse(next.startsAt))/60_000):''},
  upcoming:{chip:next?startsIn(next.startsAt,now):'',title:next?.title??'',line:next?clockTime(next.startsAt,zone)+'–'+clockTime(next.endsAt,zone)+' · '+minutesLabel((Date.parse(next.endsAt)-Date.parse(next.startsAt))/60_000):''},
  closed:{chip:'Day closed',title:minutesLabel(logged)+' studied today',line:'Rest well. Tomorrow starts from your plan.'},
  free:{chip:'Free '+(localMinute(date,zone)>=1020?'evening':localMinute(date,zone)>=720?'afternoon':'morning'),title:'Nothing planned for the rest of today',line:'A little room to think is a good thing.'},
  first:{chip:'First path',title:'Start your first path',line:'A path gives your ideas a place to grow.'},
 };
 const copy=heroCopy[state];
 const firstRun=state==='first'&&(v8?ready&&due===0:beta&&!!home.data&&canLoad);
 const weekday=useQuery({queryKey:['study-weekdays',weekdayOwner()],queryFn:readWeekdayMinutes,enabled:!v8&&firstRun&&!compactToday&&!!weekdayOwner()});
 const examHome=(ready||partial)&&isFlagOn('examMode')&&home.data?.exam?.sittings.length?home.data:undefined;
 const examRows=beta&&examHome?<TodayExams home={examHome} now={now} rows/>:undefined;
 const nextCommitment=blocks.find(block=>block.status==='planned'&&Date.parse(block.startsAt)>now);
 const shortDate=formatShortDate(day,{zone});
 const clockLabel=formatClock(date,{zone,clock24h:settings.data?.clock24h});
 const todayLabel=beta?shortDate+(firstRun?'':' · '+clockLabel):
  new Intl.DateTimeFormat('en-GB',{timeZone:zone,weekday:'long',day:'numeric',month:'long'}).format(date);
 const nowLeft=stripSegment(localMinute(date,zone),localMinute(date,zone),windowMinutes).left;
 const continuePaths=projects.length>0&&<section className="v7-today-continue" aria-label="Continue">
  <div className="v7-card-heading"><h2>Continue</h2><Link to="/projects">All paths<ChevronRight aria-hidden="true"/></Link></div>
  <div className="v7-today-tiles">{projects.slice(0,beta?3:6).map(project=>{const subject=kitSubject(project.subject.name);
   return <Link key={project.id} className={'v7-today-tile '+subjectClass(subject)} to={'/p/'+encodeURIComponent(project.slug)} {...readingIntent(project.slug)}>
    {beta?<span className="v7-today-tile-progress"><SubjectMark subject={subject}/>{project.done} / {project.total}</span>:
     <span className="v7-today-tile-cover"><Emblem subject={subject} seed={project.id} size={96} tier="tile" animate={false}/></span>}
    <strong>{project.title}</strong><small>{project.current?(beta?'':'Now: ')+project.current.title:'Explore the next checkpoint'}</small>
    <span className="v7-today-tile-meter" role="meter" aria-label={project.title+' progress'} aria-valuemin={0} aria-valuemax={Math.max(1,project.total)} aria-valuenow={project.done}>
     <span style={{width:(project.total?Math.min(100,project.done/project.total*100):0)+'%'}}/></span>
   </Link>;})}</div>
 </section>;
 const dailyTargets=targets.length>0&&<Disclosure label="Daily targets" defaultOpen={!beta} animate={beta}><section className="v7-card" aria-label="Targets">
  {targets.map(row=><div key={row.key} className="v7-today-target"><span>{row.label}</span>
   {targetDone(row)?<span className="v7-notice"><Check aria-hidden="true"/>Done</span>:<span className="v7-meta">{row.value} of {row.max}{row.key==='focus'?' min':''}{row.key==='reviews'&&row.max>row.value?' · '+(row.max-row.value)+' left':''}</span>}
   <span className="v7-today-target-track" data-complete={targetDone(row)?'true':undefined} role="meter" aria-label={row.label} aria-valuemin={0} aria-valuemax={row.max} aria-valuenow={Math.min(row.value,row.max)}>
    <span style={{width:Math.min(100,row.value/row.max*100)+'%'}}/></span>
  </div>)}
 </section></Disclosure>;
 const overview=targets.filter(row=>row.key!=='practice').map(row=>{
  if(row.key==='focus')return 'Focus '+row.value+' / '+row.max+' min';
  return getMode()==='demo'?'Reviews '+row.value+' / '+row.max:row.max+' due for review';
 }).join(' · ');
 // OS-F8 VP10 (Q20): under v12 the body is the frame's grid of cards (today-after): the next small step, Needs you,
 // Next in your day, Goals and habits and Your spaces. The strip, targets, Continue tiles and Life card stay on v8.
 const settledLook=v8&&v12On()&&beta;
 const showBrief=isFlagOn('lifeBriefing')&&!hideLife;
 const currentBlock=next&&Date.parse(next.startsAt)<=now?next:undefined;
 const approachingExam=examHome?.exam?.sittings.filter(s=>s.status==='active'&&s.starts_at&&Date.parse(s.starts_at)>now&&Date.parse(s.starts_at)-now<=7*86400000).sort((a,b)=>Date.parse(a.starts_at!)-Date.parse(b.starts_at!))[0];
 const nowKind=settledNowKind({active:!!entry,block:!!currentBlock,exam:!!approachingExam,due,checkpoint:projects.some(p=>!!p.current),localMinute:localMinute(date,zone),logged,closed:!!data?.closed});
 const afterExam=!!examHome?.exam?.sittings.some(sitting=>sitting.status==='finished'&&recentExamReturn(sitting,now));
 const reviewPreview=useTodayReviewRound(settledLook&&ready&&canLoad&&!workspace&&nowKind==='review',afterExam);
 const layoutStatus=todayLayoutStatus({hasHome:!!home.data,hasDay:!!data,settingsPending:canLoad&&!warmStart&&!settings.data&&!!settings.isPending,focusPending:canLoad&&!warmStart&&!compactToday&&focusLoading,unavailable:todayUnavailable,reviewPending:reviewPreview.pending,reviewFailed:reviewPreview.failed});
 const layoutReady=layoutStatus==='ready',layoutUnavailable=todayUnavailable||layoutStatus==='error';
 const v12Home=settledLook&&layoutReady,v12Grid=v12Home&&!firstRun,v12First=v12Home&&firstRun;
 const oldTaskScope=useSyncExternalStore(subscribeRecentSession,recentSession,recentSession);
 const [,setDismissRevision]=useState(0);
 const oldTaskKey=recentStorageKey('lemma.today.dismissed-old-tasks',oldTaskScope);
 const oldTasks=oldTodayTasks(data?.tasks??[],day,zone,readDismissedOldTasks(localStorage,oldTaskKey));
 const oldIds=new Set(oldTasks.map(task=>task.id));
 async function moveOldTasks(){
  if(busy||!oldTasks.length||oldTaskScope!==recentSession())return;
  const current=todayActionScope();
  setBusy(true);
  try{
   const result=await clearOldTaskDates(getTaskApi(),oldTasks,current);
   if(!current())return;
   void reload();
   if(result.cleared.length)notify(`${result.cleared.length} tasks moved to No date${result.failed?'; some tasks could not be moved':''}.`,{tone:result.failed?'danger':'success',action:{label:'Undo',onClick:()=>{void result.undo().then(restored=>{if(!current())return;void reload();if(restored!==result.cleared.length)notify('Some dates could not be restored because the tasks changed.',{tone:'danger'});});}}});
   else notify('Could not move those tasks. Refresh Today.',{tone:'danger'});
  }finally{setBusy(false);}
 }
 function dismissOldTaskRow(){
  if(!oldTaskKey||oldTaskScope!==recentSession())return;
  try{dismissOldTasks(localStorage,oldTaskKey,oldTasks);setDismissRevision(value=>value+1);}
  catch{notify('Could not save that dismissal on this device.',{tone:'danger'});}
 }
 const extraNeeds = [
  ...(!data?.closed&&missedStudyPlan(blocks,now)?[{key:'behind-plan',title:'Plan is behind',detail:'Re-plan',to:'/calendar?view=day&plan=1'}]:[]),
  ...(workspace?.checkpointSources.checkpoints??[]).filter(cp=>cp.needs_revisit&&!cp.proposed&&(!cp.plan_state||cp.plan_state==='active')).flatMap(cp=>{const path=projectOf(cp.project_id);return path&&!(nowKind==='checkpoint'&&path.current?.code===cp.code)?[{key:'recheck:'+cp.id,title:cp.title,detail:'Recheck due',to:'/p/'+encodeURIComponent(path.slug)+'/cp/'+encodeURIComponent(cp.code)}]:[];}),
  ...(oldTasks.length?[{key:'old-tasks',title:`${oldTasks.length} old ${oldTasks.length===1?'task':'tasks'} · Move to No date?`,detail:'Overdue by more than 7 days',open:()=>{void moveOldTasks();},dismiss:dismissOldTaskRow}]:[]),
  ...(pending>0?[{key:'proposals',title:`${pending} ${pending===1?'proposal':'proposals'}`,detail:'Decide in the Inbox',to:'/proposals'}]:[]),
  ...(showBrief&&hourNow<12?[{key:'brief',title:'Morning brief',detail:'See what matters today',open:()=>setBriefOpen(true)}]:[]),
  ...(data?.tasks??[]).filter(task=>{const dueDate=dueDay(task,zone);return (task.status==='backlog'||task.status==='in_progress')&&!!dueDate&&dueDate<=day&&!oldIds.has(task.id);}).map(task=>({key:task.id,title:task.title,detail:dueDay(task,zone)===day?'Due today':'Overdue',to:'/tasks'})),
  ...(data?.topics??[]).filter(topic=>topic.archivedAt===null&&topic.nextDueDate!==null&&topic.nextDueDate<=day).map(topic=>({key:topic.id,title:topic.title,detail:'Practice due',to:'/practice#topic-'+topic.id})),
 ];
 const needsYou=home.data?<TodayNeedsYou home={home.data} day={day} zone={zone} now={now} hideLife={hideLife||!lifeEnabled}
  extra={extraNeeds} reviewInNow={v12Grid&&nowKind==='review'}
  onRefresh={()=>home.refetch()} onStartReview={()=>navigate('/review?start=1')}/>:null;
 const v12Day=v12Home&&home.data?<>
  <SettledDay home={home.data} day={day} zone={zone} now={now} blocks={blocks} logged={logged} planned={blocks.filter(block=>block.kind==='study'&&block.status!=='cancelled').reduce((sum,block)=>sum+minutesWithinDay(block.startsAt,block.endsAt,day,zone),0)} hideLife={hideLife||!lifeEnabled}
    subjectClassOf={id=>subjectClass(subjectOf(id).subject)} onBlock={(block,opener)=>{blockOpener.current=opener;setEditingBlock(block);}}/>
  <SettledPaths projects={projects} blocks={blocks} entries={data?.entries??[]} day={day} zone={zone}/>
 </>:undefined;
 const nextStepCard=<NextStep key={day} now={now} day={day} zone={zone} clock24h={settings.data?.clock24h??true} localMinute={localMinute(date,zone)} logged={logged} focusMinutes={settings.data?.focusDefaults?.focus_minutes??25}
  due={due} reviewed={data?.answered??0} reviewMinutes={reviewMinutes??10} pending={!!entry} closed={!!data?.closed}
  afterExam={afterExam} reviewPreview={settledLook&&!workspace?reviewPreview:undefined}
  workspace={workspace??undefined} projects={projects} tasks={data?.tasks??[]} commitment={nextCommitment} onCommitmentDetails={(block,opener)=>{blockOpener.current=opener;setEditingBlock(block);}}
  signature={signature} startingFocus={busy} v12={v12Grid} nowKind={nowKind} activeEntry={entry??undefined} activeClock={clock?.label} currentBlock={currentBlock} approachingExam={approachingExam} onStartBlock={block=>{void startBlock(block);}} onToggleFocus={active=>{void toggle(active);}} needsSlot={v12Grid?needsYou:undefined} daySlot={v12Day}
  onFocus={()=>setQuick(true)} onStartFocus={(title,links)=>{void act(async()=>{
    const study=getStudyApi();
    if(await study.activeStudyEntry())throw Error('A focus session is already running.');
    remember((await study.startStudyEntry({source:'timer',intent:title,...links})).record);
  },openFocus);}}/>;
 return <main id="main-content" className="v7-page v7-today" aria-label="Today" data-recommended-step={beta||undefined} data-v12-today={v12Home||(settledLook&&!layoutReady&&!layoutUnavailable)||undefined} data-today-status={layoutStatus}>
  {v8?<div className="v8-today-top">
   <TodayAppBar date={shortDate+' · '+clockLabel} pending={pending} firstRun={firstRun} longDate={v12TodayDate(date,zone)}
    art={firstRun&&!todayUnavailable?<V12Art scene={SCENE_FOR.firstUse} size="hero"/>:undefined}/>
   {!layoutReady&&!layoutUnavailable?(v12On()?<V12TodayLoading/>:<>
    <div aria-hidden="true"><Skeleton rows={1}/></div>
    <Skeleton label="Loading Today"/>
   </>):<>
    <div data-today-lemma-bar="">{v12On()?<UniversalBarSlot placeholder="Search Lemma and the web"/>:<UniversalBarSlot/>}</div>
    {/* V12: a Today that could not load shows the error scene (spec section 10); first use's scene sits under the bar. */}
    {v12On()&&layoutUnavailable&&!home.data&&<V12Art scene={SCENE_FOR.error} size="empty"/>}
    {layoutUnavailable&&<Banner kind={canLoad?'error':'offline'} title={canLoad?'Couldn’t refresh Today':'You’re offline'}
     detail={asOf!==null?'Last updated '+formatClock(new Date(asOf),{zone,clock24h:settings.data?.clock24h}):!canLoad?'Connect to load Today.':undefined}
     onRetry={canLoad?()=>{retryToday();if(reviewPreview.failed)reviewPreview.retry();}:undefined}/>}
    {home.data&&layoutReady&&!v12Grid&&needsYou}
   </>}
  </div>:<HubHeader title={firstRun?'Welcome to Lemma':beta&&localMinute(date,zone)<240?'Still up?':todayGreeting(date,zone)} date={todayLabel} inbox={!firstRun||pending>0} settings display>
   {firstRun&&<p className="v7-today-briefing">Three steps to your first study session.</p>}
   {!beta&&<p className="v7-today-briefing">{ready?briefing:' '}{ready&&asOf!==null&&<> <AsOf at={asOf} zone={zone}/></>}</p>}
  </HubHeader>}
  {!beta&&examHome&&<TodayExams home={examHome} now={now}/>}
  {!layoutReady?<>
   {partial&&home.data&&<>
    <p className="v7-today-briefing">{home.data.due} {home.data.due===1?'card':'cards'} due{home.dataUpdatedAt>0&&<> <AsOf at={home.dataUpdatedAt} zone={zone}/></>}</p>
    {examRows&&<TodayUpNext>{examRows}</TodayUpNext>}
    {continuePaths}
   </>}
   {!v8&&(!canLoad?<p className="v7-subhead">{home.data?'Connect to load today’s schedule.':'Connect once to save Today on this device.'}</p>
    :error||home.error?<div className="v7-alert" role="alert">Couldn't load Today. Your study data is safe.
     <Button small onClick={retryToday}>Retry</Button></div>
    :<div className="v7-today-skeleton" role="status" aria-label="Today loading"><span/><span/><span/></div>)}
  </>:<>
   {v12First?<div className="v12-today-grid">
     <section className="v12-today-card v12-today-focus" aria-label="Your next step" data-v7-signature={signature}>
      <span className="v12-today-eyebrow">Your first study path</span>
      <h2>Begin with one question</h2>
      <p>Choose a topic you want to understand, then give it a little time.</p>
      <div className="v12-today-focus-actions"><Link className="v12-today-primary" to="/projects/new">Start a path<V12Icon name="arrow-right" size={18}/></Link></div>
     </section>
     <section className="v12-today-card v12-today-needs" aria-label="Make it yours">
      <div className="v12-today-card-top"><h2>Make it yours</h2></div>
      <TodayRow to="/settings?section=tutor" icon={<GraduationCap/>} title="Connect your tutor" line="Choose how you want to study"/>
      <TodayRow to="/settings?section=planning&capacity=1" icon={<Clock3/>} title="Set your study time" line="A rhythm that fits your week"/>
      <TodayRow href="?demo=1#/p/real-analysis" icon={<BookOpen/>} title="Explore an example" line="Take a look at Real Analysis"/>
     </section>
     {v12Day}
    </div>
    :v8&&firstRun?<section className="v7-card v8-today-first" aria-label="Your next step" data-v7-signature={signature}>
     <h2 data-v8-card-title="">Plan your day</h2>
     <p>Choose a time for your first study block.</p>
     <Link className="v8-control v8-action-button v8-primary" to="/calendar?view=day">Open calendar</Link>
    </section>:beta?firstRun?<TodayFirstRun configured={workspace?.weekdaysConfigured??(weekday.data!=null)} tutor={Boolean(settings.data?.connectorLastSeenAt)} onFocus={()=>setQuick(true)} signature={signature}/>
    :v12Grid?<div className="v12-today-grid">{nextStepCard}</div>:nextStepCard
    :<section className={'v7-today-hero v7-starfield '+subjectClass(hero.subject)} aria-label="Your next step" data-state={state} data-v7-signature={signature}>
    <div className="v7-today-hero-emblem" aria-hidden="true"><Emblem subject={hero.subject} seed={heroLink??'today'} size={164} animate={false}/></div>
    <div className="v7-today-hero-labels">
     {hero.subject!=='Other'&&(state==='session'||state==='now'||state==='upcoming')&&<SubjectChip subject={hero.subject} name={hero.name}/>}
     {state==='upcoming'||state==='now'||state==='session'?<LiveChip>{copy.chip}</LiveChip>
      :state==='closed'?<span className="v7-badge v7-proof-demonstrated"><span className="v7-proof-symbol" aria-hidden="true">∎</span>{copy.chip}</span>:<MetaChip kind="date">{copy.chip}</MetaChip>}
    </div>
    <h2 className="v7-today-hero-title">{copy.title}</h2>
    {state==='session'&&clock?<div className="v7-today-hero-clock">
     <span className="v7-today-figure">{clock.label}</span><span className="v7-meta">{clock.mode==='remaining'?'left':'focused'}</span>
     {clock.progress!==null&&<span className="v7-today-hero-meter" aria-hidden="true"><span style={{width:Math.round(clock.progress*100)+'%'}}/></span>}
    </div>:<p className="v7-today-hero-line">{copy.line}</p>}
    <div className="v7-today-hero-actions">
     {state==='session'&&entry&&<><Link className="v7-button v7-primary" to="/focus" viewTransition={sharedNavigation}><span>Return to focus</span></Link>
      <button type="button" className="v7-today-round" disabled={busy} onClick={()=>{void toggle(entry);}} aria-label={entry.status==='paused'?'Resume focus':'Pause focus'}>
       {entry.status==='paused'?<Play aria-hidden="true"/>:<Pause aria-hidden="true"/>}</button></>}
     {(state==='now'||state==='upcoming')&&next&&<><Button variant="primary" disabled={busy} onClick={()=>{void startBlock(next);}}>{state==='now'?'Start focus':'Start now'}</Button>
      <Button aria-haspopup="dialog" onClick={event=>{blockOpener.current=event.currentTarget;setEditingBlock(next);}}>Details</Button></>}
     {state==='free'&&<><Link className="v7-button v7-primary" to="/calendar?view=day&plan=1"><span>Plan my day</span></Link>
      <Button onClick={()=>setQuick(true)}>Quick focus</Button></>}
     {state==='closed'&&<Link className="v7-button v7-secondary" to="/calendar?view=day&plan=tomorrow"><span>Plan tomorrow</span></Link>}
     {state!=='free'&&<Button variant="ghost" className="v7-today-quick" onClick={()=>setQuick(true)}>Quick focus</Button>}
     {state==='first'&&<Link className="v7-button v7-primary" to="/projects/new"><span>Start a path</span></Link>}
    </div>
   </section>}
   {!!actionError&&<p className="v7-alert" role="alert">{actionError} <Button small onClick={()=>{void reload();}}>Refresh</Button></p>}
  {state==='first'?!firstRun&&<section className="v7-card v7-today-tips" aria-label="Getting started">
    <h2>Three ways to begin</h2>
    <ol><li>Start a path for what you want to prove.</li><li>Connect your tutor and approve its plan in the Inbox.</li><li>Put a study block on today's calendar.</li></ol>
   </section>:<>
   {v12Grid?null:(beta||isFlagOn('v7Ruler'))?<Ruler window={windowMinutes} now={localMinute(date,zone)}
    compact={beta} summary={beta&&overview?overview:minutesLabel(planned)+' planned · '+minutesLabel(logged)+' done'}
    blocks={blocks.map(block=>{const start=localMinute(block.startsAt,zone);return {id:block.id,start,end:start+(Date.parse(block.endsAt)-Date.parse(block.startsAt))/60_000,
     klass:subjectClass(subjectOf(block.projectId).subject),past:Date.parse(block.endsAt)<=now,title:block.title,busy:block.kind==='busy'};})}>
     {beta&&<nav className="v7-today-glance" aria-label="Needs you">
      {(data?.overdue??0)>0&&<Link className="v7-meta-chip v7-target" data-v7-state="chip" data-tone="warning" to="/calendar?view=day&overdue=1"><CircleAlert aria-hidden="true"/>{data?.overdue} overdue</Link>}
      {needTasks.length>0&&<Link className="v7-meta-chip v7-target" data-v7-state="chip" aria-label={needTasks.length+' tasks due'} to="/tasks"><ListChecks aria-hidden="true"/>{needTasks.length} due</Link>}
      {practice.due.length>0&&<Link className="v7-meta-chip v7-target" data-v7-state="chip" to="/practice"><MEANING_ICON.practice aria-hidden="true"/>Practice due</Link>}
      {pending>0&&<Link className="v7-meta-chip v7-target" data-v7-state="chip" to="/proposals"><Inbox aria-hidden="true"/>{pending} to approve</Link>}
     </nav>}
   </Ruler>:
   <Link to="/calendar?view=day" className="v7-card v7-today-strip-card" aria-label={'Today: '+minutesLabel(planned)+' planned, '+minutesLabel(logged)+' done. Open Calendar Day.'}>
    <span className="v7-card-heading"><h2>Today</h2><span>{minutesLabel(planned)} planned · {minutesLabel(logged)} done<ChevronRight aria-hidden="true"/></span></span>
    <span className="v7-today-strip" aria-hidden="true">
     {blocks.map(block=>{const segment=stripSegment(localMinute(block.startsAt,zone),localMinute(block.startsAt,zone)+(Date.parse(block.endsAt)-Date.parse(block.startsAt))/60_000,windowMinutes);
      return <span key={block.id} data-kind={block.kind} data-past={Date.parse(block.endsAt)<=now||undefined}
       className={'v7-today-strip-block '+subjectClass(subjectOf(block.projectId).subject)} style={{left:segment.left+'%',width:segment.width+'%'} as CSSProperties}/>;})}
     <span className="v7-today-now" style={{left:nowLeft+'%'}}/>
    </span>
    <span className="v7-today-hours" aria-hidden="true">{stripTicks(windowMinutes).map(tick=><span key={tick.label} style={{left:tick.left+'%'}}>{tick.label}</span>)}</span>
   </Link>}
   {!beta&&dailyTargets}
   {!lifeEnabled&&!beta&&money&&<MoneyTodayCard card={money}/>}
   {!beta&&(needs.total>0||pending>0)&&<section className="v7-card v7-today-needs" aria-label="Needs you">
    <h2>Needs you</h2>
    {needs.rows.map(row=>row.kind==='overdue'?<div key="overdue" className="v7-today-need"><StatusBadge tone="warning">{row.count} overdue</StatusBadge><span/>
      <Link className="v7-button v7-ghost v7-small v7-target" data-v7-state="button" data-v7-button-size="small" to="/calendar?view=day&overdue=1"><span className="v7-button-label">Triage</span></Link></div>
     :row.kind==='review'?<div key="review" className="v7-today-need"><MEANING_ICON.review aria-hidden="true"/><span><strong>{row.count} {row.count===1?'card':'cards'} due</strong>{reviewMinutes!==null&&reviewMinutes>0&&<small>about {reviewMinutes} min</small>}</span>
      <Link className="v7-button v7-secondary v7-small" to="/review"><span>Review</span></Link></div>
     :row.kind==='task'?<div key={row.task.id} className="v7-today-need"><span className="v7-check-choice v7-today-check"><input type="checkbox" aria-label={'Complete '+row.task.title} disabled={busy} checked={false} onChange={()=>{void completeTask(row.task);}}/></span>
      <span><strong>{row.task.title}</strong><small>{row.task.priority==='high'?'High · ':row.task.priority==='low'?'Low · ':''}due today{row.task.estimateMinutes?' · '+minutesLabel(row.task.estimateMinutes):''}</small></span><span/></div>
     :<div key={row.topic.id} className="v7-today-need"><MEANING_ICON.practice aria-hidden="true"/><span><strong>{row.topic.title}</strong><small>Practice due today</small></span>
      <Link className="v7-button v7-secondary v7-small" to={'/practice#topic-'+row.topic.id}><span>Practice</span></Link></div>)}
    {needs.hidden>0&&<Button variant="ghost" small onClick={()=>setShowAll(true)}>{'Show all ('+needs.total+')'}</Button>}
    {pending>0&&<Link className="v7-today-need" to="/proposals"><span className="v7-today-fan" aria-hidden="true"><i/><i/><i/></span><span><strong>{pending} {pending===1?'proposal':'proposals'} from your tutor</strong><small>Decide in the Inbox.</small></span><ChevronRight aria-hidden="true"/></Link>}
   </section>}
   {!v12Grid&&continuePaths}
   {examRows&&!(v12Grid&&nowKind==='exam')&&<TodayUpNext>{examRows}</TodayUpNext>}
   {beta&&!v12Grid&&dailyTargets}
   {!lifeEnabled&&beta&&!v12Grid&&money&&<MoneyTodayCard card={money}/>}
   {!beta&&offerClose(hourNow,!!data?.closed)&&<section className="v7-card v7-today-close" aria-label="Close the day">
    <span><strong>{minutesLabel(logged)} studied today</strong><small>Look back and set up tomorrow.</small></span>
    <Link className="v7-button v7-secondary" to="/today/close"><span>Close the day</span></Link></section>}
   </>}
   {lifeEnabled&&!hideLife&&!v12Grid&&<LifeTodayCard life={home.data?.life} money={money} zone={zone}/>}
   {showBrief&&!v12Grid&&<div><Button variant="secondary" onClick={()=>setBriefOpen(true)}>Morning brief</Button></div>}
  </>}
  {desktop&&layoutReady&&data&&!firstRun&&!v12Grid&&<aside className="v7-today-desktop-grid" aria-label="Today's calendar">
   <div className="v7-card-heading"><h2 className="v7-headline">Today</h2><Link to="/calendar?view=day">Open calendar</Link></div>
   <Suspense fallback={<p role="status">Loading today's grid…</p>}><DesktopDayGrid date={day} zone={zone} clock={instant=>clockTime(instant,zone)} entries={data.entries} blocks={data.blocks} now={now} busy={busy}
    lookOf={block=>({subjectClass:subjectClass(subjectOf(block.projectId).subject),path:projectOf(block.projectId)?.title??''})}
    onCreate={startsAt=>navigate('/calendar?view=day&date='+day+'&quick=1&start='+encodeURIComponent(startsAt))}
    onEdit={block=>{blockOpener.current=document.activeElement as HTMLElement;setEditingBlock(block);}}
    onAdjust={(block,patch)=>{void act(()=>getStudyApi().updateCalendarBlock(block.id,block.version,patch));}}
    onDropDay={()=>{}} onSwipe={()=>navigate('/calendar?view=day&date='+day)}/></Suspense>
  </aside>}
  {briefOpen&&isFlagOn('lifeBriefing')&&<Suspense fallback={<p role="status">Opening Life brief…</p>}>
   <MorningBrief onClose={()=>setBriefOpen(false)}/>
  </Suspense>}
  {editingBlock&&<Suspense fallback={null}><BlockSheet v7 focusTitle returnTarget={()=>blockOpener.current} block={editingBlock} date={day} zone={zone}
   onClose={()=>setEditingBlock(null)} onRefresh={()=>{void reload();}}
   onShowInCalendar={(block,draft)=>openCalendarAfterSheet(()=>setEditingBlock(null),()=>{
    const date=localDay(zone,new Date(block.startsAt));
    void navigate('/calendar?view=day&date='+date+'&edit='+encodeURIComponent(block.id),{state:{calendarBlockDraft:draft}});
   })}/></Suspense>}
  <Sheet open={quick} onClose={()=>setQuick(false)} title="Start a focus session" eyebrow="Quick focus"
   footer={<Button variant="primary" disabled={busy||!!entry} onClick={()=>{void startQuick();}}>Start focus</Button>}>
   {entry&&<p role="status" className="v7-disabled-reason">Unavailable · Finish or resume your running session first.</p>}
   <label className="v7-today-field">Intention<input data-v7-autofocus="true" maxLength={200} placeholder="What will you understand?" value={intention} onChange={event=>setIntention(event.target.value)}/></label>
   <RadioGroup label="Session style" className="v7-today-presets" value={presetId} onChange={setPresetId}
    options={[{id:null,...QUICK_NO_TIMER},...presets.map(preset=>({id:preset.id,line:presetLine(preset),label:preset.label}))].map(card=>({
     value:card.id,className:'v7-today-preset',children:<><strong>{card.line}</strong><small>{card.label}</small></>,
    }))}/>
   <RadioGroup label="Path" className="v7-today-path-chips" value={pathId??undefined} onChange={setPathId}
    onActivate={id=>setPathId(pathId===id?null:id)}
    options={projects.map(project=>({value:project.id,className:'v7-filter-chip',
     children:<><SubjectMark subject={kitSubject(project.subject.name)}/>{project.title}</>,
    }))}/>
   {!!actionError&&<p role="alert" className="v7-alert">{actionError}</p>}
  </Sheet>
   <HabitToday/>
 </main>;
}
import {HabitToday} from '../../habits/entry';
