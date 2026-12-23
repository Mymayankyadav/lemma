import {PopOutSurface} from '../../popout/PopOutSurface';
import {useFloatingPoll,useFloatingView} from '../../popout/floatingWindow';
import {RadioGroup} from '../../../ui/v7/RadioGroup';
import {deviceToken} from '../../../data/study/live';
import {focusedMilliseconds} from '../../../lib/studyTime';
import {useEffect,useRef,useState,useSyncExternalStore,type ComponentPropsWithoutRef} from 'react';
import {haptic} from '../../../ui/v7/haptics';
import {playPhaseChime} from '../../../ui/v7/chime';
import {useMotionReduced} from '../../../ui/v7/effects';
import {hasOpenLayer,subscribeLayers} from '../../../ui/v7/layers';
import {Link,useNavigate,useSearchParams} from 'react-router';
import {Check,ChevronDown,CircleAlert,Clock3,Coffee,MoreHorizontal,Pause,Play,SkipForward,Smartphone,Waves} from 'lucide-react';
import {ActionSheet,type ActionItem} from '../../../ui/v7/ActionSheet';
import {useHome,useSettings} from '../../../data/hooks';
import {getStudyApi} from '../../../data/study';
import {getThoughtApi} from '../../../data/parked-thoughts';
import {getStudyEventApi} from '../../../data/study-events';
import type {StudyEntryRecord} from '../../../data/study/contract';
import {Button,Sheet,Stepper} from '../../../ui/v7/components';
import {RulerSlider} from '../../../ui/v7/RulerSlider';
import {formatDuration} from '../../../lib/format';
import {Emblem} from '../../../ui/v7/Emblem';
import {SubjectMark,subjectClass} from '../../../ui/v7/Subject';
import {v12On} from '../../../ui/v12/flag';
import {BarSlot, V12Bar} from '../../../ui/v12/AppBar';
import {V12Icon} from '../../../ui/v12/icons';
import {ImmersiveHeader} from '../../../app/v7/PageHeaders';
import {useSignatureElement,useSignatureNavigation} from '../../../app/v7/signatureTransition';
import {DriftCard} from './DriftCard';
import {timedPhase} from '../../../data/study/phase';
import {announceFocusChange,focusClock,focusEyebrow,focusWord,useActiveFocus} from '../../../app/v7/focus';
import {kitSubject} from '../../atlas/v7/model';
import {clockTime} from '../../home/v7/todayModel';
import {useToast} from '../../../ui/Toast';
import {isFlagOn} from '../../../flags';
import {turnDeskClock,useDeskLandscape,useWakeLock} from './deskClock';
import './focus.css';
import {Loader} from '../../../ui/v7/Loader';

const RING=280,STROKE=6,RADIUS=(RING-STROKE*2-10)/2,CIRCUMFERENCE=2*Math.PI*RADIUS;
const draftKey=(id:string)=>'lemma.v7.focus-intention.'+id;
function readDraft(id:string):string|null{try{return localStorage.getItem(draftKey(id));}catch{return null;}}
function writeDraft(id:string,value:string|null){try{if(value===null)localStorage.removeItem(draftKey(id));else localStorage.setItem(draftKey(id),value);}catch{/* a device-local convenience only */}}
const ratings=['Rough','Hard going','Steady','Good','Great'] as const;

/** Whole focused minutes so far (0 when less than half a minute has been focused). */
export function focusedMinutes(entry:StudyEntryRecord,now:number):number{
 return Math.round(focusedMilliseconds(entry,now)/60000);
}
/** R0 · F09: what a learner reads when a focus action fails: what happened and what is safe, never validation text. */
export function focusError(reason:unknown,action:'save'|'other'='other'):string{
 const message=reason instanceof Error?reason.message:'';
 if(/another device|changed/i.test(message))return 'This session changed on another device. Refresh to see where it is now.';
 if(/end must follow start|interval|minutes/i.test(message))return 'Less than a minute. Keep going or discard?';
 return action==='save'?'We couldn’t save this session. It is still running, so nothing is lost; try again.':'That didn’t work. Your session is still running; try again.';
}

/** Milliseconds focused so far (focus intervals only). */
export function focusedMs(entry:StudyEntryRecord,now:number):number{
 return focusedMilliseconds(entry,now);
}
/** N131 · L-04 / A4 focus orbit: where the orbiting point is, as a fraction of the ring (one turn per focused minute). */
export const orbitTurn=(ms:number)=>(Math.max(0,ms)%60_000)/60_000;
/** The orbit for an open-mode session: a ring the point traces once a minute; it rests when paused and ripples on Drifted. */
function FocusOrbit({entry,now,paused,drifted,reduced}:{entry:StudyEntryRecord;now:number;paused:boolean;drifted:boolean;reduced:boolean}){
 const turn=orbitTurn(focusedMs(entry,now)),angle=-Math.PI/2+2*Math.PI*turn;
 return <svg className="v7-focus-orbit" viewBox={'0 0 '+RING+' '+RING} aria-hidden="true" data-paused={paused?'true':undefined} data-drifted={drifted?'true':undefined} data-turn={turn.toFixed(3)} data-wrap={turn<1/30?'true':undefined}>
  <circle cx={RING/2} cy={RING/2} r={RADIUS} className="v7-focus-track"/>
  <circle cx={RING/2} cy={RING/2} r={RADIUS} className="v7-focus-arc" strokeDasharray={CIRCUMFERENCE} strokeDashoffset={CIRCUMFERENCE*(1-turn)} transform={'rotate(-90 '+RING/2+' '+RING/2+')'}/>
  {!reduced&&<circle cx={RING/2+Math.cos(angle)*RADIUS} cy={RING/2+Math.sin(angle)*RADIUS} r={5} className="v7-focus-head"/>}
  {drifted&&!reduced&&<circle cx={RING/2} cy={RING/2} r={RADIUS} className="v7-focus-ripple"/>}
 </svg>;
}
/** PLAN §6.3: one session, nothing else on screen. */
export default function FocusV7(){
 const floating=useFloatingView('Timer'),viewWindow=floating?.window??window,popIn=floating?.popIn;
 const {entry,loading,refresh,local:localTimer}=useActiveFocus(),navigate=useNavigate(),home=useHome(),notify=useToast();
 // The shared query's regular interval pauses while the workspace document is hidden.
 useFloatingPoll(viewWindow===window?undefined:viewWindow,30_000,()=>{
  if(document.visibilityState==='hidden')refresh();
 });
 const running=!!entry&&entry.status!=='paused';
 const [clockTimeNow,setClockTimeNow]=useState(Date.now);
 useEffect(()=>{
  if(!running)return;
  const tick=()=>setClockTimeNow(Date.now());
  tick();
  const timer=viewWindow.setInterval(tick,1000),clearInterval=viewWindow.clearInterval.bind(viewWindow);
  return ()=>clearInterval(timer);
 },[running,viewWindow]);
 const now=running?clockTimeNow:Date.now();
 const signature=useSignatureElement('focus'),sharedNavigation=useSignatureNavigation();
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[menu,setMenu]=useState(false);
 const [editing,setEditing]=useState(false),[draft,setDraft]=useState(''),[thought,setThought]=useState(''),[noted,setNoted]=useState<string|null>(null);
 const [finishing,setFinishing]=useState(false),[minutes,setMinutes]=useState(25),[rating,setRating]=useState<number|null>(null),[learned,setLearned]=useState('');
 const [confirmDiscard,setConfirmDiscard]=useState(false);
 const reduced=useMotionReduced();
 // AW6: a pomodoro phase that ends while Focus is open is felt (rise, pause, rise) and, with the chime on, heard; once
 // per phase. The app's own notification still announces it when Focus is not on screen.
 const chime=useSettings().data?.ui?.chime===true,endedPhase=useRef<string|null>(null);
 const timed=entry?timedPhase(entry,now):null,phaseEnds=timed&&!timed.paused?new Date(timed.endsAtMs).toISOString():null;
 useEffect(()=>{
  if(!phaseEnds||endedPhase.current===phaseEnds||now<Date.parse(phaseEnds))return;
  const fresh=now-Date.parse(phaseEnds)<5000;
  endedPhase.current=phaseEnds;
  if(fresh){haptic('pomodoro');void playPhaseChime(chime);}
 },[phaseEnds,now,chime]);
 const intention=entry?(readDraft(entry.id)??entry.intent):'';
 const project=home.data?.projects.find(item=>item.id===entry?.projectId);
 const subject=kitSubject(project?.subject.name??'');
 async function act(action:(fresh:StudyEntryRecord)=>Promise<unknown>){
  if(busy||!entry)return;setBusy(true);setError('');
  try{
   const fresh=localTimer?await (await import('../../../platform/timer')).readLineTimer():await getStudyApi().activeStudyEntry();
   if(!fresh||fresh.id!==entry.id||localTimer&&entry.version!==fresh.version)throw Error('This session changed on another device. Refresh to continue.');
   await action(fresh);
  }catch(reason){setError(focusError(reason));}
  finally{setBusy(false);announceFocusChange();}
 }
 const phaseChange=async(fresh:StudyEntryRecord)=>{
  if(localTimer){
   const timer=await import('../../../platform/timer');
   return timer.changeLineTimer(fresh.phase==='break'?'resume':'break',Date.now(),{},fresh);
  }
  if(getStudyApi().mode==='live'&&fresh.leaseDevice&&fresh.leaseExpiresAt&&Date.parse(fresh.leaseExpiresAt)>Date.now()&&fresh.leaseDevice!==deviceToken())throw Error('Timer lease belongs to another device');const api=getStudyApi();const leased=await api.takeLease(fresh.id,fresh.version);return api.nextPhase(fresh.id,leased.record.version);};
 const pause=()=>act(fresh=>localTimer?import('../../../actions/localTimer').then(({toggleLocal})=>toggleLocal(fresh)):
  fresh.status==='paused'?(fresh.phase==='break'||fresh.phase==='long_break'?phaseChange(fresh):getStudyApi().resumeStudyEntry(fresh.id,fresh.version)):getStudyApi().pauseStudyEntry(fresh.id,fresh.version));
 const takeBreak=()=>act(phaseChange);
 const openFinish=()=>{if(!entry)return;
  if(localTimer&&entry.status==='running'&&focusedMinutes(entry,Date.now())>0){
   void act(async fresh=>{
    const stopped=await (await import('../../../platform/timer')).changeLineTimer('finish',Date.now(),{},fresh);
    if(!stopped)return;
    setMinutes(focusedMinutes(stopped,Date.now()));setRating(null);setLearned('');setConfirmDiscard(false);setFinishing(true);
   });
   return;
  }
  setMinutes(focusedMinutes(entry,Date.now()));setRating(null);setLearned('');setConfirmDiscard(false);setFinishing(true);};
 const save=()=>act(async fresh=>{
  if(localTimer){
   const {changeLineTimer}=await import('../../../platform/timer');
   await changeLineTimer('save',Date.now(),{rating:(rating as StudyEntryRecord['rating'])??null,reflection:learned.trim()||null},fresh);
   window.dispatchEvent(new Event('lemma:line-timer-saved'));
   setFinishing(false);
   notify('Logged '+minutes+' min on this phone',{tone:'success'});
   navigate('/');
   return;
  }
  const saved=await getStudyApi().saveStudyEntry(fresh.id,fresh.version,{minutes,rating:(rating as StudyEntryRecord['rating'])??null,reflection:learned.trim()||null});
  const local=readDraft(fresh.id);
  // Running intention edits are device-local drafts; they are corrected through the existing API once logged.
  if(local&&local!==fresh.intent)await getStudyApi().correctStudyEntry(saved.record.id,saved.record.version,{intent:local});
  writeDraft(fresh.id,null);setFinishing(false);
  notify('Logged '+minutes+' min'+(project?' to '+project.title:''),{tone:'success'});
  navigate('/');
 });
 const discard=()=>act(async fresh=>{
  if(localTimer)await (await import('../../../platform/timer')).discardLineTimer(fresh.id,fresh.version);
  else await getStudyApi().discardStudyEntry(fresh.id,fresh.version);
  writeDraft(fresh.id,null);setFinishing(false);navigate('/');
 });
 const park=async()=>{
  if(!entry||!thought.trim())return;
  try{
   if(localTimer)await (await import('../../../platform/timer')).parkLineThought(entry.id,thought.trim(),crypto.randomUUID());
   else await getThoughtApi().createThought({text:thought.trim(),studyEntryId:entry.id});
   setThought('');setNoted('Parked');
  }
  catch{setError('We couldn’t park that thought. It is still in the box; try again.');}
 };
 const drifted=async()=>{
  if(!entry)return;
  if(localTimer){setError('This needs a connection.');return;}
  try{await getStudyEventApi().recordEvent({entryId:entry.id,kind:'drift',durationMinutes:1});setNoted('Noted');}
  catch{setError('We couldn’t note that. Try again.');}
 };
 // N157 · U4 S16 (flag v7DeskClock): the desk clock in landscape or with one tap; the screen stays awake while it runs;
 // a tap anywhere shows the controls for a while.
 const deskFlag=isFlagOn('v7DeskClock'),landscape=useDeskLandscape(),[deskChosen,setDeskChosen]=useState<boolean|null>(null);
 const [deskLandscape,setDeskLandscape]=useState(landscape),clockSurface=useRef<HTMLElement>(null);
 useEffect(()=>{
  if(landscape===deskLandscape)return;
  if(!deskFlag||!entry||deskChosen!==null||reduced){setDeskLandscape(landscape);return;}
  const frame=requestAnimationFrame(()=>turnDeskClock(clockSurface.current,()=>setDeskLandscape(landscape),false));
  return ()=>cancelAnimationFrame(frame);
 },[deskFlag,landscape,deskLandscape,deskChosen,entry?.id,reduced]);
 const [deskControls,setDeskControls]=useState(false),[chromeFocused,setChromeFocused]=useState(false),[pointerDown,setPointerDown]=useState(false);
 const layerOpen=useSyncExternalStore(subscribeLayers,()=>hasOpenLayer(viewWindow.document),()=>false);
 const desk=deskFlag&&!!entry&&(deskChosen??deskLandscape);
 const showChrome=deskControls||chromeFocused||menu||finishing||layerOpen;
 const holdChrome=menu||finishing||editing||chromeFocused||pointerDown||layerOpen;
 useWakeLock(desk&&entry?.status==='running');
 useEffect(()=>{
  if(!desk||!showChrome||holdChrome)return;
  const timer=window.setTimeout(()=>setDeskControls(false),4000);
  return ()=>window.clearTimeout(timer);
 },[desk,showChrome,holdChrome]);
 useEffect(()=>{
  if(!desk)return;
  const pointers=new Set<number>();
  const down=(event:PointerEvent)=>{pointers.add(event.pointerId);setPointerDown(true);};
  const up=(event:PointerEvent)=>{pointers.delete(event.pointerId);setPointerDown(pointers.size>0);};
  const blur=()=>{pointers.clear();setPointerDown(false);};
  viewWindow.addEventListener('pointerdown',down,true);
  viewWindow.addEventListener('pointerup',up,true);viewWindow.addEventListener('pointercancel',up,true);viewWindow.addEventListener('blur',blur);
  return ()=>{
   viewWindow.removeEventListener('pointerdown',down,true);
   viewWindow.removeEventListener('pointerup',up,true);viewWindow.removeEventListener('pointercancel',up,true);viewWindow.removeEventListener('blur',blur);
   setPointerDown(false);
  };
 },[desk,viewWindow]);
 function toggleDesk(){
  turnDeskClock(clockSurface.current,()=>{setDeskControls(true);setDeskChosen(!desk);},reduced);
 }
 // N123: "Finish" on the Android lock screen pauses the session and opens this screen with ?finish=1 to log it.
 const [params,setParams]=useSearchParams();
 useEffect(()=>{if(params.get('finish')!=='1'||!entry)return;openFinish();const next=new URLSearchParams(params);next.delete('finish');setParams(next,{replace:true});// eslint-disable-line react-hooks/exhaustive-deps
 },[params,entry]);
 useEffect(()=>{if(!noted)return;const timer=window.setTimeout(()=>setNoted(null),1000);return ()=>window.clearTimeout(timer);},[noted]);
 // Desktop keys: Space pauses or resumes, B takes a break, Esc minimises.
 const keys=useRef({pause,takeBreak,finishing,editing});keys.current={pause,takeBreak,finishing,editing};
 useEffect(()=>{
  const handler=(event:KeyboardEvent)=>{
   const target=event.target as HTMLElement|null;
   if(hasOpenLayer(viewWindow.document)||keys.current.finishing||keys.current.editing||target?.closest('input,textarea,select,[contenteditable],dialog'))return;
   if(event.key===' '&&!target?.closest('button,a[href]')){event.preventDefault();void keys.current.pause();}
   else if(event.key==='b'||event.key==='B')void keys.current.takeBreak();
   else if(event.key==='Escape'){if(popIn)popIn();else navigate('/');}
  };
  viewWindow.addEventListener('keydown',handler);return ()=>viewWindow.removeEventListener('keydown',handler);
 },[navigate,popIn,viewWindow]);
 const main={id:'main-content',className:'v7-focus','aria-label':'Focus'};
 if(loading)return <PopOutSurface title="Timer" page={main}>{()=><Loader className="v7-focus-empty" label="Opening your session…"/>}</PopOutSurface>;
 if(!entry)return <PopOutSurface title="Timer" page={main}>{()=><>
  {v12On()?<V12Bar tier="focus" titleAs="p" title="Focus" sub="No session running" leading={<BarSlot icon="close" label="Close" onClick={()=>{void navigate('/');}}/>}/>
   :<ImmersiveHeader leave={<Link className="v7-icon-button" to="/" aria-label="Back to Today"><ChevronDown aria-hidden="true"/></Link>} center={<span className="v7-meta">Focus</span>}/>}
  <div className="v7-focus-empty"><h1 className="v7-hub-title">No session running</h1><p className="v7-meta">Start one from Today, from a study block, or with Quick focus.</p>
   <Link className="v7-button v7-primary" to="/"><span>Go to Today</span></Link>
   {v12On()&&<Link className="v7-button v7-secondary" to="/mindful"><span>Take a mindful pause</span></Link>}</div>
 </>}</PopOutSurface>;
 const word=focusWord(entry),clock=focusClock(entry,now),eyebrow=focusEyebrow(entry),onBreak=word==='Break';
 const menuNote=clock.endsAt?'This phase ends at '+clockTime(clock.endsAt,Intl.DateTimeFormat().resolvedOptions().timeZone)+'.':undefined;
 const timerActions:ActionItem[]=[
  ...(deskFlag?[{label:desk?'Leave the desk clock':'Desk clock',hint:'Large digits and the intention; the screen stays awake',icon:<Clock3 aria-hidden="true"/>,onClick:toggleDesk}]:[]),
  ...(entry.mode&&entry.mode!=='open'?[{label:'Skip to the next phase',hint:'End this phase now',disabled:busy,icon:<SkipForward aria-hidden="true"/>,onClick:()=>{void act(phaseChange);}}]:[]),
  {label:'Take control on this device',hint:localTimer?'This needs a connection.':'Run the timer here instead of the other device',disabled:busy||!!localTimer,icon:<Smartphone aria-hidden="true"/>,onClick:()=>{void act(fresh=>getStudyApi().takeLease(fresh.id,fresh.version));}},
 ];
 const offset=clock.progress===null?0:CIRCUMFERENCE*(1-clock.progress),angle=-Math.PI/2+2*Math.PI*(clock.progress??0);
 const interactions: Pick<ComponentPropsWithoutRef<'main'>,'onFocusCapture'|'onBlurCapture'|'onClick'>={
  onFocusCapture:event=>{if((event.target as Element).closest('.v7-immersive-header,.v7-focus-bottom')){setChromeFocused(true);setDeskControls(true);}},
  onBlurCapture:event=>{if(!(event.relatedTarget as Element|null)?.closest?.('.v7-immersive-header,.v7-focus-bottom'))setChromeFocused(false);},
  onClick:desk?event=>{if(!(event.target as Element).closest('button,a,input,form,dialog,[role="dialog"]'))setDeskControls(true);}:undefined,
 };
 return <PopOutSurface title="Timer" pageEvents={interactions} page={{...main,className:main.className+' '+subjectClass(subject),'data-word':word,
  'data-desk':desk?'':undefined,'data-desk-controls':desk&&showChrome?'':undefined}}>{({button})=><>
  {desk&&<p className="v7-sr-only" role="status">Desk clock. Tap anywhere for the controls.</p>}
  {/* V12 (frames focus-running, focus-paused): Focus over its state and subject; Close leaves the timer running. */}
  {v12On()?<V12Bar tier="focus" titleAs="p" title="Focus" sub={focusStepLine(word,project?(subject==='Other'?project.subject.name:subject):null)}
   leading={<BarSlot icon="close" label="Close" onClick={()=>{void navigate('/',{viewTransition:sharedNavigation});}}/>}
   trailing={[<div key="more" className="v7-focus-more">{button}<button type="button" className="v12-slot" aria-label="Timer details" aria-haspopup={popIn?'dialog':'menu'} aria-expanded={menu}
    onClick={event=>{event.currentTarget.focus();setDeskControls(true);setMenu(true);}}><V12Icon name="more"/></button></div>]}/>
  :<ImmersiveHeader leave={<Link className="v7-icon-button" to="/" viewTransition={sharedNavigation} aria-label="Minimise"><ChevronDown aria-hidden="true"/></Link>}
   center={project?<span className="v7-focus-subject"><span className={'v7-tag '+subjectClass(subject)}><SubjectMark subject={subject}/><span>{subject==='Other'?project.subject.name:subject}</span></span><span className="v7-meta">{project.title}</span></span>:<span className="v7-meta">Focus</span>}
   more={<div className="v7-focus-more">{button}<button type="button" className="v7-icon-button" aria-label="Timer details" aria-haspopup={popIn?'dialog':'menu'} aria-expanded={menu}
    onClick={event=>{event.currentTarget.focus();setDeskControls(true);setMenu(true);}}><MoreHorizontal aria-hidden="true"/></button></div>}/>}
  {popIn ? <Sheet open={menu} onClose={()=>setMenu(false)} title="Timer">
   {menuNote&&<p className="v7-action-note v7-meta">{menuNote}</p>}
   <div className="v7-action-list">
    {timerActions.map(item=><button key={item.label} type="button" className="v7-action-row" disabled={item.disabled}
     onClick={()=>{setMenu(false);item.onClick();}}>
     <span className="v7-action-icon" aria-hidden="true">{item.icon}</span>
     <span className="v7-action-text"><span className="v7-action-label">{item.label}</span><span className="v7-action-hint">{item.hint}</span></span>
    </button>)}
   </div>
  </Sheet> : <ActionSheet open={menu} onClose={()=>setMenu(false)} title="Timer" label="Timer details" note={menuNote} items={timerActions}/>}
  <h1 className="v7-sr-only">Focus · {word}</h1>
  <DriftCard entryId={entry.id}/>
  <section ref={clockSurface} className="v7-focus-centre" aria-label="Timer" data-v7-signature={signature}>
   {/* FO1/KC23: the emblem is centred on the timer, with the kit's Night hero glow; eyebrow, timer and intention are one block. */}
   <div className="v7-focus-emblem" aria-hidden="true" data-still={reduced||onBreak?'true':undefined}>
    {onBreak?<span className="v7-focus-breath" data-still={reduced?'true':undefined}/>:<Emblem subject={subject} seed={entry.projectId??entry.id} size={520} animate={false}/>}
   </div>
   {clock.progress!==null?<div className="v7-focus-ring" data-word={word}>
    <svg viewBox={'0 0 '+RING+' '+RING} aria-hidden="true">
     <circle cx={RING/2} cy={RING/2} r={RADIUS} className="v7-focus-track"/>
     <circle cx={RING/2} cy={RING/2} r={RADIUS} className="v7-focus-arc" strokeDasharray={CIRCUMFERENCE} strokeDashoffset={offset} transform={'rotate(-90 '+RING/2+' '+RING/2+')'}/>
     <circle cx={RING/2+Math.cos(angle)*RADIUS} cy={RING/2+Math.sin(angle)*RADIUS} r={5} className="v7-focus-head"/>
    </svg>
    <div className="v7-focus-readout"><p className="v7-eyebrow" aria-live="polite">{eyebrow}</p>
     <time className="v7-focus-time" aria-label={clock.label+' left'} data-testid="focus-clock">{clock.label}</time>
     {clock.endsAt&&<p className="v7-meta">ends {clockTime(clock.endsAt,Intl.DateTimeFormat().resolvedOptions().timeZone)}</p>}</div>
   </div>:isFlagOn('focusOrbit')?<div className="v7-focus-ring" data-word={word} data-orbit="">
    <FocusOrbit entry={entry} now={now} paused={entry.status==='paused'} drifted={noted==='Noted'} reduced={reduced}/>
    <div className="v7-focus-readout"><p className="v7-eyebrow" aria-live="polite">{eyebrow}</p>
     <time className="v7-focus-time" aria-label={clock.label+' focused'} data-testid="focus-clock">{clock.label}</time></div>
   </div>:<div className="v7-focus-open"><p className="v7-eyebrow" aria-live="polite">{eyebrow}</p>
    <time className="v7-focus-time" aria-label={clock.label+' focused'} data-testid="focus-clock">{clock.label}</time></div>}
   {editing?<form className="v7-focus-intention-form" onSubmit={event=>{event.preventDefault();writeDraft(entry.id,draft.trim()&&draft.trim()!==entry.intent?draft.trim():null);setEditing(false);}}>
    <label className="v7-sr-only" htmlFor="v7-focus-intention">Intention</label>
    <input id="v7-focus-intention" autoFocus maxLength={200} value={draft} onChange={event=>setDraft(event.target.value)} onBlur={event=>event.currentTarget.form?.requestSubmit()}/>
   </form>:<button type="button" className="v7-focus-intention" onClick={()=>{if(localTimer){setError('This needs a connection.');return;}setDraft(intention);setEditing(true);}} aria-label={'Intention: '+intention+'. Edit'}>{intention}</button>}
  </section>
  <section className="v7-focus-bottom" aria-label="Session controls">
   <form className="v7-focus-thought" onSubmit={event=>{event.preventDefault();void park();}}>
    <label className="v7-sr-only" htmlFor="v7-focus-thought">Park a thought</label>
    <input id="v7-focus-thought" placeholder="Park a thought…" value={thought} onChange={event=>setThought(event.target.value)} enterKeyHint="done"/>
    <button type="button" className="v7-focus-drift" onClick={()=>{void drifted();}} aria-label="Drifted: log a distraction"><Waves aria-hidden="true"/><span aria-hidden="true">Drifted</span></button>
   </form>
   <p className="v7-focus-noted" role="status">{noted?<><Check aria-hidden="true"/>{noted}</>:' '}</p>
   {!!error&&<div className="v7-focus-error" role="alert"><CircleAlert aria-hidden="true"/><p>{error}</p><Button small variant="ghost" onClick={()=>setError('')}>Dismiss</Button></div>}
   <div className="v7-focus-controls">
    <div><button type="button" className="v7-focus-control" disabled={busy||onBreak||entry.status==='paused'} onClick={()=>{void takeBreak();}} aria-label="Take a break"><Coffee aria-hidden="true"/></button><span>Break</span></div>
    <div><button type="button" className="v7-focus-control v7-focus-main" disabled={busy} onClick={()=>{void pause();}} aria-label={entry.status==='paused'||localTimer&&onBreak?(onBreak?'Resume now':'Resume'):'Pause'}>
     {entry.status==='paused'||localTimer&&onBreak?<Play aria-hidden="true"/>:<Pause aria-hidden="true"/>}</button><span>{entry.status==='paused'||localTimer&&onBreak?(onBreak?'Resume now':'Resume'):'Pause'}</span></div>
    {/* PA4/FO5: Finish stays secondary until the planned length is reached, so a running timer does not invite stopping early. */}
    <div><button type="button" className={'v7-focus-control'+(clock.progress!==null&&clock.progress>=1?' v7-focus-finish':'')} disabled={busy} onClick={openFinish} aria-label="Finish"><Check aria-hidden="true"/></button><span>Finish</span></div>
   </div>
  </section>
  {finishing&&minutes<1?<Sheet open onClose={()=>setFinishing(false)} title="Less than a minute" eyebrow={eyebrow}
   footer={<><Button variant="ghost" onClick={()=>setFinishing(false)}>Keep going</Button><Button variant="primary" destructive loading={busy} onClick={()=>{void discard();}}>Discard session</Button></>}>
   <p>Keep going or discard this session.</p>
  </Sheet>:
  <Sheet open={finishing} onClose={()=>setFinishing(false)} title="Log this session" eyebrow={eyebrow}
   footer={<Button variant="primary" disabled={busy} onClick={()=>{void save();}}>Save</Button>}>
   <div className="v7-focus-finish-form">
    {localTimer?<p>{formatDuration(minutes)}</p>:<>
    <RulerSlider label="Focused time" value={minutes} min={1} max={1440} step={1} onChange={setMinutes} format={formatDuration}/>
    <Stepper label="Adjust focused time" unit="min" value={minutes} min={1} max={1440} onChange={setMinutes}/></>}
    <fieldset className="v7-focus-rating"><legend>How did it go?</legend>
     <RadioGroup label="How did it go?" value={rating??undefined} onChange={setRating}
      options={ratings.map((label,index)=>({value:index+1,'aria-label':label,children:<span aria-hidden="true"/>}))}/>
     <p className="v7-meta"><span>Rough</span><span>Great</span></p></fieldset>
    <label className="v7-today-field">What did you learn? <span className="v7-meta">Optional</span>
     <textarea rows={3} value={learned} onChange={event=>setLearned(event.target.value)}/></label>
    {/* R1 · F17/F39: Save is the footer's only, full-width action; a destructive action lives last in the body. */}
    <div className="v7-sheet-danger-zone">{confirmDiscard?<><p className="v7-meta" role="status">Discarding removes this session's time. It can't be undone.</p>
     <Button small destructive disabled={busy} onClick={()=>{void discard();}}>Discard this session</Button></>
     :<Button small variant="ghost" destructive onClick={()=>setConfirmDiscard(true)}>Discard session</Button>}</div>
   </div>
  </Sheet>}
 </>}</PopOutSurface>;
}

/** V12 (frames focus-running, focus-paused): the focus bar's step line, "Running · Real Analysis". */
export function focusStepLine(word:'Focus'|'Break'|'Paused',subject:string|null):string{
 const state=word==='Paused'?'Paused':word==='Break'?'On a break':'Running';
 return subject?state+' · '+subject:state;
}
