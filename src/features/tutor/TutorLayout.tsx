import {cloneElement,isValidElement,useId,useRef,useState, type MouseEvent, type ReactNode, type Ref} from 'react';
import {isFlagOn} from '../../flags';
import {Link} from 'react-router';
import {tutorPresence, type Presence} from './presence';
import {useToast} from '../../ui/Toast';
import {ArrowRight, ChevronLeft, Clock3, Copy, Ellipsis, MessageCircle, Pause, Play} from 'lucide-react';
import type {CheckpointDetail, ProjectDetail} from '../../data/types';
import {useStudyUi} from '../../data/StudyUiRelease';
import {reviewHref} from '../../data/review-target';
import {announceFocusChange, focusClock, focusWord, useActiveFocus, useNow} from '../../app/v7/focus';
import {useSubjectColours} from '../../app/v7/subjectColours';
import {useDetailBack} from '../../app/v7/useDetailBack';
import {getStudyApi} from '../../data/study';
import {MathText} from '../../ui/MathText';
import {Button, IconButton, Sheet} from '../../ui/v7/components';
import {kitSubject} from '../atlas/v7/model';
import type {SittingRecord} from '../../data/exam/contract';
import {BackToStudy,ExamChatNotice,TutorExamControl,TutorExamHeader,type TutorExamPanel} from '../exam/TutorExamTools';
import {currentStudyStep} from '../project/v7/pathModel';
import {useSurfaceBeta} from '../../app/surfaceBeta';
import {PopOutSurface} from '../popout/PopOutSurface';
import {useFloatingView} from '../popout/floatingWindow';
import {formatShortDate} from '../../lib/format';
import {V12Bar, V12Icon, BarSlot, v12On} from '../../ui/v12';


export type TutorPageContext = {project: ProjectDetail; detail: CheckpointDetail; client: 'claude' | 'chatgpt';exam?:SittingRecord;activeExam?:SittingRecord;examStatusUnavailable?:boolean};
type Props = {
  page: TutorPageContext; sequence: number; children: ReactNode;
  overview?: boolean; offline?: boolean; onOverview?: () => void; onQuestion?: () => void;
  onCloseSession?: () => void; onConnection?: () => void; onContext?: () => void;
  presence?: Presence; resumePrompt?:string;
  headerHidden?: boolean;
  popOut?: boolean;
  sessionActionsOpen?: boolean; onSessionActions?: (open: boolean) => void;
  answerActions?: Ref<HTMLDivElement>;
  examPanel?:TutorExamPanel;
  onExamPanel?:(panel?:TutorExamPanel)=>void;
};

export function TutorLayout({page, sequence, children, overview, offline, onOverview, onQuestion, onCloseSession, onConnection, onContext, presence = 'Not listening', resumePrompt, headerHidden = false, popOut, sessionActionsOpen, onSessionActions, answerActions, examPanel, onExamPanel}: Props) {
  const beta = useSurfaceBeta();
  const floating=useFloatingView('Tutor'), viewWindow=floating?.window??window, popIn=floating?.popIn;
  const [localExamPanel,setLocalExamPanel]=useState<TutorExamPanel>();
  const examView=examPanel??localExamPanel,startExamPanel=onExamPanel??setLocalExamPanel;
  const [localActionsOpen, setLocalActionsOpen] = useState(false);
  const actionsOpen = sessionActionsOpen ?? localActionsOpen;
  const setActionsOpen = onSessionActions ?? setLocalActionsOpen;
  /** V12: the bar's slot for its one action, the timer chip or More, which opens the session sheet. */
  const barAction = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<'plan' | 'timer' | 'checks' | 'practice'>();
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const {project, detail} = page, path = '/p/' + encodeURIComponent(project.project.slug);
  const notify=useToast();
  const checkpoint = path + '/cp/' + encodeURIComponent(detail.view.code);
  const goBack=useDetailBack(page.exam?path+'?tab=exam&examSitting='+encodeURIComponent(page.exam.id):checkpoint);
  const studyUi = useStudyUi(), focus = useActiveFocus();
  const showTimer = beta && !page.exam;
  const now = useNow((showTimer && !headerHidden || panel === 'timer') && focus.entry && focus.entry.status !== 'paused' ? 1000 : null);
  const clock = focus.entry ? focusClock(focus.entry, now).label : '0:00';
  const timerState = focus.entry ? focusWord(focus.entry) : null;
  const step = currentStudyStep(detail.view);
  const checking = detail.view.dueCards > 0 && sequence === 0;
  useSubjectColours();
  const subject = kitSubject(project.subject.name).toLowerCase().replaceAll(' ', '-');
  async function timerAction(action: 'toggle' | 'break' = 'toggle') {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const api = getStudyApi(), entry = focus.entry;
      if (!entry) await api.startStudyEntry({source: 'timer', intent: detail.view.title,
        projectId: project.project.id, checkpointId: detail.view.id, subjectId: project.subject.id});
      else if (action === 'break') await api.breakStudyEntry(entry.id, entry.version);
      else if (entry.status === 'paused' || timerState === 'Break') await api.resumeStudyEntry(entry.id, entry.version);
      else await api.pauseStudyEntry(entry.id, entry.version);
      announceFocusChange();
    } catch {focus.refresh(); setError('Could not update the timer. Try again.');}
    finally {setBusy(false);}
  }
  const sessionAction = (action: () => void) => {
    setActionsOpen(false);
    action();
  };
  const main = {id: 'main-content', className: 'v7-page lemma-tutor w-full', 'aria-label': page.exam ? 'Exam tutor' : 'Checkpoint tutor',
    'data-subject': subject, 'data-header-hidden': headerHidden || undefined, 'data-tutor-overview': overview || undefined};
  const v12 = v12On();
  const sessionLine = detail.view.title + (step.ordinal ? ' · Step ' + step.ordinal + ' of ' + step.total : '');
  const openActions = () => setActionsOpen(true);
  // V12 (spec section 6, frames tutor-checkpoint, tutor-reading, tutor-exam): the focus tier. Close, the centred
  // context over its step line, and one action: the timer chip, which opens the study session (its time and every
  // session action), or More for an exam. The tutor's status and the pop-out window control are items in that sheet
  // (Owner, 12 Dec 2026: "Move Pop out into the session sheet"), so the bar holds only the one action.
  const v12Action = showTimer
    ? <button key="session" type="button" className="v12-action-chip" data-tutor-session-actions="" data-v7-search-opener=""
      aria-label={'Study session' + (focus.entry ? ', ' + (timerState && timerState !== 'Focus' ? timerState + ' · ' : '') + clock : '')}
      aria-haspopup="dialog" aria-expanded={actionsOpen} onClick={openActions}>
      <V12Icon name="timer"/>{focus.entry && <span>{clock}</span>}
    </button>
    : <BarSlot key="session" icon="more" label="Session actions" onClick={openActions} aria-haspopup="dialog" aria-expanded={actionsOpen}
      data-tutor-session-actions="" data-v7-search-opener=""/>;
  const v12Bar = <V12Bar tier="focus" className="tutor-v12-bar" inert={headerHidden} titleAs="div" onClose={goBack}
    title={page.exam ? <TutorExamHeader sitting={page.exam} open={examView==='ledger'} onOpen={()=>startExamPanel('ledger')}/>
      : project.project.title + ' · ' + detail.view.code}
    sub={page.exam ? undefined : sessionLine}
    trailing={[<div key="actions" ref={barAction} className="tutor-v12-actions">{v12Action}</div>]}/>;
  // Choosing Pop out Tutor in the session sheet opens the window, then closes the sheet. Closing it first (in the capture
  // phase) re-renders before the click reaches the item, which removes the item and drops its own click.
  const popOutItem = (button: ReactNode) => isValidElement<{onClick?: (event: MouseEvent<HTMLButtonElement>) => void}>(button)
    ? cloneElement(button, {onClick: event => {button.props.onClick?.(event); setActionsOpen(false);}}) : button;
  const content = (button: ReactNode) => <>
    {v12 ? v12Bar : <header className="tutor-header" data-tutor-exam={Boolean(page.exam) || undefined} inert={headerHidden}>
      <IconButton label="Back" onClick={goBack}><ChevronLeft aria-hidden="true"/></IconButton>
      <div className="tutor-header-title">
        {page.exam ? <TutorExamHeader sitting={page.exam} open={examView==='ledger'} onOpen={()=>startExamPanel('ledger')}/> :
          <div className="tutor-header-checkpoint"><strong>{detail.view.title}</strong>
            {beta && <small>{detail.view.code}{step.ordinal ? ' · step ' + step.ordinal + ' of ' + step.total : ''}</small>}
          </div>}
        {!beta && <TutorPresenceLight presence={presence}/>}
      </div>
      {beta && <TutorPresencePill presence={presence} onConnection={onConnection}/>}
      {showTimer && <button type="button" className="tutor-header-clock" data-v7-state="chip"
        aria-label={timerState ? (timerState === 'Focus' ? 'Pause' : 'Resume') + ' study timer · ' + clock : 'Study timer'}
        aria-haspopup={timerState ? undefined : 'dialog'} disabled={!!timerState && (busy || offline)}
        onClick={() => timerState ? void timerAction() : setPanel('timer')}>
        {timerState === 'Focus' ? <Pause aria-hidden="true"/> : timerState ? <Play aria-hidden="true"/> : <Clock3 aria-hidden="true"/>}
        {focus.entry && <span>{clock}</span>}
      </button>}
      {!overview && button}
      <IconButton label="Session actions" onClick={() => setActionsOpen(true)} aria-haspopup="dialog" aria-expanded={actionsOpen} data-tutor-session-actions="" data-v7-search-opener=""><Ellipsis aria-hidden="true"/></IconButton>
    </header>}
    {v12 && <span className="v7-sr-only" role="status">{presence === 'Replying' ? 'Replying…' : presence}</span>}
    {!overview&&!page.exam&&<div className="tutor-session-progress" role="list" aria-label="Session parts" inert={headerHidden}>
      {['Checks','Learn','Practice','Close'].map((part,index)=>{
        const activePart = beta && checking ? 0 : 1;
        return <span key={part} role="listitem" aria-label={part} aria-current={index===activePart?'step':undefined} data-reached={index<=activePart||undefined}/>;
      })}
    </div>}
    <h1 className="v7-sr-only">{project.project.title} · {detail.view.code} · {detail.view.title}{offline && ' · Offline'}</h1>
    {overview && <nav className="rail" aria-label="Session parts">
      <button className={'seg-r' + (checking ? ' cur' : sequence && !detail.view.dueCards ? ' done' : '')}
        aria-current={checking ? 'step' : undefined} aria-haspopup="dialog" onClick={() => setPanel('checks')}>
        <b>Checks</b><small>{detail.view.dueCards ? detail.view.dueCards + ' due' : 'none due'}</small></button>
      <button className={'seg-r' + (checking ? '' : ' cur')} aria-current={checking ? undefined : 'step'}
        aria-haspopup="dialog" onClick={() => setPanel('plan')}><b>Learn</b><small>{sequence ? 'Q' + sequence : step.ordinal ? step.ordinal + ' of ' + step.total : 'Start here'}</small></button>
      <button className="seg-r" aria-haspopup="dialog" onClick={() => setPanel('practice')}><b>Practice</b><small>after Learn</small></button>
      {onCloseSession && <button className="seg-r" aria-haspopup="dialog" onClick={onCloseSession}><b>Close</b><small>at the end</small></button>}
    </nav>}
    {page.activeExam&&!page.exam&&!headerHidden&&<ExamChatNotice key={page.activeExam.id} sitting={page.activeExam} slug={project.project.slug}/>}
    {children}
    {page.exam&&examView&&<TutorExamControl project={project} sitting={page.exam} key={examView} activePanel={examView} onClose={()=>startExamPanel()}/>}
    <Sheet open={actionsOpen} onClose={() => setActionsOpen(false)} title={page.exam?'Exam session':'Study session'}>
      <p><strong>{project.project.title}</strong><br/>{detail.view.code} · {detail.view.title}{step.ordinal ? ' · Step ' + step.ordinal + ' of ' + step.total : ''}</p>
      {timerState&&<p>{timerState} · {clock}</p>}
      {v12 && <div className="tutor-session-actions tutor-v12-session">
        <TutorPresencePill presence={presence} onConnection={onConnection ? () => sessionAction(onConnection) : undefined} quiet/>
        {showTimer && <Button small disabled={busy || focus.loading || (!!timerState && offline)}
          onClick={() => timerState ? void timerAction() : sessionAction(() => setPanel('timer'))}>
          {!timerState ? 'Start timer' : timerState === 'Focus' ? 'Pause timer' : 'Resume timer'}</Button>}
        {!overview && popOutItem(button)}
      </div>}
      {answerActions && <div className="tutor-session-actions" ref={answerActions}/>}
      <div className="tutor-session-actions">
        {onOverview && <Button small onClick={() => sessionAction(onOverview)}>Next up</Button>}
        {onQuestion && <Button small onClick={() => sessionAction(onQuestion)}>Latest question</Button>}
        {page.exam&&page.exam.status!=='finished'&&<>
         <BackToStudy project={project} sitting={page.exam} callback={()=>setActionsOpen(false)}/>
         <Button small onClick={()=>sessionAction(()=>startExamPanel('finish'))}>Finish exam…</Button>
         <Button small onClick={()=>sessionAction(()=>startExamPanel('budget'))}>I have {page.exam.study_minutes??0} min</Button>
        </>}
        {!page.exam&&<Button small onClick={() => sessionAction(() => setPanel('plan'))}>Learn plan</Button>}
        {!page.exam&&<><Button small onClick={() => sessionAction(() => setPanel('checks'))}>Checks{detail.view.dueCards > 0 ? ' · ' + detail.view.dueCards + ' due' : ''}</Button>
        <Button small onClick={() => sessionAction(() => setPanel('practice'))}>Practice</Button>
        <Button small onClick={() => sessionAction(() => setPanel('timer'))}>Study timer</Button></>}
        {onContext && <Button small onClick={() => sessionAction(onContext)}>Context</Button>}
        {onConnection && <Button small onClick={() => sessionAction(onConnection)}>Connection</Button>}
        {resumePrompt&&<Button small onClick={()=>{
          void viewWindow.navigator.clipboard.writeText(resumePrompt).then(()=>notify('Prompt copied')).catch(()=>notify('Could not copy the prompt.'));
        }}><Copy aria-hidden="true"/>Copy prompt</Button>}
        <Button small aria-haspopup="dialog" onClick={() => sessionAction(() => {popIn?.();window.dispatchEvent(new CustomEvent('v7:search'));})}>Search</Button>
        {onCloseSession && <Button small onClick={() => sessionAction(onCloseSession)}>Close session</Button>}
      </div>
    </Sheet>
    <Sheet open={panel === 'plan'} onClose={() => setPanel(undefined)} title={detail.view.title}>
      <div className="tutor-plan">
        <MathText source={detail.objective}/>
        {!!detail.steps.length && <ol>{detail.steps.map((text, index) => <li key={index} aria-current={index === step.index ? 'step' : undefined}><MathText source={text}/></li>)}</ol>}
        {detail.criterion && <><h3>Your goal</h3><MathText source={detail.criterion}/></>}
        {detail.sourceShort && <Link to={path + '?tab=sources'}>{detail.sourceShort}{detail.pages ? ' · p. ' + detail.pages : ''}</Link>}
      </div>
      <Link className="v7-button v7-secondary" to={path}>Open plan</Link>
    </Sheet>
    <Sheet open={panel === 'checks'} onClose={() => setPanel(undefined)} title="Checks">
      <p>{detail.view.dueCards === 1 ? '1 card is due for this checkpoint.' : detail.view.dueCards ? detail.view.dueCards + ' cards are due for this checkpoint.' : 'No cards are due for this checkpoint.'}</p>
      <Link className="v7-button v7-secondary" to={studyUi ? reviewHref({kind:'checkpoint', id: detail.view.id}) : '/review?path=' + encodeURIComponent(project.project.slug)}>Open review</Link>
    </Sheet>
    <Sheet open={panel === 'practice'} onClose={() => setPanel(undefined)} title="Practice">
      <Link className="v7-button v7-secondary" to="/practice">Open practice</Link>
    </Sheet>
    <Sheet open={panel === 'timer'} onClose={() => setPanel(undefined)} title="Study timer">
      {focus.entry ? <><p className="tbig">{clock}</p><p>{timerState} · {focus.entry.intent}</p></>
        : <p>Start a timer for {detail.view.title}. You can save the time to your study log when you finish.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="tutor-timer-actions">
        <Button disabled={busy || focus.loading || offline} onClick={() => void timerAction()}>
          {!timerState ? 'Start timer' : timerState === 'Focus' ? 'Pause timer' : 'Resume timer'}
        </Button>
        {timerState === 'Focus' && <Button disabled={busy || offline} onClick={() => void timerAction('break')}>Take a break</Button>}
      </div>
      {focus.entry && <Link className="v7-button v7-secondary" to="/focus">Open timer and finish session</Link>}
    </Sheet>
  </>;
  // V12: Pop out is in the session sheet, which is closed when the view pops in, so focus returns to the sheet's opener.
  return popOut ? <PopOutSurface title="Tutor" page={main}
    opener={() => barAction.current?.querySelector<HTMLElement>('[data-tutor-session-actions]')}>{({button}) => content(button)}</PopOutSurface>
    : <main {...main}>{content(null)}</main>;
}

export function useTutorPresence(seenAt?: string | null, expiresAt?: string, offline?: boolean) {
  const presence = tutorPresence(Date.now(), seenAt, expiresAt, offline);
  // Recheck expiry each second while active, and evaluate a new heartbeat at receipt.
  useNow(presence === 'Not listening' ? null : 1000);
  return presence;
}

function TutorPresencePill({presence, onConnection, quiet}: {presence: Presence; onConnection?: () => void;
  /** V12: the pill sits in the session sheet; the layout keeps the one live status. */
  quiet?: boolean}) {
  const caption = presence === 'Replying' ? 'Replying…' : presence;
  const contents = <>{presence === 'Replying' ? <MessageCircle aria-hidden="true"/> : <span className="tutor-presence-dot" aria-hidden="true"/>}{caption}</>;
  return <>
    {onConnection ? <button type="button" className="tutor-presence-pill" data-v7-state="chip" data-presence={presence}
      aria-label={'Tutor status: ' + presence} aria-haspopup="dialog" onClick={onConnection}>{contents}</button> :
      <span className="tutor-presence-pill" data-presence={presence}>{contents}</span>}
    {!quiet && <span className="v7-sr-only" role="status">{caption}</span>}
  </>;
}

function TutorPresenceLight({presence}: {presence: Presence}) {
  const [open,setOpen]=useState(false),id=useId();
  return <span className="tutor-presence-control" onMouseEnter={()=>setOpen(true)} onMouseLeave={()=>setOpen(false)}>
    <button type="button" className="v7-icon-button tutor-presence-light" data-presence={presence}
      aria-label={'Tutor status: '+presence} aria-describedby={open?id:undefined}
      onClick={()=>setOpen(true)} onBlur={()=>setOpen(false)}
      onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();setOpen(false);}}}>
      <span aria-hidden="true"/>
    </button>
    <span className="v7-sr-only" role="status">{presence}</span>
    {open&&<span className="tutor-presence-tooltip" id={id} role="tooltip">{presence}</span>}
  </span>;
}

export function TutorOverview({page, busy, hasTurns, onBegin, onContinue, onWrite}: {
  page: TutorPageContext; busy: boolean; hasTurns: boolean; onBegin: () => void; onContinue: () => void; onWrite?: () => void;
}) {
  const {detail} = page, beta = useSurfaceBeta();
  const start = <section className="tutor-start" data-v7-layer={beta?'raised':undefined}>
    <div><p className="v7-eyebrow">On the table</p><h2>{detail.view.title}</h2>
      <div className="tutor-start-goal"><MathText source={detail.criterion || detail.objective}/></div></div>
    <div className="tutor-start-actions">
      <Button variant="primary" small disabled={busy} onClick={hasTurns ? onContinue : onBegin}>
        {hasTurns ? 'Continue conversation' : 'Begin session'}<ArrowRight aria-hidden="true"/>
      </Button>
      {onWrite && <Button variant="ghost" small onClick={onWrite}>Write a question</Button>}
    </div>
  </section>;
  if (!beta) return start;
  const current = currentStudyStep(detail.view);
  const last = detail.sessions.reduce<CheckpointDetail['sessions'][number] | undefined>((latest, session) =>
    !latest || Date.parse(session.lastActivityAt) > Date.parse(latest.lastActivityAt) ? session : latest, undefined);
  const status = last && {live:'In progress',paused:'Paused',ended:'Ended'}[last.display];
  return <div className="tutor-overview-canvas">
    {start}
    <section className="tutor-start-info" data-v7-layer="raised">
      <h2>Plan steps</h2>
      {detail.steps.length ? <ol>{detail.steps.map((step,index) => <li key={index} aria-current={index === current.index ? 'step' : undefined}>
        <MathText source={step}/>{index === current.index && <small>Current step</small>}
      </li>)}</ol> : <p>No steps have been saved for this checkpoint yet.</p>}
    </section>
    <section className="tutor-start-info" data-v7-layer="raised">
      <h2>What counts as unaided?</h2>
      <p>{isFlagOn('v8Look')?'Work through the argument in your own words, without notes, hints, or a worked solution.':'Try the proof or example in your own words, without notes, hints, or a worked solution.'} Explain why each step follows.</p>
      <p>If you need a hint while learning, try a fresh attempt on your own afterward.</p>
    </section>
    <section className="tutor-start-info" data-v7-layer="raised">
      <h2>Last session</h2>
      {last ? <>
        <p className="v7-meta"><time dateTime={last.lastActivityAt}>{formatShortDate(last.lastActivityAt)}</time> · {status}{last.minutes===null?'':' · '+last.minutes+' min'}</p>
        <MathText source={last.goal}/>
        <Link className="v7-button v7-secondary v7-small" to={'/s/'+encodeURIComponent(last.projectSlug)+'/'+last.number}>Open last session<ArrowRight aria-hidden="true"/></Link>
      </> : <p>No session has been saved for this checkpoint yet.</p>}
    </section>
  </div>;
}
