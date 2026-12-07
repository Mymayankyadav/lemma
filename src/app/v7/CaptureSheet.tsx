import {isFlagOn} from '../../flags';
import {setMoneyCaptureText,type MoneyCaptureRoute} from '../../data/money/capture';
import {FirstUseHint} from '../../ui/v7/FirstUseHint';
import FirstCardPanel from '../../features/cards/v7/FirstCardPanel';
import {CardEditorSheet} from '../../features/cards/v7/CardEditorSheet';
import type {EditorValue} from '../../features/cards/Editor';
import {createContext,useContext,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {useNavigate} from 'react-router';
import {Clock3,IndianRupee,MessageSquareText,Mic,Package,Split,X} from 'lucide-react';
import {MEANING_ICON} from '../../ui/v7/meanings';
import {getApi} from '../../data';
import {useQueryClient} from '@tanstack/react-query';
import {useCalendarIdentity,useCalendarRangeCache} from '../../data/study/calendarRange';
import {useHome,useSettings} from '../../data/hooks';
import {getStudyApi} from '../../data/study';
import {getTaskApi} from '../../data/tasks';
import {getThoughtApi} from '../../data/parked-thoughts';
import {calendarBlockDraft,type CalendarBlockDraft} from '../../features/calendar/block-sheet/blockDraft';
import {localClockInstant} from '../../features/time-log/local-time';
import {useStudyUi} from '../../data/StudyUiRelease';
import TaskSheetV7 from '../../features/tasks/v7/TaskSheetV7';
import {taskInput,type CapturedTaskDraft} from '../../features/tasks/taskDraft';
import {Button} from '../../ui/v7/Controls';
import {Segmented} from '../../ui/v7/components';
import {useToast} from '../../ui/Toast';
import {recentSession,recentSessionForMountedView} from '../../ui/v7/recentScope';
import {useActiveFocus} from './focus';
import {addLabel,captureKinds,captureTaskDraft,defaultStart,kindLabel,parseCapture,type CaptureKind} from './captureModel';
import {captureMenuTitle} from './captureMenuModel';
import {acknowledgeCaptureText,peekCaptureText} from '../../platform/share';
import {useNativeVoice} from '../../platform/voice';
import {OverlayFrame} from './LazyOverlay';
import type {SheetProps} from '../../ui/v7/Sheet';
import {prepareSheetStep} from '../../ui/v7/sheetPresence';
import {openCalendarAfterSheet} from './calendarHandoff';
import BlockSheet from '../../features/calendar/block-sheet/BlockSheet';
import {getDemoProfile,getMode} from '../../data/mode';
import {dayKey} from '../../features/calendar/model';
import {authOwner} from '../../data/authBoundary';
import {useBaseSurfaceMotion,useSurfaceBeta} from '../surfaceBeta';

type Details={type:'task';draft:CapturedTaskDraft}|{type:'block';draft:CalendarBlockDraft}|{type:'card'|'first-card'|'thought'};

const CaptureStep=createContext<{onBack:()=>void;dirty:boolean}|null>(null);
const cardSessionChanged='The account changed. Reopen Capture to save the card.';

function CaptureDetailFrame({title,children,eyebrow,footer,dirty,full}:SheetProps){
 const uiBeta=useSurfaceBeta();
 const step=useContext(CaptureStep);
 return <OverlayFrame title={title} eyebrow={eyebrow} footer={footer} onBack={step?.onBack} dirty={step?.dirty||dirty}
  full={uiBeta&&full}>
  <div className="v7-capture-step">{children}</div>
 </OverlayFrame>;
}

const icons={task:MEANING_ICON.task,block:Clock3,card:MEANING_ICON.card,thought:MessageSquareText} as const;
/** Resolve civil time, not elapsed minutes since midnight: DST days can have 23 or 25 hours. */
export function instantAt(date:string,time:string,zone:string):string{
 const instant=localClockInstant(date,time,zone);
 if(!instant)throw new Error('Choose a valid local date and time.');
 return instant;
}
/** Explicit capture types, removable tokens and a footer that names the result. N302: `focused` is the drawer opened from
 *  the + menu for one kind, so it drops the type switcher and the Money row and is titled for that kind. */
export default function CaptureSheet({onClose,initialKind=null,picker=false,moneyFirst=false,focused=false}:{onClose:()=>void;initialKind?:CaptureKind|null;picker?:boolean;moneyFirst?:boolean;focused?:boolean}){
 const calendar=useCalendarRangeCache(useCalendarIdentity()),cache=useQueryClient();
 const panelMotion=useBaseSurfaceMotion()?'':undefined;
 const refreshBlocks=()=>{
  void calendar.refresh();
  void cache.invalidateQueries({queryKey:['home','today-day']});
  void cache.invalidateQueries({queryKey:['home','workspace']});
 };
 const home=useHome(),settings=useSettings(),{entry}=useActiveFocus(),navigate=useNavigate(),notify=useToast();
 const zone=settings.data?.timeZone??Intl.DateTimeFormat().resolvedOptions().timeZone??'UTC';
 const [captureSession]=useState(recentSessionForMountedView);
 const [shared]=useState(peekCaptureText);
 const [text,setText]=useState(shared?.text??''),voice=useNativeVoice(),[chosen,setChosen]=useState<CaptureKind|null>(initialKind),[ignored,setIgnored]=useState<ReadonlySet<string>>(new Set());
 useEffect(()=>{if(shared)acknowledgeCaptureText(shared.id);},[shared]);
 const [defaultKind]=useState<CaptureKind>(()=>entry?'thought':'task');
 const [card,setCard]=useState<{front:string;back:string}|null>(null);
 const chooseType=picker&&!text&&!chosen;
 const repair=useStudyUi();
 const firstCardEnabled=getMode()==='demo'?getDemoProfile()==='first-use':repair&&!!authOwner();
 const [details,setDetails]=useState<Details|null>(null);
 const [thought,setThought]=useState('');
 const [blockKind,setBlockKind]=useState<'study'|'busy'>('study');
 const field=useRef<HTMLTextAreaElement>(null),panel=useRef<HTMLDivElement>(null);
 const caret=useRef<[number,number,'forward'|'backward'|'none']|null>(null);
 const pendingStep=useRef<(() => void)|undefined>(undefined);
 function showDetails(next:Details|null){
  const host=panel.current?.closest<HTMLDialogElement>('dialog[open]');
  pendingStep.current=host?prepareSheetStep(host,next?1:-1):undefined;
  setDetails(next);
 }
 useLayoutEffect(()=>{
  pendingStep.current?.();
  pendingStep.current=undefined;
  if(!details&&field.current){
   if(!field.current.closest('dialog:not([open])')&&document.activeElement!==field.current)field.current.focus({preventScroll:true});
   if(caret.current)field.current.setSelectionRange(...caret.current);
  }
 },[details]);
 const saving=useRef(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const paths=useMemo(()=>(home.data?.projects??[]).filter(project=>!project.system&&project.status!=='archived').map(project=>({id:project.id,slug:project.slug,title:project.title})),[home.data]);
 const selectedKind=chosen??defaultKind;
 const parse=useMemo(()=>parseCapture(text,{now:new Date(),zone,paths,session:defaultKind==='thought'},ignored,selectedKind),[text,zone,paths,defaultKind,ignored,selectedKind]);
 const kind=parse.kind,project=home.data?.projects.find(item=>item.id===parse.path?.id);
 const faces=card??{front:text.includes('::')?parse.front:text,back:parse.back};
 const front=faces.front.trim(),cardBack=faces.back.trim();
 const hasInput=kind==='card'?!!(front||cardBack):!!text.trim();
 const tokens=repair&&kind==='block'&&blockKind==='busy'?parse.tokens.filter(token=>token.type!=='path'):parse.tokens;
 const start=defaultStart(parse.date,parse.time,{now:new Date(),zone});
 const title=parse.title;
 const taskDraft=()=>captureTaskDraft(parse,start.date,zone,project?.subject.id??null);
 // Every block needs a zoned start, even without explicit tokens. Task expansion
 // also binds a wall-clock zone because the owner may add a due time in the full form.
 const hasOwnerZone=!!settings.data?.timeZone;
 const waitingToSave=!hasOwnerZone&&(kind==='block'||(kind==='task'&&!!(parse.date||parse.time)));
 const waitingToExpand=!hasOwnerZone&&(kind==='task'||kind==='block');
 const reason=waitingToSave?'Your time zone must load before saving a scheduled item.':kind==='card'?front&&cardBack?'':'Write the front and back of the card.':!hasInput?'Type something to add.':kind!=='block'&&!title?'Add a title.':'';
 function reset(){setText('');setCard(null);setChosen(initialKind);setBlockKind('study');setIgnored(new Set());setError('');}
 function close(){reset();onClose();}
 function back(){showDetails(null);setThought('');setError('');}
 function rememberCaret(){
  if(field.current)caret.current=[field.current.selectionStart,field.current.selectionEnd,field.current.selectionDirection??'none'];
 }
 const cardSessionCurrent=()=>captureSession===recentSession();
 function checkCardSession(){
  if(!cardSessionCurrent())throw Error(cardSessionChanged);
 }
 function undoCard(api:ReturnType<typeof getApi>,noteNo:number){
  if(!cardSessionCurrent())return;
  void api.setNoteStatus(noteNo,'deleted').catch(()=>{
   if(cardSessionCurrent())notify('Could not undo the card.',{tone:'danger'});
  });
 }
 async function emptyLibrary(api:ReturnType<typeof getApi>){
  const page=await api.searchCardsPage({query:'',offset:0});
  return page.rows.length===0&&page.nextOffset===null;
 }
 async function fullCard(value:EditorValue){
  if(saving.current)return;
  saving.current=true;setBusy(true);setError('');
  try{
   checkCardSession();
   const api=getApi(),made=await api.createNote(value);
   if(!cardSessionCurrent())return;
   notify('Card added',{tone:'success',action:{label:'Undo',onClick:()=>undoCard(api,made.noteNo)}});
   close();
  }catch(failure){setError(failure instanceof Error?failure.message:'Could not save the card.');}
  finally{saving.current=false;setBusy(false);}
 }
 async function save(){
  if(saving.current||reason)return;saving.current=true;setBusy(true);setError('');
  try{
   if(kind==='task'){
    const draft=taskDraft(),api=getTaskApi(),made=await api.createTask(taskInput(draft.values,draft.zone));
    notify('Task added',{tone:'success',undoConflictKey:'task:'+made.record.id,action:{label:'Undo',onClick:()=>
     api.deleteTask(made.record.id,made.record.version).catch(()=>notify('Could not undo the task. Reopen it to check its current version.',{tone:'danger'}))}});
   }else if(kind==='block'){
    const api=getStudyApi(),minutes=parse.minutes??30,startsAt=instantAt(start.date,start.time,zone);
    const type=repair?blockKind:'study';
    const made=await api.createCalendarBlock({kind:type,title:parse.title||(type==='busy'?'Busy':project?project.title+' study':'Study block'),startsAt,endsAt:new Date(Date.parse(startsAt)+minutes*60_000).toISOString(),
     timeZone:zone,projectId:type==='study'?project?.id??null:null,subjectId:type==='study'?project?.subject.id??null:null});
    refreshBlocks();
    notify('Block added for '+start.time,{tone:'success',action:{label:'Undo',onClick:()=>{
     void api.deleteCalendarBlock(made.record.id,made.record.version).then(refreshBlocks)
      .catch(()=>notify('Could not undo the time block.',{tone:'danger'}));
    }}});
   }else if(kind==='card'){
    checkCardSession();
    const api=getApi();
    if(firstCardEnabled){
     const empty=await emptyLibrary(api);
     checkCardSession();
     if(empty){rememberCaret();showDetails({type:'first-card'});return;}
    }
    const target=project??home.data?.projects.find(item=>!item.system);
    if(!target)throw Error('Add a path before adding cards.');
    const made=await api.createNote({projectSlug:target.slug,front,back:cardBack,type:'basic',kind:'other'});
    if(!cardSessionCurrent())return;
    notify('Card added to '+target.title,{tone:'success',action:{label:'Undo',onClick:()=>undoCard(api,made.noteNo)}});
   }else{
    await parkThought(parse.title||text.trim());
   }
   close();
  }catch(reasonError){setError(reasonError instanceof Error?reasonError.message:'That did not work. Try again.');}
  finally{saving.current=false;setBusy(false);}
 }
 async function parkThought(value:string){
  const api=getThoughtApi(),made=await api.createThought({studyEntryId:entry?.id??null,text:value});
  notify('Thought parked',{tone:'success',action:{label:'Undo',onClick:()=>{void api.deleteThought(made.record.id,made.record.version);}}});
 }
 async function saveThought(){
  if(saving.current||!thought.trim())return;
  saving.current=true;setBusy(true);setError('');
  try{await parkThought(thought.trim());close();}
  catch(problem){setError(problem instanceof Error?problem.message:'Could not park the thought.');}
  finally{saving.current=false;setBusy(false);}
 }
 function more(){
  if(saving.current||waitingToExpand)return;
  rememberCaret();setError('');
  if(kind==='card'&&!cardSessionCurrent()){setError(cardSessionChanged);return;}
  if(kind==='card'&&firstCardEnabled){
   saving.current=true;setBusy(true);
   void emptyLibrary(getApi()).then(empty=>{
    checkCardSession();
    showDetails({type:empty?'first-card':'card'});
   })
    .catch(failure=>setError(failure instanceof Error?failure.message:'Could not load the card library.'))
    .finally(()=>{saving.current=false;setBusy(false);});
   return;
  }
  if(kind==='task'){showDetails({type:'task',draft:taskDraft()});return;}
  if(kind==='card'){showDetails({type:'card'});return;}
  if(kind==='thought'){setThought(parse.title||text.trim());showDetails({type:'thought'});return;}
  try{
   const draft=calendarBlockDraft({title:parse.title,kind:repair?blockKind:'study',startsAt:instantAt(start.date,start.time,zone),
    minutes:parse.minutes??30,zone,projectId:project?.id??null,subjectId:project?.subject.id??null,taskId:null});
   showDetails({type:'block',draft});
  }catch(problem){setError(problem instanceof Error?problem.message:'Check the date and time.');}
 }
 function placeInCalendar(draft:CalendarBlockDraft){
  const date=dayKey(new Date(draft.startsAt),draft.zone);
  openCalendarAfterSheet(close,()=>{void navigate('/calendar?view=day&date='+date+'&new=block',{state:{calendarBlockDraft:draft}});});
 }
 function moneyCapture(route:MoneyCaptureRoute){setMoneyCaptureText(text,route);close();void navigate(route);}
 const moneyGroup=!focused&&kind!=='card'&&isFlagOn('money')&&<div className="v7-capture-types" role="group" aria-label="Money capture">
   <Button variant="ghost" disabled={busy} onClick={()=>moneyCapture('/money/log')}><IndianRupee aria-hidden="true"/>Spend</Button>
   {isFlagOn('moneySupplies')&&<Button variant="ghost" disabled={busy} onClick={()=>moneyCapture('/money/supplies/add')}><Package aria-hidden="true"/>Supply</Button>}
   {(moneyFirst||/^(?:should i|can i afford)\b/i.test(text.trim()))&&<Button variant="ghost" disabled={busy} onClick={()=>moneyCapture('/money/ask')}><Split aria-hidden="true"/>Ask Lemma</Button>}
  </div>;
 const cardDraft={front,back:cardBack,projectSlug:project?.slug??paths[0]?.slug??''};
 const dirty=!!text.trim()||!!card?.front.trim()||!!card?.back.trim()||!!thought.trim();
 const fullCardForm=<CardEditorSheet open onClose={back} frame={CaptureDetailFrame} draft={cardDraft}
  busy={busy} submitError={error} onSubmit={value=>{void fullCard(value);}}/>;
 return <div ref={panel} className="v7-capture-flow">{details?<CaptureStep.Provider value={{onBack:back,dirty}}>
  {details.type==='task'?<TaskSheetV7 initialDraft={details.draft} frame={CaptureDetailFrame} onDismiss={back} onSaved={close}/>:
   details.type==='block'?<BlockSheet v7 block={null} draft={details.draft} date={start.date} zone={zone} frame={CaptureDetailFrame}
    onClose={close} onRefresh={refreshBlocks} onPlaceInCalendar={placeInCalendar}/>:
   details.type==='first-card'&&firstCardEnabled?<CaptureDetailFrame open onClose={close} title="Capture card"><FirstCardPanel initial={{front:cardDraft.front,back:cardDraft.back,slug:cardDraft.projectSlug||undefined}}
    onCancel={back} onSaved={close} stayOnSave/></CaptureDetailFrame>:
   (details.type==='card'||details.type==='first-card')?fullCardForm:
   <CaptureDetailFrame open onClose={close} title="Park a thought" footer={<Button variant="primary" loading={busy} disabled={!thought.trim()} onClick={()=>{void saveThought();}}>Park thought</Button>}>
    <label className="v7-field-group">Thought<textarea className="v7-field" rows={3} maxLength={500} value={thought} onChange={event=>setThought(event.target.value)}/></label>
    {error&&<p role="alert" className="v7-alert">{error}</p>}
   </CaptureDetailFrame>}
 </CaptureStep.Provider>:<OverlayFrame title={focused?captureMenuTitle[kind]:'Capture'} dirty={dirty}
  footer={<><Button variant="ghost" className="v7-action-tertiary" onClick={more} disabled={busy||waitingToExpand} title={waitingToExpand?'Waiting for your time zone':undefined}>Add details</Button>
   {reason&&(hasInput||kind==='card')&&<p id="v7-capture-reason" className="v7-disabled-reason v7-footer-reason">{reason}</p>}
   <Button variant="primary" disabled={!!reason||busy} aria-describedby={reason&&(hasInput||kind==='card')?'v7-capture-reason':undefined} onClick={()=>{void save();}}>
    {panelMotion!==undefined?<span key={kind} data-v7-panel-motion="" data-motion-opacity="">{addLabel[kind]}</span>:addLabel[kind]}
   </Button></>}>
  <div className="v7-capture-step">
  {moneyFirst&&moneyGroup}
  {chooseType&&<div className="v7-capture-types" role="group" aria-label="Choose a type">{captureKinds.map(item=>{const Icon=icons[item];
   return <button key={item} type="button" aria-pressed={chosen===item} onClick={()=>setChosen(item)}><Icon aria-hidden="true"/>{kindLabel[item]}</button>;})}</div>}
  {kind==='card'?<div className="v7-form-stack" data-v7-panel-motion={panelMotion} data-motion-opacity={panelMotion}>
   <label className="v7-field-group">Front<textarea ref={field} data-v7-autofocus="true" className="v7-capture-field" rows={2} maxLength={500} value={faces.front}
    onSelect={rememberCaret} onChange={event=>setCard({...faces,front:event.target.value})}/></label>
   <label className="v7-field-group">Back<textarea className="v7-capture-field" rows={2} maxLength={500} value={faces.back}
    onChange={event=>setCard({...faces,back:event.target.value})}/></label>
  </div>:<>
   <textarea ref={field} data-v7-autofocus="true" className="v7-capture-field" rows={3} maxLength={500} aria-label="What do you want to add?" placeholder="What do you want to add?"
    value={text} onSelect={rememberCaret} onChange={event=>{setText(event.target.value);}}
    onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();void save();}}}/>
   <FirstUseHint name="capture">{!text&&<p className="v7-capture-hint">Try “Rudin ch 4 tomorrow 4pm 90m”</p>}</FirstUseHint>
  </>}
  {!moneyFirst&&moneyGroup}
  {voice.available&&<Button small variant="ghost" onClick={()=>{void voice.listen().then(spoken=>{
   if(!spoken)return;
   if(kind==='card')setCard(previous=>({...(previous??faces),front:[(previous??faces).front.trim(),spoken].filter(Boolean).join(' ')}));
   else setText(previous=>[previous.trim(),spoken].filter(Boolean).join(' '));
  }).catch(()=>setError('Voice input is not available right now.'));}}><Mic aria-hidden="true"/>Speak</Button>}
  <p className="v7-sr-only" aria-live="polite">Adds {kind==='block'?'a time block':'a '+kind}</p>
  {tokens.length>0&&<ul className="v7-capture-tokens" aria-label="Recognised">{tokens.map(token=><li key={token.id}>
   <button type="button" aria-label={'Remove '+token.label} onClick={()=>setIgnored(new Set([...ignored,token.id]))}><span>{token.label}</span><X aria-hidden="true"/></button></li>)}</ul>}
  {!chooseType&&!focused&&<div className="v7-capture-kinds" data-selected-kind={kind}><Segmented label="Type" options={captureKinds.map(item=>kindLabel[item])} value={kindLabel[kind]}
   onChange={label=>{const next=captureKinds.find(item=>kindLabel[item]===label);if(next)setChosen(next);}}/></div>}
  {kind!=='card'&&parse.suggestion&&<div className="v7-capture-suggestion">
   <button type="button" className="v7-filter-chip v7-target44" data-v7-state="chip" onClick={()=>{
    setChosen(parse.suggestion);requestAnimationFrame(()=>field.current?.focus({preventScroll:true}));
   }}>{parse.suggestion==='block'?'Make it a time block':'Make it a card'}</button>
  </div>}
  {repair&&kind==='block'&&<div className="v7-form-stack" data-v7-panel-motion={panelMotion} data-motion-opacity={panelMotion}>
   <Segmented label="Block kind" options={['Study','Busy']} value={blockKind==='study'?'Study':'Busy'} onChange={value=>setBlockKind(value==='Busy'?'busy':'study')}/>

  </div>}
  {!!error&&<p role="alert" className="v7-alert">{error}</p>}
  </div>
 </OverlayFrame>}</div>;
}
