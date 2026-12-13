import {plateUrl} from '../../../ui/v7/Illustration';
import {Emblem} from '../../../ui/v7/Emblem';
import {useStateGround} from '../../../ui/v7/grounds';
import {useEffect,useRef,useState,type CSSProperties,type ReactNode} from 'react';
import {Link} from 'react-router';
import {useQuery} from '@tanstack/react-query';
import {CalendarClock,Check,ChevronRight,CircleDashed,Info,Play,Plus,Timer} from 'lucide-react';
import {Button} from '../../../ui/v7/Controls';
import {Sheet} from '../../../ui/v7/Sheet';
import {Disclosure} from '../../../ui/v7/Disclosure';
import {SubjectMark,subjectClass} from '../../../ui/v7/Subject';
import {useSignatureNavigation} from '../../../app/v7/signatureTransition';
import {RulerSlider} from '../../../ui/v7/RulerSlider';
import {useAgenda} from '../../../data/adaptive/agenda-api';
import {setDayCapacity} from '../../../data/adaptive/capacity-override';
import {authGeneration,authSignedOut} from '../../../data/authBoundary';
import {projectQuery,useSettings} from '../../../data/hooks';
import {getMode} from '../../../data/mode';
import {useStudyUi} from '../../../data/StudyUiRelease';
import type {CalendarBlockRecord,StudyLinks,StudyEntryRecord} from '../../../data/study/contract';
import type {TaskRecord} from '../../../data/tasks/contract';
import type {ProjectSummary} from '../../../data/types';
import {formatClock,formatDuration} from '../../../lib/format';
import {kitSubject} from '../../atlas/v7/model';
import type {ExamHomeSitting} from '../../../data/exam/contract';
import {tutorHref} from '../../tutor/tutorHref';
import {courseAction,fallbackTutor,freeMinutes,nextStep,type NextStep as Step,type SettledNowKind} from './nextStepModel';
import type {LifeTodayWorkspace} from './readLifeTodayDay';
import {readScheduledCheckpoint, snapshotCheckpoint} from './scheduledCheckpoint';
import {startsIn} from './todayModel';
import {compactLiveReviewRound,useTodayReviewRound} from './useTodayReviewRound';
import {V12Icon} from '../../../ui/v12/icons';
import {reviewRoundTitle,v12StepLine,wrapUpLine} from './v12Today';

const parts = ['Checks','Learn','Practice','Close'] as const;
type Part = typeof parts[number];
type Props = {
  now: number; day: string; zone: string; localMinute: number; logged: number; clock24h: boolean;
  focusMinutes: number; due: number; reviewed: number; reviewMinutes: number; pending: boolean; closed: boolean; afterExam: boolean;
  projects: readonly ProjectSummary[]; tasks: readonly TaskRecord[];
  workspace?: LifeTodayWorkspace;
  commitment?: CalendarBlockRecord;
  signature?: string;
  startingFocus?: boolean;
  onFocus: () => void;
  onCommitmentDetails: (block:CalendarBlockRecord,opener:HTMLElement) => void;
  onStartFocus: (title: string, links?: StudyLinks) => void;
  /** OS-F8 VP10: the v12 Today cards (frame today-after), with Needs you after the next step and the day's own cards after Next in your day. */
  v12?: boolean;
  nowKind?: SettledNowKind;
  activeEntry?: StudyEntryRecord;
  activeClock?: string;
  currentBlock?: CalendarBlockRecord;
  approachingExam?: ExamHomeSitting;
  onStartBlock?: (block:CalendarBlockRecord)=>void;
  onToggleFocus?: (entry:StudyEntryRecord)=>void;
  needsSlot?: ReactNode;
  daySlot?: ReactNode;
  reviewPreview?: ReturnType<typeof useTodayReviewRound>;
};

function LoopRibbon({part,closed,due,reviewed}:{part:Part;closed:boolean;due:number;reviewed:number}) {
  const active = parts.indexOf(part);
  const checkProgress = reviewed > 0 ? {'--v7-today-check-progress': (100*reviewed/(reviewed+due))+'%'} as CSSProperties : undefined;
  return <ol className="v7-loop-ribbon" aria-label="Study loop">{parts.map((label,index)=>{
    const complete = label==='Checks'&&due===0&&index<active || label==='Close'&&closed;
    return <li key={label} aria-current={!closed && index === active ? 'step' : undefined} data-complete={complete || undefined}
      style={label==='Checks'?checkProgress:undefined}>
      {complete ? <Check aria-hidden="true"/> : !closed&&index === active ? <CircleDashed aria-hidden="true"/> : null}
      {label}
    </li>;
  })}</ol>;
}

function ReviewBreakdown({projects,slugs}:{projects:readonly ProjectSummary[];slugs:readonly string[]}) {
  const subjects=new Map(projects.map(project=>[project.slug,project.subject.name]));
  const counts = new Map<string,number>();
  for (const slug of slugs) {
    const name=subjects.get(slug)??'Other';
    counts.set(name,(counts.get(name)??0)+1);
  }
  return <>{[...counts].sort((a,b)=>b[1]-a[1]).map(([name,count])=><span className="v7-today-review-count" key={name}>
    <SubjectMark subject={kitSubject(name)}/><span aria-hidden="true">{count}</span>
    <span className="v7-sr-only">{count} in {name}</span>
  </span>)}</>;
}

function NextTutorRow({project,href,workspace}:{project:ProjectSummary & {current:NonNullable<ProjectSummary['current']>};href:string;workspace?:LifeTodayWorkspace}) {
  const {data} = useQuery({...projectQuery(project.slug), enabled: !workspace && !authSignedOut()});
  const subject = kitSubject(project.subject.name);
  const step = workspace ? workspace.checkpointSources.checkpoints.find(checkpoint =>
    checkpoint.project_id === project.id && checkpoint.code === project.current.code)?.current_step_text :
    data?.checkpoints.find(checkpoint=>checkpoint.code===project.current.code)?.currentStepText;
  return <li>
    <Link to={href} className="v7-today-next-row" data-v7-state="row">
      <span className="v7-today-next-time">Then</span>
      <span className={'v7-today-next-mark '+subjectClass(subject)}><SubjectMark subject={subject}/></span>
      <span className="v7-today-next-copy">
        <strong>{step || project.current.title}</strong>
        <small>{step ? project.current.title+' · ' : ''}Step {Math.min(project.current.step+1,project.current.stepsTotal)} · with tutor</small>
      </span>
      <ChevronRight aria-hidden="true"/>
    </Link>
  </li>;
}

/** How long the step card may say "Finding your next step…" before it shows the frame's loading card instead. */
const AGENDA_GRACE_MS=800;
export function NextStep(props: Props) {
  const {enabled,query} = useAgenda();
  const settings = useSettings();
  const sharedNavigation = useSignatureNavigation();
  const scopedReview = useStudyUi();
  const [why,setWhy] = useState(false), [chosen,setChosen] = useState<number | null>(null);
  const [saving,setSaving] = useState(false), [saved,setSaved] = useState(false), [error,setError] = useState('');
  const writing = useRef(false);
  const read = query.data;
  const course = courseAction(read);
  const target = props.projects.find(project=>project.id===course?.projectId);
  const checkpoint = useQuery({
    queryKey:['today-scheduled-checkpoint',getMode(),authGeneration(),target?.id,target?.slug,course?.kind,course?.id],
    enabled:!props.workspace && !authSignedOut() && !!target && !!course && course.kind!=='practice' && !props.pending && !props.closed && props.localMinute>=240 && props.localMinute<1260,
    queryFn:()=>readScheduledCheckpoint(course!,target!.slug),
    staleTime:30_000,
  });
  const waitingForAgenda = enabled && query.isPending;
  // OS-F9: a quick agenda read keeps the step card as it is; only a slow one (the Owner saw a long "Finding your next
  // step…") turns into the frame's today-loading card.
  const [agendaSlow,setAgendaSlow] = useState(false);
  useEffect(()=>{
    if(!waitingForAgenda){setAgendaSlow(false);return;}
    const timer=window.setTimeout(()=>setAgendaSlow(true),AGENDA_GRACE_MS);
    return ()=>window.clearTimeout(timer);
  },[waitingForAgenda]);
  const known = props.workspace && course && target ? snapshotCheckpoint(course,props.workspace.checkpointSources) : checkpoint.data;
  const legacyRecommendation = nextStep(read,{...props,active:props.pending,scopedReview,checkpoint:known,
    loadingCheckpoint:checkpoint.isFetching&&!checkpoint.data,waitingForAgenda});
  const current=props.projects.find(p=>p.current);
  let recommendation:Step=legacyRecommendation;
  if(props.v12&&props.nowKind){
    switch(props.nowKind){
      case 'session': recommendation={part:'Learn',title:props.activeEntry?.intent||'Focus in progress',action:'Return to focus',href:'/focus',why:'Finish or resume your current session first.'};break;
      case 'block': if(props.currentBlock)recommendation={part:'Learn',title:props.currentBlock.title,action:'Start focus',minutes:Math.max(1,Math.round((Date.parse(props.currentBlock.endsAt)-props.now)/60000)),why:'This study block is happening now.'};break;
      case 'exam': if(props.approachingExam){const exam=props.approachingExam;recommendation={part:'Practice',title:exam.nextStudy?.label||'Prepare for your exam',action:'Prep now',href:tutorHref(exam.slug)+'?'+new URLSearchParams({exam:exam.id,question:'Use the exam planner and help me with its next task.'}),why:'Your exam is approaching.'};}break;
      case 'review': recommendation={part:'Checks',title:'Review '+props.due+' cards',action:'Start review',href:'/review?start=1',minutes:props.reviewMinutes,why:'Reviews first help you keep what you learned.'};break;
      case 'checkpoint': if(current?.current)recommendation={part:'Learn',title:current.current.title,action:'Continue',href:tutorHref(current.slug,current.current.code),why:'Continue your next checkpoint.'};break;
      case 'wrap': recommendation={part:'Close',title:'Wrap up today',action:'Close the day',href:'/today/close',why:'Close today and make room for tomorrow.'};break;
      case 'plan': recommendation={part:'Close',title:props.closed?'Plan tomorrow':'Nothing planned',action:props.closed?'Plan tomorrow':'Plan my day',href:props.closed?'/calendar?view=day&plan=tomorrow':'/calendar?view=day&plan=1',why:'Set aside time for study.'};break;
    }
  }
  const automaticReview = recommendation.href==='/review?start=1';
  const ownReview = useTodayReviewRound(automaticReview&&!props.workspace&&!props.reviewPreview,props.afterExam);
  const review=props.reviewPreview??ownReview;
  const compact = automaticReview&&props.workspace&&settings.data
    ?compactLiveReviewRound(props.workspace.reviewProjects,props.afterExam,settings.data.reviewBudget):undefined;
  const slugs = compact?.projects ?? review.cards?.map(card=>card.projectSlug);
  const reviewCount = slugs?.length;
  const resuming = props.workspace?.reviewOpen ?? review.resuming;
  const step = automaticReview ? {...recommendation,
    title:resuming?'Review in progress':reviewCount?reviewRoundTitle(reviewCount,props.due):
      reviewCount===0?`${props.due} ${props.due===1?'card':'cards'} due`:'Review cards',
    action:resuming?'Resume review':reviewCount===0?'Open review':'Start review',
    href:!resuming&&reviewCount===0?'/review':recommendation.href,
    minutes:resuming?undefined:compact?.minutes??review.minutes??undefined,
  } : recommendation;
  const tutor = fallbackTutor(read,props.projects,waitingForAgenda);
  const tutorPath = props.projects.find(project=>project.current);
  const thenTutor = !props.pending && step.part!=='Close' && tutor?.href!==step.href ? tutor : undefined;
  const minutes = chosen ?? freeMinutes(props.now,props.commitment?.startsAt,props.focusMinutes);
  const clock = (instant:string|Date)=>formatClock(instant,{zone:props.zone,clock24h:props.clock24h});
  const commitment = props.commitment;
  const capacity = !props.pending && step.part!=='Close';
  const hasTutor = !!thenTutor && !!tutorPath?.current;
  const wrapsBeforeCommitment = !commitment || props.now+minutes*60_000<=Date.parse(commitment.startsAt);
  const finish = new Date(props.now+minutes*60_000);
  const fit = step.minutes===undefined ? '' : step.minutes>minutes
    ? 'Your next step needs about '+formatDuration(step.minutes)
    : wrapsBeforeCommitment ? 'Fits your next step · until '+clock(finish) : 'Your next step takes about '+formatDuration(step.minutes);

  async function plan(value: number) {
    if (writing.current) return;
    writing.current = true;
    setSaving(true);
    setSaved(false);
    setError('');
    try {
      await setDayCapacity(props.day,Math.min(1440,Math.round(props.logged)+value));
      await query.refetch();
      setSaved(true);
    } catch {
      setError('Could not update your study time.');
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  function start() {
    if(props.v12&&props.nowKind==='block'&&props.currentBlock){props.onStartBlock?.(props.currentBlock);return;}
    if (step.action==='Find a step') void plan(minutes);
    else if (step.action==='Start focus') props.onStartFocus(step.title,step.focus);
    else props.onFocus();
  }

  // The lead subject: the one with most cards in this review round, else the path the tutor continues. Its emblem
  // bleeds off the card's corner, as on the earlier hero.
  const leadCounts=new Map<string,number>();
  for(const slug of slugs??[]){const name=props.projects.find(project=>project.slug===slug)?.subject.name;if(name)leadCounts.set(name,(leadCounts.get(name)??0)+1);}
  const lead=[...leadCounts].sort((a,b)=>b[1]-a[1])[0]?.[0]??tutorPath?.subject.name;
  const timeCard = capacity&&<section className="v7-today-time v7-card" aria-label="Time you have now" data-v7-layer="raised">
      <Disclosure label={<><span>Time you have now</span><strong>{minutes} min</strong></>}>
      <div className="v7-today-capacity" aria-busy={saving}>
        <RulerSlider label="Time you have now" min={0} max={90} value={minutes} majorEvery={30} format={value=>value+' min'} tickFormat={String}
          disabled={saving} onChange={value=>{setChosen(value);setSaved(false);}} onCommit={value=>{void plan(value);}}/>
        {error?<p role="alert">{error} <button type="button" onClick={()=>{void plan(minutes);}}>Retry</button></p>:
          <p className="v7-meta" role="status">{saved?'Plan updated for '+formatDuration(minutes):fit}</p>}
      </div>
      </Disclosure>
    </section>;
  const whySheet = <Sheet open={why} onClose={()=>setWhy(false)} title="Why this">
    <p>{step.why}</p>
    {step.successChance!==undefined&&<p>Estimated success · {step.successChance}%</p>}
  </Sheet>;
  if (props.v12) {
    // V12 (frame today-after): one calm card for the next small step, then Needs you, then the next thing in the day.
    const before = commitment&&step.minutes!==undefined&&props.now+step.minutes*60_000<=Date.parse(commitment.startsAt)
      ? {clock:clock(commitment.startsAt),busy:commitment.kind==='busy'} : undefined;
    const line = step.action==='Close the day' ? wrapUpLine(props.logged) : v12StepLine(step.minutes,before) ?? (automaticReview&&!resuming&&reviewCount===undefined ? props.due+' due' : null);
    const action = step.action==='Start review' ? 'Begin review' : step.action;
    // OS-F9 (frame today-loading): while the agenda loads the card says what the loading Today says, with the frame's
    // Open calendar, so the page does not change shape when the real step arrives.
    const checking = waitingForAgenda && agendaSlow && recommendation.title === 'Finding your next step…';
    if (checking) return <>
      <section className="v12-today-card v12-today-focus" aria-label="Your next step" aria-busy="true" data-v7-signature={props.signature}>
        <span className="v12-today-eyebrow">Updating today</span>
        <h2>Checking your day</h2>
        <p>Your schedule is loading. Your spaces are still available.</p>
        <div className="v12-today-focus-actions"><Link className="v12-today-primary" to="/calendar">Open calendar<V12Icon name="arrow-right" size={18}/></Link></div>
      </section>
      {props.needsSlot}
    </>;
    return <>
      <section className="v12-today-card v12-today-focus" aria-label="Your next step" data-v7-signature={props.signature}>
        <span className="v12-today-eyebrow">Now</span>
        <h2>{step.title}</h2>
        {props.nowKind==='session'&&props.activeClock?<p className="v7-today-figure">{props.activeClock}</p>:line&&<p>{line}</p>}
        <div className="v12-today-focus-actions">
          {step.href?<Link className="v12-today-primary" to={step.href} viewTransition={sharedNavigation&&step.href==='/focus'}>
            {action}<V12Icon name="arrow-right" size={18}/>
          </Link>:<button type="button" className="v12-today-primary" disabled={saving||step.action==='Start focus'&&props.startingFocus}
            aria-busy={saving||step.action==='Start focus'&&props.startingFocus||undefined} onClick={start}>
            {action}<V12Icon name="arrow-right" size={18}/>
          </button>}
          {props.nowKind==='session'&&props.activeEntry&&<button type="button" disabled={props.startingFocus} onClick={()=>props.onToggleFocus?.(props.activeEntry!)}>{props.activeEntry.status==='paused'?'Resume':'Pause'}</button>}
          {step.action!=='Quick focus'&&!props.pending&&<button type="button" className="v12-today-quiet-icon" aria-label="Quick focus"
            aria-haspopup="dialog" onClick={props.onFocus}><V12Icon name="timer"/>Quick focus</button>}
          <button type="button" className="v12-today-why" aria-haspopup="dialog" onClick={()=>setWhy(true)}>Why this</button>
        </div>
        {whySheet}
      </section>
      {props.needsSlot}
      {props.daySlot}
    </>;
  }
  return <>
    <section className={'v7-today-next v7-card'+(lead?' '+subjectClass(kitSubject(lead)):'')} aria-label="Your next step"
      data-v7-layer="raised" data-v7-signature={props.signature}>
      <LoopRibbon part={step.part} closed={props.closed} due={props.due} reviewed={props.reviewed}/>
      <div className="v7-today-now-heading" data-emblem={lead?'':undefined}>
        {lead&&<span className="v7-today-next-tile" aria-hidden="true"><Emblem subject={lead} seed={'today-'+lead} size={64} tier="tile" animate={false}/></span>}
        <p className="v7-eyebrow">Now · {step.part}</p>
        <button type="button" className="v7-today-why" data-v7-state="button" onClick={()=>setWhy(true)} aria-haspopup="dialog">
          <Info size={14} aria-hidden="true"/>Why this
        </button>
        <h2>{step.title}</h2>
        {(step.action==='Close the day'||step.minutes!==undefined||automaticReview&&!resuming&&reviewCount===undefined)&&<p className="v7-today-next-meta">
          {step.action==='Close the day'?<span>{wrapUpLine(props.logged)}</span>:step.minutes!==undefined?<span>About {formatDuration(step.minutes)}</span>:<span>{props.due} due</span>}
          {!resuming&&slugs&&<ReviewBreakdown projects={props.projects} slugs={slugs}/>}
        </p>}
      </div>
      <div className="v7-today-next-actions">
        {step.href?<Link className="v7-button v7-primary" data-v7-state="button" data-v7-button-size="large" to={step.href}
          viewTransition={sharedNavigation&&step.href==='/focus'}>
          <span className="v7-button-label">{step.action==='Start review'&&<Play size={18} aria-hidden="true"/>}{step.action}</span>
        </Link>:<Button variant="primary" size="large" loading={saving||step.action==='Start focus'&&props.startingFocus}
          onClick={start}>{step.action}</Button>}
        {step.action!=='Quick focus'&&!props.pending&&<Button variant="ghost" onClick={props.onFocus} aria-haspopup="dialog">
          <Timer aria-hidden="true"/>Quick focus
        </Button>}
      </div>
      {whySheet}
    </section>
    {(hasTutor||commitment)&&<section className="v7-today-later v7-card" aria-label="Later today" data-v7-layer="raised">
      <h2 className="v7-card-title">Later today</h2>
      <ul className="v7-today-then">
        {thenTutor&&tutorPath?.current&&<NextTutorRow project={{...tutorPath,current:tutorPath.current}} href={thenTutor.href} workspace={props.workspace}/>}
        {commitment&&<li>
          <button type="button" className="v7-today-next-row" data-v7-state="row" aria-haspopup="dialog"
            onClick={event=>props.onCommitmentDetails(commitment,event.currentTarget)}>
            <span className="v7-today-next-time">{clock(commitment.startsAt)}</span>
            <span className="v7-today-next-mark"><CalendarClock size={18} aria-hidden="true"/></span>
            <span className="v7-today-next-copy"><strong>{commitment.title}</strong><small>
              {commitment.kind==='busy'?'Busy':'Planned block'} · {formatDuration((Date.parse(commitment.endsAt)-Date.parse(commitment.startsAt))/60_000)}
            </small></span>
            <small>{startsIn(commitment.startsAt,props.now)}</small>
          </button>
        </li>}
      </ul>
    </section>}
    {timeCard}
  </>;
}

export function TodayUpNext({children}:{children:ReactNode}) {
  return <section className="v7-today-up-next v7-card" aria-label="Up next" data-v7-layer="raised">
    <h2 className="v7-card-title">Up next</h2>
    <ul>{children}</ul>
  </section>;
}

export function TodayFirstRun({configured,tutor,onFocus,signature}: {configured:boolean;tutor:boolean;onFocus:()=>void;signature?:string}) {
  useStateGround('courtyard-threshold');
  const done = Number(configured)+Number(tutor);
  const steps = [
    {title:'Connect your tutor',line:'Claude or ChatGPT plans the path with you.',to:'/settings?section=tutor',done:tutor},
    {title:'Set your study time',line:'So Lemma can pick your next step.',to:'/settings?section=planning&capacity=1',done:configured},
  ];
  return <>
    <section aria-label="Get started" className="v7-first-steps v7-card" data-v7-signature={signature}>
      <div className="v7-first-steps-heading">
        <p className="v7-eyebrow">Get started · {done} of 3</p>
        <div className="v7-setup-ring" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={3} aria-valuenow={done}>
          <svg viewBox="0 0 56 56" width="52" height="52" aria-hidden="true">
            <circle cx="28" cy="28" r="25" fill="none" stroke="var(--v7-role-border-subtle)" strokeWidth="4"/>
            <circle cx="28" cy="28" r="25" fill="none" stroke="var(--v7-role-action-bg)" strokeWidth="4"
              pathLength="100" strokeDasharray={`${done ? done/3*100 : 5} 100`} transform="rotate(-90 28 28)"/>
          </svg>
        </div>
      </div>
      <ol>
        <li className="v7-first-primary">
          <span className="v7-first-number" aria-hidden="true">1</span>
          <div className="v7-first-copy">
            <h2>Start a path</h2>
            <p>What do you want to prove? Add a book if you have one.</p>
            <div className="v7-first-actions">
              <Link to="/projects/new" className="v7-button v7-primary" data-v7-state="button">
                <span className="v7-button-label"><Plus size={16} aria-hidden="true"/>Start a path</span>
              </Link>
              <a className="v7-button v7-ghost" data-v7-state="button" href="?demo=1#/"><span className="v7-button-label">Use the example</span></a>
            </div>
          </div>
        </li>
        {steps.map((item,index)=><li key={item.to}>
          <Link to={item.to} className="v7-first-link" data-v7-state="row">
            <span className="v7-first-number" data-complete={item.done||undefined} aria-hidden="true">{item.done?<Check size={15}/>:index+2}</span>
            <span className="v7-first-copy"><strong>{item.title}</strong><small>{item.line}</small>{item.done&&<span className="v7-sr-only">Complete</span>}</span>
            <ChevronRight size={16} aria-hidden="true"/>
          </Link>
        </li>)}
      </ol>
    </section>
    <section className="v7-first-quick v7-card" aria-label="Quick study">
      <div><h2>Just want to study?</h2><p>A timed session, no setup.</p></div>
      <Button variant="ghost" onClick={onFocus} aria-haspopup="dialog"><Timer size={18} aria-hidden="true"/>Quick focus</Button>
    </section>
    {/* First light: a quiet first-run plate in the otherwise empty space below the steps (Beta testing only). */}
    <img className="v7-il-plate v7-first-art" src={plateUrl('01-today')} alt="" width={260} height={195} decoding="async" draggable={false}/>
  </>;
}
