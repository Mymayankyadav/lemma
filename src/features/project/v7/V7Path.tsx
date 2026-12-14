import LazyOverlay from '../../../app/v7/LazyOverlay';
import {afterPaintOnIdle,createLazyModule,lazyFromModule} from '../../../app/lazyModule';
import {useReadingIntent} from '../../../app/v7/readingIntent';
import {useSignatureElement} from '../../../app/v7/signatureTransition';
import {useMinWidth} from '../../../app/v7/useMinWidth';
import {useBaseSurfaceMotion,useSurfaceBeta} from '../../../app/surfaceBeta';
import {CourseContinuation,coursePastDeadline} from '../../exam/CourseContinuation';
import {useExamIdeas} from '../../../data/exam/queries';
import {IdeasList} from '../../exam/IdeasList';
import {PathEstimateDetails} from '../../adaptive/panels/LearningDetails';
import {Dock} from '../../../ui/v7/Dock';
import {useStudyUi} from '../../../data/StudyUiRelease';
import {reviewHref} from '../../../data/review-target';
import {hoursEstimate,usePathEstimates} from '../../adaptive/panels/PathEstimates';
import {Disclosure} from '../../../ui/v7/Disclosure';
import {LemmaError} from '../../../data/api';
import {ProjectScheduler,PlanDisposition,checkpointLabel,inactiveCheckpoint} from '../../adaptive/Views';
import {EmptyMoment} from '../../../ui/v7/EmptyMoment';
import {ProofEnd} from '../../../ui/v7/ProofEnd';
import {lazy,Suspense,useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type ComponentProps,type ReactNode} from 'react';
import {Link,useNavigate,useParams,useSearchParams} from 'react-router';
import {useQueryClient} from '@tanstack/react-query';
import {getApi} from '../../../data';
import {Archive,ChevronDown,ChevronRight,Clock3,Copy,MessageCircle,Pause,Play,RotateCw,Share2} from 'lucide-react';
import {MEANING_ICON} from '../../../ui/v7/meanings';
import {useCheckpoint,useHome,useProject,useSearchCards,useSettings} from '../../../data/hooks';
import {MathText} from '../../../ui/MathText';
import type {CheckpointView,ProjectSummary,SessionSummary,Settings,Source} from '../../../data/types';
import {DetailHeader} from '../../../app/v7/PageHeaders';
import {V12Bar} from '../../../ui/v12/AppBar';
import {PathSectionRows} from './PathSectionRows';
import {v12On} from '../../../ui/v12/flag';
import {V12GoalEntry} from '../../goals/GoalEntry';
import {Margin} from '../../../app/v7/Margin';
import {Button,Card,Chip,Segmented,Skeleton} from '../../../ui/v7/components';
import {useOnline} from '../../../ui/v7/savedCopy';
import {MoreActions} from '../../../ui/v7/ActionSheet';
import {MetaChip,StatusBadge} from '../../../ui/v7/Status';
import {Emblem} from '../../../ui/v7/Emblem';
import {SubjectMark,subjectClass,subjects} from '../../../ui/v7/Subject';
import {planPrompt} from '../../../lib/chat';
import {tutorHref} from '../../tutor/tutorHref';
import {formatMinutes} from '../../../lib/text';
import {groupCheckpointStages,type ProgressStage} from '../../../ui/timeline/progress';
import {useToast} from '../../../ui/Toast';
import {kitSubject} from '../../atlas/v7/model';
import {currentStudyStep,dueTotal,lineEnd,nodeSize,nodeText,shortDate,stageCount,stageLabel,type NodeState} from './pathModel';
import './path.css';
import {isFlagOn} from '../../../flags';
import {syncV8Appearance} from '../../../styles/v8Appearance';
import {cardMode} from '../../../data/exam/contract';
import {getExamApi} from '../../../data/exam/queries';
import {usePathExam} from '../../exam/usePathExam';
import {ModeControl} from '../../exam/ModeControl';
import {PassedExamBanner} from '../../exam/PassedExamBanner';
import {LedgerTab} from '../../exam/LedgerTab';
import {actionTitle} from '../../exam/NextCard';
import {examTutorHref} from '../../exam/model';
import '../../exam/exam.css';

const sourcesModule=createLazyModule(()=>import('./SourcesV7'));
const SourcesPanel=lazy(sourcesModule.read);
export const warmSources=sourcesModule.warm;
const switchPath=createLazyModule(()=>import('../ProjectSwitcher'));
const examSetupModule=createLazyModule(()=>import('../../exam/ExamSetupSheet'));
const LazyExamSetupSheet=lazyFromModule(()=>examSetupModule.read().then(module=>({default:module.ExamSetupSheet})));
/** The exam editor takes over the path menu's scrim. Once its chunk is warm it renders in the same commit as the menu
 *  closes, so the scrim never drops while a module downloads. */
function ExamSetupSheet(props:ComponentProps<typeof LazyExamSetupSheet>){
 const loaded=examSetupModule.peek();
 return loaded?<loaded.ExamSetupSheet {...props}/>:<LazyExamSetupSheet {...props}/>;
}
const tabs=['Plan','Sessions','Sources','Cards','Exam'] as const;
type Tab=typeof tabs[number];
const star='M10 2.2l2.2 5 5.4.5-4.1 3.6 1.2 5.3L10 13.9l-4.7 2.7 1.2-5.3-4.1-3.6 5.4-.5z';

/** The five node marks, each readable by shape before colour. */
function NodeMark({state,beta=false}:{state:NodeState;beta?:boolean}){
 const size=beta?22:nodeSize[state];
 return <svg className="v7-path-node" data-state={state} width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
  {state==='demonstrated'&&<path d={star} className="v7-path-demonstrated"/>}
  {state==='current'&&(beta?<><circle cx="10" cy="10" r="7.3" className="v7-path-ring"/><path d="M10 2.7a7.3 7.3 0 0 0 0 14.6z" className="v7-path-core"/></>:
   <><circle cx="10" cy="10" r="8" className="v7-path-halo"/><circle cx="10" cy="10" r="6.5" className="v7-path-ring"/><circle cx="10" cy="10" r="2.6" className="v7-path-core"/></>)}
  {state==='proposed'&&<circle cx="10" cy="10" r="7" className="v7-path-dashed"/>}
  {state==='up_next'&&(beta?<path d={star} className="v7-path-hollow"/>:<circle cx="10" cy="10" r="6.5" className="v7-path-hollow"/>)}
  {state==='locked'&&<circle cx="10" cy="10" r={beta?5:4} className="v7-path-dim"/>}
 </svg>;
}
/** A folded stage does not build its checkpoint rows until the learner opens it. */
function StageRows({slug,cps,stage,currentIndex,step,end,flags,readingIntent,beta,estimate}:{
 slug:string;cps:CheckpointView[];stage:ProgressStage;currentIndex:number;step:string|null;end:number;
 flags:Settings['flags'];readingIntent:ReturnType<typeof useReadingIntent>;
 beta:boolean;estimate:(checkpoints:readonly CheckpointView[])=>number;
}){
 return <ol>{stage.checkpoints.map((cp,offset)=>{
  const index=stage.start+offset,text=nodeText(cps,index,index===currentIndex?step:null);
  const inactive=inactiveCheckpoint(cp,flags),current=text.state==='current'&&!inactive;
  const href='/p/'+encodeURIComponent(slug)+'/cp/'+encodeURIComponent(cp.code);
  const proposed=text.state==='proposed';
  const review=cp.proposalId?'/proposals/'+encodeURIComponent(cp.proposalId):'/proposals?tab=plan';
  const minutes=beta&&text.state==='up_next'?estimate([cp]):0;
  const supporting=beta?text.detail.replace(/^(Step \d+ of \d+):/,'$1 ·')+(minutes>0?' · ~'+hoursEstimate(minutes):''):
   text.detail.replace(/^Step (\d+) of (\d+):/,'$1/$2 ·');
  const body=<><strong>{cp.title}</strong>
   {(beta||text.state!=='up_next'&&!proposed)&&<small>{checkpointLabel(cp,flags,supporting)}</small>}
   {flags?.scheduler_v2&&<PlanDisposition view={cp}/>}</>;
  return <li key={cp.id} className="v7-path-row" data-adaptive-state={inactive?cp.planState:undefined}
   data-checkpoint-code={cp.code} data-state={text.state} data-reached={index<=end?'true':'false'}>
   <NodeMark state={text.state} beta={beta}/>
   {beta&&proposed?<span className="v7-path-body">{body}</span>:
    <Link className="v7-path-body v7-target" data-v7-state="row" to={href} {...readingIntent(slug,cp.code)}>{body}</Link>}
   {proposed&&(beta?<Link className="v7-path-proposal v7-target" data-v7-state="row" to={review}>Review</Link>:
    <StatusBadge tone="info" to="/proposals?tab=plan">Review</StatusBadge>)}
   {current&&cp.dueCards>0&&<span className={'v7-meta-chip'+(beta?' v7-path-due':'')}>{beta&&<RotateCw size={14} aria-hidden="true"/>}{cp.dueCards} due</span>}
   <span className="v7-sr-only">{checkpointLabel(cp,flags,text.label)}</span>
  </li>;
 })}</ol>;
}
function StageSummary({stage,active,minutes}:{stage:ProgressStage;active:boolean;minutes:number}){
 const {done,total}=stageCount(stage.checkpoints),completed=done===total;
 const count=done+' of '+total,estimate=minutes>0?'~'+hoursEstimate(minutes):null;
 if(active)return <h2 className="v7-path-stage-heading"><span>{stage.name}</span><small>{[count,estimate].filter(Boolean).join(' · ')}</small></h2>;
 const summary=stage.checkpoints.slice(0,3).map(checkpoint=>checkpoint.title);
 if(stage.checkpoints.length>summary.length)summary.push('+'+(stage.checkpoints.length-summary.length)+' more');
 if(estimate&&!completed)summary.push(estimate);
 return <span className="v7-path-stage-summary">
  <NodeMark state={completed?'demonstrated':'locked'} beta/>
  <span><strong>{stage.name}</strong><small>{summary.join(' · ')}</small></span>
  {completed&&<span className="v7-path-stage-done">{count}</span>}
 </span>;
}
function SessionRows({slug,sessions}:{slug:string;sessions:SessionSummary[]}){
 const v8=isFlagOn('v8Look'),[search,setSearch]=useState('');
 if(!sessions.length)return <EmptyMoment title="No sessions yet" action={v8?{label:'Open tutor',to:tutorHref(slug)}:undefined}>
  Continue with your tutor to start an evidence trail.
 </EmptyMoment>;
 const term=search.trim().toLocaleLowerCase();
 const sorted=sessions.filter(session=>!term||`Session ${session.number} ${session.goal??''}`.toLocaleLowerCase().includes(term))
  .sort((a,b)=>Date.parse(b.startedAt)-Date.parse(a.startedAt)||b.number-a.number).slice(0,40);
 return <>
  {v8&&sessions.length>10&&<input type="search" className="v7-field v8-list-search" aria-label="Search sessions" placeholder="Search sessions"
   value={search} onChange={event=>setSearch(event.currentTarget.value)}/>}
  {sorted.length?<ul className="v7-path-sessions" aria-label="Sessions">{sorted.map(session=><li key={session.id}>
  <Link className="v7-target" data-v7-state="row" to={'/s/'+encodeURIComponent(slug)+'/'+session.number}>
   <span><strong>{'Session '+session.number+' · '+(session.minutes===null?session.display:formatMinutes(session.minutes))+' · '+(session.client==='chatgpt'?'ChatGPT':session.client==='claude'?'Claude':'Other')}</strong>
    <small>{shortDate(session.startedAt)}</small></span>
   <em>{session.goal}</em>
   {session.goalMet==='yes'?<Chip kind="status">Goal met</Chip>:<Chip>{session.goalMet==='partial'?'Partly met':session.display==='ended'?'Ended':'Open'}</Chip>}
  </Link>
  </li>)}</ul>:<EmptyMoment title="No matching sessions" action={{label:'Clear search',onClick:()=>setSearch('')}}/>}
 </>;
}
function GoalLine({goal}:{goal:string}){
 const [open,setOpen]=useState(false),[overflow,setOverflow]=useState(false);
 const id=useId(),text=useRef<HTMLParagraphElement>(null);
 useLayoutEffect(()=>{
  const node=text.current;
  if(!node||open)return;
  const measure=()=>{if(node.isConnected)setOverflow(node.scrollHeight>node.clientHeight+1);};
  measure();
  const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure);
  observer?.observe(node);
  void document.fonts?.ready.then(measure);
  return()=>observer?.disconnect();
 },[goal,open]);
 return <div className="v7-path-goal-line">
  <p ref={text} id={id} className="v7-path-goal" data-open={open||undefined}>{goal}</p>
  {(overflow||open)&&<Button variant="ghost" className="v7-path-goal-more" aria-expanded={open} aria-controls={id}
   onClick={()=>setOpen(value=>!value)}>{open?'Less':'More'}<ChevronDown size={16} aria-hidden="true"/></Button>}
 </div>;
}

function PathMeter({title,done,total,summary,beta=false}:{title:string;done:number;total:number;summary?:ReactNode;beta?:boolean}){
 const count=done+' of '+total;
 return <div className="v7-path-meter">
  {beta&&<div className="v7-path-progress-label"><span aria-hidden="true">{count}</span>{summary}</div>}
  <span role="meter" aria-label={title+' progress'} aria-valuemin={0} aria-valuemax={Math.max(1,total)} aria-valuenow={done} aria-valuetext={count}>
   <span style={{width:(total?Math.min(100,done/total*100):0)+'%'}}/>
  </span>
  {!beta&&<strong aria-hidden="true">{done}/{total}</strong>}
 </div>;
}

function PlanOverview({slug,title,subject,done,total,sessions,sources,onTab,beta,summary}:{slug:string;title:string;subject:number;done:number;total:number;
 sessions:SessionSummary[];sources:Source[];onTab:(value:Tab)=>void;beta:boolean;summary?:ReactNode;
}){
 const recent=[...sessions].sort((a,b)=>Date.parse(b.startedAt)-Date.parse(a.startedAt)||b.number-a.number).slice(0,3);
 return <aside className="v7-path-overview" aria-label="Path overview">
  <Card heading="h2" title="Progress" subject={subject}><PathMeter title={title} done={done} total={total} beta={beta} summary={summary}/></Card>
  <Card heading="h2" title="Sessions" action={recent.length>0?<Button variant="ghost" size="small" onClick={()=>onTab('Sessions')}>All sessions</Button>:undefined}>
   {recent.length>0?<ul>{recent.map(session=><li key={session.id}>
    <Link className="v7-target" data-v7-state="row" to={'/s/'+encodeURIComponent(slug)+'/'+session.number}>
     Session {session.number} <small>{shortDate(session.startedAt)}</small>
    </Link>
   </li>)}</ul>:<p className="v7-meta">No sessions yet</p>}
  </Card>
  <Card heading="h2" title="Sources" action={<Button variant="ghost" size="small" onClick={()=>onTab('Sources')}>Open sources</Button>}>
   {sources.length>0?<ul>{sources.slice(0,3).map(source=><li key={source.id} className="v7-meta">{source.short||source.title}</li>)}</ul>
    :<p className="v7-meta">No sources yet</p>}
  </Card>
 </aside>;
}
/** The path's own cards, first twelve by number; the library has the rest. */
function PathCards({slug}:{slug:string}){
 const cards=useSearchCards('',slug),project=useProject(slug);
 // V18: a card names its checkpoint by title, never its code.
 const cpTitle=(code:string)=>project.data?.checkpoints.find(cp=>cp.code===code)?.title;
 if(cards.isPending)return <Skeleton/>;
 if(cards.error)return <p className="v7-path-cards-empty" role="alert">Erratum: cards didn’t load. Try again.</p>;
 const rows=cards.data??[];
 if(!rows.length)return <p className="v7-path-cards-empty">No cards on this path yet.</p>;
 return <ul className="v7-path-cardlist" aria-label="Cards on this path">{rows.slice(0,12).map(card=><li key={card.noteNo}>
  <Link className="v7-target" data-v7-state="row" to={'/cards/'+card.noteNo}><span className="v7-path-card-front"><MathText source={card.front}/></span>
   <small>{card.checkpointCode&&cpTitle(card.checkpointCode)?cpTitle(card.checkpointCode)+' · ':''}{card.due?'due '+shortDate(card.due):'new'}</small></Link></li>)}
  {rows.length>12&&<li className="v7-path-cards-empty">{rows.length-12} more in the card library.</li>}</ul>;
}
/** PLAN §6.9: the path as a constellation, with the primary action in a sticky bar. */
/** A 20 px progress ring for the collapsed Path bar. */
function ProgressRing({done,total}:{done:number;total:number}){
 const r=8,c=2*Math.PI*r,share=total?Math.min(1,done/total):0;
 return <svg className="v7-progress-ring" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r={r} fill="none" strokeWidth="2.5" className="v7-progress-ring-track"/>
  <circle cx="10" cy="10" r={r} fill="none" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c*(1-share)} transform="rotate(-90 10 10)" className="v7-progress-ring-fill"/></svg>;
}
export default function V7Path({selectedSlug}:{selectedSlug?:string}={}){
 const studyRepair=useStudyUi(),readingIntent=useReadingIntent();
 const beta=useSurfaceBeta();
 const room=isFlagOn('v7Room');
 const {slug:raw}=useParams(),slug=selectedSlug??raw??'',query=useProject(slug),home=useHome(),settings=useSettings(),notify=useToast();
 const signature=useSignatureElement('path',slug,'detail');
 const wide=useMinWidth(1100),sectionMotion=useBaseSurfaceMotion();
 const [params,setParams]=useSearchParams(),navigate=useNavigate(),queryClient=useQueryClient();
 const pathRoot=useRef<HTMLElement>(null);
 const [switcher,setSwitcher]=useState(false),[setup,setSetup]=useState(false),[modeBusy,setModeBusy]=useState(false);
 const examEnabled=isFlagOn('examMode'),exam=usePathExam(query.data?.project.id??'',slug,params.get('examSitting'),examEnabled);
 const sitting=exam.sitting,hasExam=examEnabled&&!!sitting;
 const ideas=useExamIdeas(query.data?.project.id??'',exam.owner,examEnabled);
 const visibleIdeas=ideas.data?.filter(idea=>idea.status!=='dismissed')??[];
 const showIdeas=examEnabled&&(visibleIdeas.length>0||exam.sittings.some(item=>item.status==='active')||params.get('cards')==='ideas');
 const inIdeas=showIdeas&&params.get('cards')==='ideas';
 const requested=params.get('tab');
 const tab:Tab=tabs.find(item=>item.toLowerCase()===requested&&(item!=='Exam'||examEnabled&&(hasExam||exam.loading||!!exam.loadError)))??'Plan';
 const [panelVisit,setPanelVisit]=useState({slug,tab,changedTab:false});
 if(panelVisit.slug!==slug||panelVisit.tab!==tab)setPanelVisit({slug,tab,changedTab:panelVisit.slug===slug});
 const animatePanel=sectionMotion&&panelVisit.changedTab;
 useEffect(()=>{if(tab==='Sources')sourcesModule.warm();},[tab]);
 const online=useOnline(),data=query.data,cps=useMemo(()=>data?.checkpoints??[],[data]);
 const pathView=tab==='Plan'&&cps.length?'map':tab.toLowerCase();
 const v8=isFlagOn('v8Look');
 useLayoutEffect(()=>{if(v8)syncV8Appearance();},[v8,slug,pathView]);
 useEffect(()=>examEnabled&&online?afterPaintOnIdle(examSetupModule.warm):undefined,[examEnabled,online]);
 const waitingForExam=examEnabled&&online&&!!exam.owner&&(exam.loading||exam.evidencePending);
 // The active exam panel sits above the tabs. Commit them together so late exam data cannot move the Plan.
 const waitingForSections=waitingForExam&&(!beta||tab==='Exam'||exam.loading||sitting?.status==='active');
 const sideOverview=wide&&tab==='Plan'&&!v12On();
 const estimates=usePathEstimates(cps),stages=useMemo(()=>groupCheckpointStages(cps),[cps]);
 const currentIndex=cps.findIndex(cp=>cp.ui==='now'),current=currentIndex>=0?cps[currentIndex]:null;
 const needsDetail=!!current&&(hasExam||current.currentStepText===undefined);
 const detail=useCheckpoint(slug,needsDetail?current.code:'');
 const step=current?(current.currentStepText??detail.data?.steps[currentStudyStep(current).index]??null):null;
 useEffect(()=>{
  if(!room||!data||tab!=='Plan'||!current||window.innerWidth<700||beta)return;
  const frame=requestAnimationFrame(()=>{
   const row=document.querySelector<HTMLElement>('.v7-path-row[data-state="current"]'),box=row?.getBoundingClientRect();
   // Keep the current checkpoint in view without scrolling when it already fits.
   if(row&&box&&(box.top<56||box.bottom>innerHeight-92))row.scrollIntoView({block:'nearest',behavior:'instant'});
  });
  return()=>cancelAnimationFrame(frame);
 },[room,!!data,slug,tab,current?.id,beta]);
 const unavailable=query.error instanceof LemmaError&&['not_found','auth'].includes(query.error.code);
 const signaturePath=signature&&query.isPending?queryClient.getQueryData<ProjectSummary[]>(['projects'])?.find(project=>project.slug===slug):undefined;
 if(!data||unavailable)return <main id="main-content" ref={pathRoot} className="v7-page v7-path" aria-label="Path"><DetailHeader title="Path" back="/projects"/>
  {signaturePath&&<header className="v7-path-head" data-v7-signature={signature}>
   <span className="v7-path-emblem" aria-hidden="true"><Emblem subject={kitSubject(signaturePath.subject.name)} seed={signaturePath.id} size={40} tier="tile" animate={false}/></span>
   <h1 className="v7-hub-title">{signaturePath.title}</h1>
  </header>}
  {!online?<EmptyMoment heading="h1" title="Connect to open this path." action={{label:'Back to Paths',to:'/projects'}}/>
   :query.isPending?<><Skeleton/><Skeleton/></>
   :query.error instanceof LemmaError&&query.error.code==='not_found'?<EmptyMoment heading="h1" title="This path doesn't exist." action={{label:'Back to Paths',to:'/projects'}}/>
   :<div role="alert" className="v7-path-empty"><h1>Could not open this path.</h1><Button onClick={()=>{void query.refetch();}}>Try again</Button></div>}</main>;
 const project=data.project,subject=kitSubject(data.subject.name),klass=subjectClass(subject);
 const end=lineEnd(cps),flags=settings.data?.flags;
 const due=dueTotal(cps),cards=home.data?.projects.find(item=>item.id===project.id)?.cardsCount??0;
 const targetDate=(examEnabled?project.deadlineAt:null)??project.targetDate;
 const target=targetDate?shortDate(targetDate):'';
 const remaining=estimates.total>0?'about '+hoursEstimate(estimates.total)+' left':null;
 const pathTiming=[target?'Target '+target:null,remaining].filter(Boolean).join(' · ');
 const scheduleHref='/settings?section=planning&capacity=1';
 async function setStatus(status:'active'|'paused'|'archived',message:string){
  const prior=project.status,apply=async(value:typeof status|typeof prior)=>{
   await getApi().updateProject(project.id,{status:value as 'active'|'paused'|'archived'});
   await Promise.all([query.refetch(),queryClient.invalidateQueries({queryKey:['home']}),queryClient.invalidateQueries({queryKey:['projects']})]);
  };
  try{
   await apply(status);
   notify(message,{tone:'success',action:{label:'Undo',onClick:()=>{void apply(prior).catch(()=>notify('Could not undo',{tone:'danger'}));}}});
   if(status==='archived')navigate('/projects');
  }catch{notify('Could not update this path',{tone:'danger'});}
 }
 /** N131 · A5′ "Share the page": a completed path as a 1200 × 630 notebook-page image (the drawing module loads only now). */
 async function sharePath(){
  try{
   const {shareCard}=await import('../../../ui/v7/shareImage');
   const outcome=await shareCard({kind:'path',title:project.title,subject:subject==='Other'?data!.subject.name:subject,done:data!.done,total:data!.total,date:shortDate(new Date().toISOString())});
   if(outcome==='saved')notify('Image saved',{tone:'success'});
  }catch{notify('Could not make the image',{tone:'danger'});}
 }
 function setTab(label:string,sittingId?:string){
  const next=new URLSearchParams(params),value=label.split(' ')[0].toLowerCase();
  if(value==='plan')next.delete('tab');else next.set('tab',value);
  if(sittingId)next.set('examSitting',sittingId);
  setParams(next);
 }
 async function changeMode(active:boolean){
  try{
   setModeBusy(true);
   await exam.change({operation:active?'activate':'pause'});
   setTab(active?'Exam':'Plan');
  }catch(error){notify(error instanceof Error?error.message:'Could not switch study mode.',{tone:'danger'});}
  finally{setModeBusy(false);}
 }
 const visibleTabs=tabs.filter(item=>item!=='Exam'||tab==='Exam'||hasExam&&(!beta||sitting.status==='active'));
 const counts:Record<Tab,string>={Plan:'Plan',Sessions:beta?'Sessions '+data.sessions.length:'Sessions',
  Sources:beta?'Sources '+data.sources.length:'Sources',Cards:beta?'Cards '+cards:'Cards',Exam:'Exam'};
 const label=counts[tab];
 const studyZone=settings.data?.timeZone??sitting?.time_zone??Intl.DateTimeFormat().resolvedOptions().timeZone;
 const needsNextCourseDate=sitting?.status==='finished'&&coursePastDeadline(project,studyZone,settings.data?.rolloverHour??4,exam.now);
 const nextCodes=new Set(cps.slice(Math.max(0,currentIndex),Math.max(0,currentIndex)+3).map(cp=>cp.code));
 const nextConcepts=[...new Set([...(detail.data?.concepts.map(item=>item.slug)??[]),
  ...sitting?.blueprint.flatMap(row=>row.checkpoints?.some(code=>nextCodes.has(code))?row.concepts??[]:[])??[]])];
 function chooseCards(value:string){
  const next=new URLSearchParams(params);
  if(value.startsWith('Ideas'))next.set('cards','ideas');else {next.delete('cards');next.delete('idea');}
  setParams(next);
 }
 return <main id="main-content" ref={pathRoot} className={'v7-page v7-path '+klass} aria-label="Path" data-path-view={v8?pathView:undefined}>
  {v12On()&&tab!=='Plan'?<V12Bar tier="detail" title={tab} sub={project.title} onBack={()=>setTab('Plan')}/>:<DetailHeader title={project.title} back="/projects" parent={v12On()&&hasExam&&tab==='Exam'&&sitting.status==='active'?'Exam':undefined} compact={<><Emblem subject={subject} seed={project.id} size={24} tier="glyph" animate={false}/><ProgressRing done={data.done} total={data.total}/></>}
   extraAction={<MoreActions label="More path actions" title={project.title} items={[
   {label:'Switch path',hint:'Open another path in the same place',icon:<MEANING_ICON.switchPath aria-hidden="true"/>,onClick:()=>setSwitcher(true)},
   ...(beta&&estimates.total>0&&!estimates.hasCapacity?[{label:'Set time',icon:<Clock3 aria-hidden="true"/>,onClick:()=>navigate(scheduleHref)}]:[]),
   ...(beta&&hasExam&&sitting.status!=='active'&&tab!=='Exam'?[{label:'Exam ledger',icon:<MEANING_ICON.targetDate aria-hidden="true"/>,onClick:()=>setTab('Exam')}]:[]),
   ...(examEnabled&&online&&!exam.pendingSetup?[{label:'Prepare for an exam…',icon:<Clock3 aria-hidden="true"/>,onClick:()=>setSetup(true)}]:[]),
   {label:'View in Atlas',icon:<MEANING_ICON.concepts aria-hidden="true"/>,onClick:()=>{window.location.assign('#/atlas');}},
   ...(data.total>0&&data.done>=data.total?[{label:'Share this path',hint:'An image of the completed path',icon:<Share2 aria-hidden="true"/>,onClick:()=>{void sharePath();}}]:[]),
   project.status==='paused'
    ?{label:'Resume path',hint:'Bring it back into Today and reviews',icon:<Play aria-hidden="true"/>,onClick:()=>{void setStatus('active','Path resumed');}}
    :{label:'Pause path',hint:'Hide it from Today until you resume',icon:<Pause aria-hidden="true"/>,onClick:()=>{void setStatus('paused','Path paused');}},
   {label:'Archive path',hint:'You can restore it from Paths',destructive:true,icon:<Archive aria-hidden="true"/>,onClick:()=>{void setStatus('archived','Path archived');}},
  ]}/>}/>}
  {/* N157 · U1 S11 (flag v7Margin): the path's sources and its last sessions, beside the page. */}
  {!wide&&isFlagOn('v7Margin')&&<Margin notes={[
   ...(data.sources.length?[{title:'Sources',body:<ul>{data.sources.slice(0,6).map(source=><li key={source.id}>{source.short||source.title}{source.pageCount?' · '+source.pageCount+' pages':''}</li>)}</ul>}]:[]),
   ...(data.sessions.length?[{title:'Last sessions',body:<ul>{[...data.sessions].sort((a,b)=>Date.parse(b.startedAt)-Date.parse(a.startedAt)).slice(0,3).map(session=>
    <li key={session.id}><Link to={'/s/'+encodeURIComponent(slug)+'/'+session.number}>{'Session '+session.number}</Link> · {shortDate(session.startedAt)}</li>)}</ul>}]:[]),
  ]}/>}
  {(!v12On()||tab==='Plan')&&<header className="v7-path-head" data-v7-signature={signature}>
   <span className="v7-path-emblem" aria-hidden="true">{beta?<SubjectMark subject={subject} size="glyph"/>:<Emblem subject={subject} seed={project.id} size={40} tier="tile" animate={false}/>}</span>
   {beta?<div className="v7-path-heading"><h1 className="v7-hub-title">{project.title}</h1>
    {project.goal?.trim()&&<GoalLine key={slug} goal={project.goal.trim()}/>}
   </div>:<><h1 className="v7-hub-title">{project.title}</h1>{project.goal?.trim()&&<GoalLine key={slug} goal={project.goal.trim()}/>}</>}
   {!sideOverview&&<PathMeter title={project.title} done={data.done} total={data.total} beta={beta}
    summary={pathTiming?<small>{pathTiming}</small>:undefined}/>}
   {beta?project.status==='paused'&&<div className="v7-path-chips"><StatusBadge tone="warning">Paused</StatusBadge></div>:
    (target||!!estimates.total||project.status==='paused')&&<div className="v7-path-chips">{target&&<span title="Target date"><MEANING_ICON.targetDate size={14} aria-label="Target date"/> {target}</span>}
    {!!estimates.total&&<span title={'About '+hoursEstimate(estimates.total)+' left'}><Clock3 size={14} aria-hidden="true"/>~{hoursEstimate(estimates.total).replace(' ','')} left</span>}
    {!!estimates.total&&!estimates.hasCapacity&&<Link className="v7-path-chip-action v7-target" data-v7-state="chip" to={scheduleHref}>Set time<ChevronRight size={14} aria-hidden="true"/></Link>}{project.status==='paused'&&<StatusBadge tone="warning">Paused</StatusBadge>}</div>}
   {isFlagOn('v7Qed')&&(project.status==='done'||data.total>0&&data.done>=data.total)&&<p className="v7-subhead"><ProofEnd/> Q.E.D.</p>}
  </header>}
  {waitingForSections?<div role="status" aria-label="Loading path sections"><Skeleton/><Skeleton/></div>:<>
  {params.get('new')==='1'&&cps.length>0&&<section className="v7-path-tell" aria-label="Tell your tutor">
   <p className="v7-eyebrow">Plan with your tutor</p>
   <Button variant="primary" onClick={()=>{void navigator.clipboard?.writeText(planPrompt(project.title)).then(()=>notify('Prompt copied',{tone:'success'})).catch(()=>notify('Copy was unavailable'));}}><Copy aria-hidden="true"/>Copy prompt</Button>
  </section>}
  {examEnabled&&(exam.pendingSetup||exam.pendingCalendar)&&<section className="v7-exam-panel" aria-label="Exam calendar update pending">
   <p>{exam.pendingSetup?'Finish linking your exam to Calendar.':'Update Calendar with the new exam date.'}</p>
   <div className="v7-exam-actions"><Button disabled={!online||modeBusy||setup} onClick={()=>{void (async()=>{
    try{
     setModeBusy(true);
     if(exam.pendingSetup){
      const id=await getExamApi().resumeSetup(project.id);
      setTab('Exam',id);
     }else if(exam.pendingCalendar)await getExamApi().resumeCalendar(project.id,exam.pendingCalendar);
    }catch(error){notify(error instanceof Error?error.message:'Could not update Calendar.',{tone:'danger'});}
    finally{await exam.refresh();setModeBusy(false);}
   })();}}>{exam.pendingSetup?'Retry setup':'Retry Calendar update'}</Button></div>
  </section>}
  {needsNextCourseDate&&<CourseContinuation project={project} zone={studyZone} online={online}
   onChanged={async()=>{await Promise.all([query.refetch(),exam.refresh(),queryClient.invalidateQueries({queryKey:['projects']})]);}}
   onArchive={()=>setStatus('archived','Path archived')}/>}
  {sitting&&(!v12On()||tab==='Plan'||tab==='Exam')&&(!beta||tab==='Exam'||sitting.status==='active')&&<>
   {exam.sittings.length>1&&<label className="v7-exam-picker v7-field-group">Exam sitting
    <select className="v7-field" value={sitting.id} onChange={event=>setTab(tab,event.target.value)}>
     {exam.sittings.map(item=><option key={item.id} value={item.id}>{item.title} · {item.status}</option>)}
    </select>
   </label>}
   {!online&&<p role="status" className="v7-path-note">Reconnect to change exam prep.</p>}
   <ModeControl sitting={sitting} now={exam.now} disabled={!online||modeBusy}
    studyNext={current?current.code+' step '+(currentStudyStep(current).index+1)+' · '+(step??current.title):'Open your study plan'}
    examNext={exam.plan&&actionTitle(exam.plan.next,exam.plan)} onChange={value=>{void changeMode(value);}}/>
   <PassedExamBanner key={sitting.id+':'+sitting.starts_at} sitting={sitting} owner={exam.owner??''} now={exam.now} disabled={!online||modeBusy} onChange={exam.change}/>
  </>}
  {!v12On()&&<div className="v7-path-tabs"><Segmented label="Path sections" tabs panelId="v7-path-panel" options={visibleTabs.map(item=>counts[item])} value={label} onChange={setTab}/></div>}
  <div className="v7-path-layout" data-plan-overview={sideOverview||undefined}>
  <section key={tab} id="v7-path-panel" role={v12On()?undefined:"tabpanel"} aria-label={tab} className="v7-path-panel"
   data-v7-panel-motion={animatePanel?'':undefined} data-motion-opacity={animatePanel?'':undefined}>
   {tab==='Plan'&&(cps.length?<ol className="v7-path-map" aria-label="Checkpoints" data-line-end={end}>
    {stages.map(stage=>{
     const activeIndex=beta&&currentIndex<0?end:currentIndex;
     const active=activeIndex>=stage.start&&activeIndex<=stage.end&&(currentIndex>=0||data.done<data.total),minutes=estimates.minutes(stage.checkpoints);
     const title=stageLabel(stage.name,stage.checkpoints).replace(/(\d+) of (\d+)$/,'$1/$2')+(minutes>0?' · ~'+hoursEstimate(minutes).replace(' ',''):'');
     const summary=<StageSummary stage={stage} active={active} minutes={minutes}/>;
     const rows=<StageRows slug={slug} cps={cps} stage={stage} currentIndex={currentIndex} step={step} end={end} flags={flags} readingIntent={readingIntent}
      beta={beta} estimate={estimates.minutes}/>;
     const outlineKey=['path-stage-open',project.id,stage.key];
     return <li key={project.id+':'+stage.key} className="v7-path-stage" data-current-stage={active||undefined}>
      {active?<>{beta?summary:<h2 className="v7-eyebrow">{title}</h2>}{rows}</>:<Disclosure label={beta?summary:title} mountWhenOpen
       defaultOpen={queryClient.getQueryData<boolean>(outlineKey)} onOpen={open=>queryClient.setQueryData(outlineKey,open)}>{rows}</Disclosure>}
     </li>;
    })}
   </ol>:<EmptyMoment title="No plan yet." action={{label:'Plan with your tutor',to:tutorHref(slug)}}/>)}
   {v12On()&&tab==='Plan'&&<PathSectionRows sessions={data.sessions.length} sources={data.sources.length} cards={cards} exam={hasExam} onOpen={setTab}/>}
   {tab==='Plan'&&<PathEstimateDetails projectId={project.id} data={estimates.model}/>}
   {tab==='Plan'&&v12On()&&<V12GoalEntry label="Track this course"/>}
   {tab==='Plan'&&(flags?.recheck_v2||flags?.time_block)&&<Disclosure label={flags?.recheck_v2?'Rechecks':'Study schedule'} mountWhenOpen><ProjectScheduler projectId={project.id}/></Disclosure>}
   {tab==='Sessions'&&<SessionRows slug={slug} sessions={data.sessions}/>}
   {tab==='Sources'&&<Suspense fallback={<Skeleton/>}><SourcesPanel sources={data.sources} projectId={project.id} focusSourceId={studyRepair?params.get('source'):null}/></Suspense>}
   {tab==='Cards'&&showIdeas&&<Segmented label="Card sections" options={['Cards','Ideas ('+visibleIdeas.length+')']}
    value={inIdeas?'Ideas ('+visibleIdeas.length+')':'Cards'} onChange={chooseCards}/>}
   {tab==='Cards'&&inIdeas&&<IdeasList ideas={visibleIdeas} slug={slug} focused={params.get('idea')} canEdit={online}
    concepts={nextConcepts} cardBudget={Math.max(0,Math.floor(estimates.cardQuota??settings.data?.newPerDay??0))}/>}
   {tab==='Cards'&&!inIdeas&&<ul className="v7-path-cards" aria-label="Cards by checkpoint">
    <li className="v7-path-cards-total"><strong>{cards} {cards===1?'card':'cards'}</strong><Link className="v7-button v7-secondary v7-small" to="/cards"><span>Browse cards</span></Link></li>
    {cps.filter(cp=>cp.dueCards>0).map(cp=><li key={cp.id}><Link className="v7-target" data-v7-state="row" to={'/p/'+encodeURIComponent(slug)+'/cp/'+encodeURIComponent(cp.code)}><span>{cp.title}</span><small>{cp.dueCards} due</small></Link></li>)}
    {due===0&&<li className="v7-path-cards-empty">Nothing due on this path.</li>}
   </ul>}
   {tab==='Cards'&&!inIdeas&&<PathCards slug={slug}/>}
   {tab==='Exam'&&(sitting&&exam.plan?<LedgerTab key={sitting.id} sitting={sitting} project={data} plan={exam.plan}
    now={exam.now} disabled={!online||modeBusy} onChange={exam.change}/>
    :!online?<p className="v7-path-note">Connect to load this exam ledger.</p>
    :exam.loadError?<p role="alert">Could not load the exam ledger.</p>:<Skeleton/>)}
  </section>
  {sideOverview&&<PlanOverview slug={slug} title={project.title} subject={subject==='Other'?0:subjects.indexOf(subject)+1} done={data.done} total={data.total}
   sessions={data.sessions} sources={data.sources} onTab={setTab} beta={beta} summary={pathTiming?<small>{pathTiming}</small>:undefined}/>}
  </div>
  </>}
  {setup&&<Suspense fallback={null}><ExamSetupSheet key={project.id} data={data} zone={settings.data?.timeZone??Intl.DateTimeFormat().resolvedOptions().timeZone}
   mode={cardMode(settings.data?.planning?.exam_card_mode)} disabled={!online} allowActivate={!exam.sittings.some(item=>item.status==='active')} onClose={()=>setSetup(false)} onSave={async(input,draft)=>{
    let id:string;
    try{id=await getExamApi().setup(input);}
    finally{await exam.refresh();}
    if(draft)navigate(examTutorHref(data,id,'draft'));else setTab('Exam',id);
   }}/></Suspense>}
  {!waitingForExam&&cps.length>0&&tab!=='Exam'&&(!v12On()||tab==='Plan')&&<Dock className="v7-path-bar" role="group" aria-label="Path actions">
   <Button variant="primary" {...readingIntent(slug,sitting?.status==='active'?undefined:current?.code,'tutor')} onClick={()=>navigate(sitting?.status==='active'?examTutorHref(data,sitting.id,'next'):tutorHref(slug,current?.code))}>
    {beta?<><MessageCircle aria-hidden="true"/><span>{sitting?.status==='active'?'Continue exam prep':'Continue with tutor'}</span></>:
     sitting?.status==='active'?'Continue exam prep':'Continue with tutor'}
   </Button>
   {due>0&&<Link className="v7-button v7-secondary" to={studyRepair?reviewHref({kind:'path',id:project.id}):'/review?path='+encodeURIComponent(slug)}>Review {due}</Link>}
  </Dock>}
  {switcher&&<LazyOverlay title="Switch path" source={switchPath} onClose={()=>setSwitcher(false)}
   returnTarget={()=>pathRoot.current?.querySelector<HTMLElement>('[aria-label="More path actions"]')??null}
   bodyProps={{onClose:()=>setSwitcher(false),current:slug}}/>}
 </main>;
}
