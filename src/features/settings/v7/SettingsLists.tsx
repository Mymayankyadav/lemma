import {useSurfaceBeta} from '../../../app/surfaceBeta';
import {retryNamed} from '../../../app/lazyModule';
import {isFlagOn} from '../../../flags';
import {cardMode,cardModes,type CardMode} from '../../../data/exam/contract';
import {InfoTip} from '../../../ui/v7/InfoTip';
import {RulerTime} from '../../../ui/v7/RulerTime';
import {RulerSlider} from '../../../ui/v7/RulerSlider';
import {WeekdayCapacity} from '../../adaptive/WeekdayCapacity';
import {Suspense,useLayoutEffect,useRef,useState,type MouseEvent,type ReactNode} from 'react';
import {Check,ChevronLeft,ChevronRight} from 'lucide-react';
import {useUpdateSettings} from '../../../data/hooks';
import {usePlanRelease} from '../../../data/usePlanRelease';
import {requestedAlgorithm, type SchedulingAlgorithm} from '../../../../supabase/functions/_shared/agenda/contract';
import type {SettingsPatch} from '../../../data/api';
import type {FocusDefaultsPrefs,NotifyPrefs,PlanningPrefs,ReviewBudgetPrefs,Settings} from '../../../data/types';
import {notifyUndo} from '../../../data/notify';
import {useToast} from '../../../ui/Toast';
import {Button,Field,Sheet,Slider,Stepper,Switch} from '../../../ui/v7/components';
import {StaticTag} from '../../../ui/v7/KitPrimitives';
import {RadioGroup} from '../../../ui/v7/RadioGroup';
import {requestLayerClose} from '../../../ui/v7/layers';
import {formatDuration,zoneLongName} from '../../../lib/format';
import {validateFocusValues,validateReviewBudgetValues} from '../v6/Focus';
import {validatePlanningValues} from '../v6/Planning';
import {isNative} from '../../../platform/native';
import {requestNotificationPermission} from '../../../platform/permissions';
import {requestTestNotice,serverDelivers} from '../../../platform/push';
import {reminderKindRows} from './reminderKinds';
import {PlanningPreferences, ReminderPreferences, StudyPreferences} from '../v8/SettingsPreferences';
// N123: phone-only rows load only inside the Android app.
const PhoneReminders=retryNamed(()=>import('./PhoneSettings'),module=>module.PhoneReminders);
const PhonePlanning=retryNamed(()=>import('./PhoneSettings'),module=>module.PhonePlanning);

/**
 * Release plan R1 · F03: Settings as grouped lists. A row shows its label and current value with a chevron, or an inline
 * switch; a value opens a small sheet (a Pick sheet that closes on choice, or a Form sheet with Cancel and Save); every
 * change saves at once with a "Saved · Undo" toast. Numerics live behind an Advanced row. No per-section Save buttons.
 */
/** N220 (Owner report): a group's explanation sits behind an (i) beside its title (`info`); only a short fact that changes
 *  how the rows read stays as a visible note (`note`, such as the time zone). */
export function Group({title,children,note,info}:{title:string;children:ReactNode;note?:string;info?:ReactNode}){
 return <section className="v7-set-group" aria-label={title}>
  <div className="v7-eyebrow-row"><h2 className="v7-eyebrow">{title}</h2>{info&&<InfoTip label={title}>{info}</InfoTip>}</div>
  <ul className="v7-settings-card v7-set-list">{children}</ul>{note&&<p className="v7-set-note">{note}</p>}</section>;
}
export function ValueRow({label,value,onOpen,hint}:{label:string;value:string;onOpen:()=>void;hint?:string}){
 return <li><button type="button" className="v7-set-row" onClick={onOpen} aria-haspopup="dialog">
  <span className="v7-set-text"><span className="v7-set-label">{label}</span>{hint&&<small>{hint}</small>}</span>
  <span className="v7-set-value">{value}</span><ChevronRight aria-hidden="true"/></button></li>;
}
/** A row that only states something (no action): a version, or a reminder kind this phone cannot deliver. */
export function InfoRow({label,value,hint}:{label:string;value?:string;hint?:string}){
 return <li><div className="v7-set-row v7-set-info">
  <span className="v7-set-text"><span className="v7-set-label">{label}</span>{hint&&<small>{hint}</small>}</span>
  {value!==undefined&&<span className="v7-set-value">{value}</span>}</div></li>;
}
/** A row that opens a page outside Lemma (the release page), not a sheet. */
export function LinkRow({label,hint,onOpen}:{label:string;hint?:string;onOpen:()=>void}){
 return <li><button type="button" className="v7-set-row" onClick={onOpen}>
  <span className="v7-set-text"><span className="v7-set-label">{label}</span>{hint&&<small>{hint}</small>}</span><ChevronRight aria-hidden="true"/></button></li>;
}
export function SwitchRow({label,checked,onChange,disabled}:{label:string;checked:boolean;onChange:(value:boolean)=>void;disabled?:boolean}){
 return <li className="v7-set-switch"><Switch label={label} checked={checked} onChange={onChange} disabled={disabled}/></li>;
}

/** Save a patch now; the toast offers Undo with the previous values. */
export function useSaveSettings(){
 const update=useUpdateSettings(),notify=useToast();
 return {busy:update.isPending,save:async(patch:SettingsPatch,undo?:SettingsPatch,message='Saved')=>{
  try{
   await update.mutateAsync(patch);
   notify(message,{tone:'success',...(undo?{action:{label:'Undo',onClick:()=>update.mutateAsync(undo).catch(()=>{notify('We couldn’t undo that change. Try again.',{tone:'danger'});})}}:{})});
   return true;
  }catch{notify('We couldn’t save that change. Try again.',{tone:'danger'});return false;}
 }};
}

/** Arrow keys select a draft. Activating an option saves it and closes the sheet. */
export function PickSheet<T extends string|number>({title,eyebrow,options,value,onPick,onClose}:{title:string;eyebrow?:string;options:{value:T;label:string;hint?:string}[];value:T;onPick:(value:T)=>void;onClose:()=>void}){
 const [draft,setDraft]=useState(value);
 return <Sheet open onClose={onClose} title={title} eyebrow={eyebrow} page={eyebrow}>
  <RadioGroup label={title} className="v7-pick-list" value={draft} onChange={setDraft}
   onActivate={next=>{onClose();if(next!==value)onPick(next);}}
   options={options.map(option=>({value:option.value,className:'v7-pick-row','data-v7-autofocus':option.value===draft?'true':undefined,
    children:<><span className="v7-set-text"><span className="v7-set-label">{option.label}</span>{option.hint&&<small>{option.hint}</small>}</span>
     {option.value===draft&&<Check aria-hidden="true"/>}</>,
   }))}/>
 </Sheet>;
}

type SaveResult=boolean|void|Promise<boolean|void>;
type NumberEditor={title:string;value:number;min:number;max:number;unit:string|((n:number)=>string);step?:number;onSave:(value:number)=>SaveResult};
const CLOCK=/^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function requestSettingsClose(event: MouseEvent<HTMLButtonElement>) {
 const dialog=event.currentTarget.closest('dialog');
 if(dialog)requestLayerClose(dialog,'close');
}

export function SettingsSaveButtons({changed,busy,onSave,cancel=requestSettingsClose}:{
 changed:boolean;busy:boolean;onSave:()=>void;cancel?:(event:MouseEvent<HTMLButtonElement>)=>void
}){
 return <><Button variant="ghost" disabled={busy} onClick={cancel}>Cancel</Button>
  <Button variant="primary" loading={busy} disabled={!changed} onClick={onSave}>Save</Button></>;
}

function useStagedSettingsSave<T>(draft:T,onSave:(value:T)=>SaveResult,onClose:()=>void){
 const [saving,setSaving]=useState(false);
 const pending=useRef(false);
 const notify=useToast();
 return {saving,saveDraft:async()=>{
  if(pending.current)return;
  pending.current=true;
  setSaving(true);
  try{if(await onSave(draft)!==false)onClose();}
  catch{notify('We couldn’t save that change. Try again.',{tone:'danger'});}
  finally{pending.current=false;setSaving(false);}
 }};
}

/** Forms hold their draft until a successful save. Every dismissal follows the layer's dirty guard. */
export function TimeSheet({title,eyebrow,value,onSave,onClose,hint}:{title:string;eyebrow?:string;value:string;onSave:(value:string)=>SaveResult;onClose:()=>void;hint?:string}){
 const [draft,setDraft]=useState(value),dirty=draft!==value;
 const {saving,saveDraft}=useStagedSettingsSave(draft,onSave,onClose);
 return <Sheet open onClose={()=>{if(!saving)onClose();}} title={title} eyebrow={eyebrow} page={eyebrow} dirty={dirty&&!saving}
  footer={<SettingsSaveButtons changed={dirty&&CLOCK.test(draft)} busy={saving} onSave={()=>void saveDraft()}/>}>
  <RulerTime label={title} value={draft} onChange={setDraft}/>
  {hint&&<p className="v7-meta">{hint}</p>}
 </Sheet>;
}

function NumberFields({title,min,max,unit,step=1,draft,onChange}:NumberEditor&{draft:number;onChange:(value:number)=>void}){
 return <div className="v7-form-stack"><RulerSlider label={title} value={draft} min={min} max={max} step={step}
  onChange={onChange} format={value=>typeof unit==='string'?value+' '+unit:unit(value)} tickFormat={String}/></div>;
}

export function NumberSheet(props:NumberEditor&{eyebrow?:string;onClose:()=>void}){
 const [draft,setDraft]=useState(props.value),dirty=draft!==props.value;
 const {saving,saveDraft}=useStagedSettingsSave(draft,props.onSave,props.onClose);
 return <Sheet open onClose={()=>{if(!saving)props.onClose();}} title={props.title} eyebrow={props.eyebrow} page={props.eyebrow} dirty={dirty&&!saving}
  footer={<SettingsSaveButtons changed={dirty} busy={saving} onSave={()=>void saveDraft()}/>}>
  <NumberFields {...props} draft={draft} onChange={setDraft}/>
 </Sheet>;
}

type Open=null|{kind:'pick';title:string;options:{value:string|number;label:string;hint?:string}[];value:string|number;onPick:(value:never)=>void}
 |{kind:'time';title:string;value:string;onSave:(value:string)=>SaveResult;hint?:string}
 |({kind:'number'}&NumberEditor)
 |{kind:'recall'};
function useEditor(eyebrow:string){
 const [open,setOpen]=useState<Open>(null),close=()=>setOpen(null);
 const sheet=open?.kind==='pick'?<PickSheet title={open.title} eyebrow={eyebrow} options={open.options} value={open.value} onPick={open.onPick as (value:string|number)=>void} onClose={close}/>
  :open?.kind==='time'?<TimeSheet title={open.title} eyebrow={eyebrow} value={open.value} hint={open.hint} onSave={open.onSave} onClose={close}/>
  :open?.kind==='number'?<NumberSheet title={open.title} eyebrow={eyebrow} value={open.value} min={open.min} max={open.max} unit={open.unit} onSave={open.onSave} onClose={close}/>
  :null;
 return {open,setOpen,close,sheet};
}

const recallWords=(n:number)=>n>=95?'Very high · many reviews':n>=90?'High':n>=85?'Balanced':'Light · fewer reviews';
/** Study and review: Memory and Focus as grouped lists; numerics behind Advanced. */
export function StudyLists(props: {settings: Settings; onAdvanced: () => void}) {
 return isFlagOn('v8Look') ? <StudyPreferences settings={props.settings}/> : <LegacyStudyLists {...props}/>;
}
function LegacyStudyLists({settings,onAdvanced}:{settings:Settings;onAdvanced:()=>void}){
 const {save,busy}=useSaveSettings(),editor=useEditor('Study and review');
 const [recall,setRecall]=useState<number|null>(null);
 const retention=Math.round(settings.desiredRetention*100);
 const focus:FocusDefaultsPrefs={mode:'pomodoro',focus_minutes:25,break_minutes:5,long_break_minutes:15,cycles:4,flowtime_break_ratio:0.2,long_session_guard_minutes:120,...settings.focusDefaults};
 const budget:ReviewBudgetPrefs={cards:20,minutes:20,reserve_in_plans:true,...settings.reviewBudget};
 const focusWith=(patch:Partial<FocusDefaultsPrefs>,message?:string)=>{
  const next={...focus,...patch};
  const valid=validateFocusValues({mode:next.mode,focusMinutes:String(next.focus_minutes),breakMinutes:String(next.break_minutes),longBreakMinutes:String(next.long_break_minutes),cycles:String(next.cycles),flowtimeBreakRatio:String(next.flowtime_break_ratio),longSessionGuardMinutes:String(next.long_session_guard_minutes)});
  return save({focusDefaults:valid},{focusDefaults:focus},message);
 };
 const budgetWith=(patch:Partial<ReviewBudgetPrefs>)=>{
  const next={...budget,...patch};
  const valid=validateReviewBudgetValues({cards:String(next.cards),minutes:String(next.minutes),reserveInPlans:String(next.reserve_in_plans)});
  return save({reviewBudget:valid},{reviewBudget:budget});
 };
 const modeWord={pomodoro:'Pomodoro',flowtime:'Flowtime',open:'Open'} as const;
 const attention={drift_prompt:false,urge_prompt:false,...settings.attention};
 const recallDraft=recall??retention, recallDirty=recallDraft!==retention;
 const recallSave=useStagedSettingsSave(recallDraft,value=>save({desiredRetention:value/100},{desiredRetention:settings.desiredRetention}),editor.close);

 return <div className="v7-settings-body">
  <Group title="Memory">
   <ValueRow label="Target recall" value={retention+'%'} onOpen={()=>{setRecall(retention);editor.setOpen({kind:'recall'});}}/>
   <ValueRow label="New cards a day" value={String(settings.newPerDay)} onOpen={()=>editor.setOpen({kind:'number',title:'New cards a day',value:settings.newPerDay,min:0,max:60,unit:n=>n+(n===1?' card':' cards'),onSave:value=>save({newPerDay:value},{newPerDay:settings.newPerDay})})}/>
  </Group>
  <Group title="Focus">
   <ValueRow label="Default mode" value={modeWord[focus.mode]} onOpen={()=>editor.setOpen({kind:'pick',title:'Default mode',value:focus.mode,options:[
    {value:'pomodoro',label:'Pomodoro',hint:'Fixed focus and break lengths'},{value:'flowtime',label:'Flowtime',hint:'Focus as long as it flows; breaks scale with it'},{value:'open',label:'Open',hint:'A stopwatch, no breaks'}],
    onPick:((value:FocusDefaultsPrefs['mode'])=>focusWith({mode:value},'Default mode set to '+modeWord[value])) as (value:never)=>void})}/>
   <ValueRow label="Focus" value={formatDuration(focus.focus_minutes)} onOpen={()=>editor.setOpen({kind:'number',title:'Focus length',value:focus.focus_minutes,min:1,max:480,unit:'min',onSave:value=>focusWith({focus_minutes:value})})}/>
   <ValueRow label="Break" value={formatDuration(focus.break_minutes)} onOpen={()=>editor.setOpen({kind:'number',title:'Break length',value:focus.break_minutes,min:1,max:180,unit:'min',onSave:value=>focusWith({break_minutes:value})})}/>
   <ValueRow label="Long break" value={formatDuration(focus.long_break_minutes)+' after '+focus.cycles} onOpen={()=>editor.setOpen({kind:'number',title:'Long break length',value:focus.long_break_minutes,min:1,max:240,unit:'min',onSave:value=>focusWith({long_break_minutes:value})})}/>
   <SwitchRow label="Ask about drifting during focus" checked={attention.drift_prompt} disabled={busy} onChange={value=>{void save({attention:{...attention,drift_prompt:value}},{attention});}}/>
   <SwitchRow label="Ask about urges to switch" checked={attention.urge_prompt} disabled={busy} onChange={value=>{void save({attention:{...attention,urge_prompt:value}},{attention});}}/>
  </Group>
  <Group title="Review time">
   <ValueRow label="Cards a day" value={String(budget.cards)} onOpen={()=>editor.setOpen({kind:'number',title:'Review cards a day',value:budget.cards,min:0,max:2000,unit:n=>n+(n===1?' card':' cards'),onSave:value=>budgetWith({cards:value})})}/>
   <ValueRow label="Minutes a day" value={formatDuration(budget.minutes)} onOpen={()=>editor.setOpen({kind:'number',title:'Review minutes a day',value:budget.minutes,min:0,max:720,unit:'min',onSave:value=>budgetWith({minutes:value})})}/>
   <SwitchRow label="Keep review time in day plans" checked={budget.reserve_in_plans} disabled={busy} onChange={value=>budgetWith({reserve_in_plans:value})}/>
  </Group>
  <Group title="More">
   <ValueRow label="Advanced" value="" onOpen={onAdvanced}/>
  </Group>
  {editor.open?.kind==='recall'?<Sheet open onClose={()=>{if(!recallSave.saving)editor.close();}} page="Study and review" eyebrow="Study and review" title="Target recall" dirty={recallDirty&&!recallSave.saving}
   footer={<SettingsSaveButtons changed={recallDirty} busy={recallSave.saving} onSave={()=>void recallSave.saveDraft()}/>}>
   <div className="v7-form-stack"><Slider label="Target recall" value={recallDraft} min={80} max={97} onChange={setRecall}/>
    <p className="v7-set-note">{(recall??retention)+'% · '+recallWords(recall??retention)}</p></div>
  </Sheet>:editor.sheet}
 </div>;
}

const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
/** Planning: the day window and calendar as rows; gaps and continuous limits behind Advanced. */
export function PlanningLists(props: {settings: Settings; capacityRequested?: boolean; onCapacityOpen?: () => void}) {
 return isFlagOn('v8Look') ? <PlanningPreferences {...props}/> : <LegacyPlanningLists {...props}/>;
}
function LegacyPlanningLists({settings,capacityRequested,onCapacityOpen}:{settings:Settings;capacityRequested?:boolean;onCapacityOpen?:()=>void}){
 const {save,busy}=useSaveSettings(),editor=useEditor('Planning'),notify=useToast();
 const agendaReleased=usePlanRelease('atlasAgendaV1');
 const algorithm=requestedAlgorithm(settings.schedulingAlgorithm,agendaReleased);
 const [advanced,setAdvanced]=useState(false);
 const planning:PlanningPrefs={window_start:'08:00',window_end:'22:00',gap_minutes:10,max_consecutive_minutes:120,daily_minimum_minutes:20,daily_intention:true,...settings.planning};
 const withPlanning=(patch:Partial<PlanningPrefs>,message?:string)=>{
  const next={...planning,...patch};
  try{
   const valid=validatePlanningValues({windowStart:next.window_start,windowEnd:next.window_end,gapMinutes:String(next.gap_minutes),maxConsecutiveMinutes:String(next.max_consecutive_minutes),dailyMinimumMinutes:String(next.daily_minimum_minutes),dailyIntention:String(next.daily_intention)});
   return save({planning:{...next,...valid}},{planning},message);
  }catch{notify('The day has to end after it starts. Nothing was changed.',{tone:'danger'});return false;}
 };
 const minimums=[0,10,15,20,30,45,60,90,120,180];
 return <div className="v7-settings-body">
  <WeekdayCapacity requested={capacityRequested} onOpen={onCapacityOpen}/>
  {agendaReleased&&<Group title="Scheduling">
   <ValueRow label="Scheduling algorithm" value={algorithm==='new'?'New':'Legacy'} onOpen={()=>editor.setOpen({
    kind:'pick',title:'Scheduling algorithm',value:algorithm,
    options:[{value:'new',label:'New',hint:'Uses available time, commitments and study history'},{value:'legacy',label:'Legacy',hint:'Uses the native v3 scheduler'}],
    onPick:(value:SchedulingAlgorithm)=>{void save({schedulingAlgorithm:value},{schedulingAlgorithm:settings.schedulingAlgorithm??null},'Scheduling algorithm set to '+(value==='new'?'New':'Legacy'));},
   })}/>
  </Group>}
  {isFlagOn('examMode')&&<Group title="Exam prep">
   <ValueRow label="Card creation during exam prep" value={cardModes.find(option=>option.value===cardMode(planning.exam_card_mode))!.label}
    onOpen={()=>editor.setOpen({kind:'pick',title:'Card creation during exam prep',value:cardMode(planning.exam_card_mode),
     options:cardModes,onPick:(value:CardMode)=>{if(!busy)withPlanning({exam_card_mode:value});}})}/>
  </Group>}
  <Group title="Your day">
   <ValueRow label="Daily minimum" value={planning.daily_minimum_minutes?formatDuration(planning.daily_minimum_minutes):'None'} onOpen={()=>editor.setOpen({kind:'pick',title:'Daily minimum',value:planning.daily_minimum_minutes,
    options:[...new Set([...minimums,planning.daily_minimum_minutes])].sort((a,b)=>a-b).map(n=>({value:n,label:n?formatDuration(n):'None'})),onPick:((value:number)=>withPlanning({daily_minimum_minutes:value},value?'Daily minimum set to '+formatDuration(value):'Daily minimum cleared')) as (value:never)=>void})}/>
   <ValueRow label="Day starts" value={planning.window_start} onOpen={()=>editor.setOpen({kind:'time',title:'Day starts',value:planning.window_start,onSave:value=>withPlanning({window_start:value})})}/>
   <ValueRow label="Day ends" value={planning.window_end} onOpen={()=>editor.setOpen({kind:'time',title:'Day ends',value:planning.window_end,onSave:value=>withPlanning({window_end:value})})}/>
   <SwitchRow label="Ask for an intention each morning" checked={planning.daily_intention} disabled={busy} onChange={value=>withPlanning({daily_intention:value})}/>
  </Group>
  <Group title="Calendar">
   <ValueRow label="Week starts on" value={weekdays[settings.weekStart??1]} onOpen={()=>editor.setOpen({kind:'pick',title:'Week starts on',value:settings.weekStart??1,options:weekdays.map((label,value)=>({value,label})),onPick:((value:number)=>{void save({weekStart:value},{weekStart:settings.weekStart??1},'Week starts on '+weekdays[value]);}) as (value:never)=>void})}/>
   <ValueRow label="Time display" value={(settings.clock24h??true)?'24-hour':'12-hour'} onOpen={()=>editor.setOpen({kind:'pick',title:'Time display',value:(settings.clock24h??true)?'24':'12',options:[{value:'24',label:'24-hour',hint:'17:30'},{value:'12',label:'12-hour',hint:'5:30 pm'}],onPick:((value:string)=>{void save({clock24h:value==='24'},{clock24h:settings.clock24h??true},'Time display set to '+value+'-hour');}) as (value:never)=>void})}/>
  </Group>
  {isNative()&&<Suspense fallback={null}><PhonePlanning/></Suspense>}
  <Group title="More">
   <ValueRow label="Advanced" value="" onOpen={()=>setAdvanced(true)}/>
  </Group>
  <PlanningAdvanced open={advanced} onClose={()=>setAdvanced(false)} editors={[
   {title:'Gap between blocks',value:planning.gap_minutes,min:0,max:120,unit:'min',onSave:value=>withPlanning({gap_minutes:value})},
   {title:'Longest stretch of study',rowLabel:'Longest stretch',value:planning.max_consecutive_minutes,min:15,max:600,unit:'min',onSave:value=>withPlanning({max_consecutive_minutes:value})},
  ]}/>
  {editor.sheet}
 </div>;
}

function PlanningAdvanced({open,onClose,editors}:{open:boolean;onClose:()=>void;editors:readonly (NumberEditor&{rowLabel?:string})[]}){
 const [step,setStep]=useState<string|null>(null),[draft,setDraft]=useState(0);
 const editor=editors.find(item=>item.title===step), dirty=!!editor&&draft!==editor.value;
 const rows=useRef(new Map<string,HTMLButtonElement>()), returnTo=useRef<string|null>(null);
 const fields=useRef<HTMLDivElement|null>(null);
 const goBack=()=>{returnTo.current=step;setStep(null);};
 const {saving,saveDraft}=useStagedSettingsSave(draft,value=>editor?.onSave(value),goBack);
 const close=()=>{if(!saving){if(editor)goBack();else onClose();}};
 useLayoutEffect(()=>{
  if(step!==null){
   fields.current?.querySelector<HTMLElement>('input,[role="slider"]')?.focus({preventScroll:true});
  }else if(returnTo.current!==null){
   const row=rows.current.get(returnTo.current);
   returnTo.current=null;
   row?.focus({preventScroll:true});
  }
 },[step]);
 return <Sheet open={open} title={editor?.title??'Advanced'} eyebrow="Planning" focusTitle page="Planning" onClose={close} dirty={dirty&&!saving}
  footer={editor&&<SettingsSaveButtons changed={dirty} busy={saving} onSave={()=>void saveDraft()}/>}>
  <div className="v7-settings-step">
   <ul className="v7-settings-card v7-set-list" hidden={!!editor}>
    {editors.map(item=><li key={item.title}><button type="button" className="v7-set-row"
     ref={node=>{if(node)rows.current.set(item.title,node);else rows.current.delete(item.title);}}
     onClick={()=>{setDraft(item.value);setStep(item.title);}}>
     <span className="v7-set-label">{item.rowLabel??item.title}</span>
     <span className="v7-set-value">{item.value?formatDuration(item.value):'None'}</span><ChevronRight aria-hidden="true"/>
    </button></li>)}
   </ul>
   {editor&&<div ref={fields} className="v7-form-stack">
    <Button small variant="ghost" disabled={saving} onClick={requestSettingsClose}><ChevronLeft aria-hidden="true"/>Back to Advanced</Button>
    <NumberFields {...editor} draft={draft} onChange={setDraft}/>
   </div>}
  </div>
 </Sheet>;
}

const scheduleWord={off:'Off',live:'As things happen',daily:'Daily summary',weekly:'Weekly digest'} as const;
/** Reminders: one switch, the schedule, what to remind about, quiet hours and the digest; every change saves at once. */
export function ReminderLists({settings}: {settings: Settings}) {
 return isFlagOn('v8Look') ? <ReminderPreferences settings={settings}/> : <LegacyReminderLists settings={settings}/>;
}
function LegacyReminderLists({settings}:{settings:Settings}){
 const uiBeta=useSurfaceBeta();
 const {save,busy}=useSaveSettings(),editor=useEditor('Reminders');
 const value:NotifyPrefs=settings.notify??{};
 const put=(patch:NotifyPrefs)=>save({notify:patch},{notify:notifyUndo(value,patch)});
 const app=isNative(),server=app&&serverDelivers(),rows=reminderKindRows(app,server),notify=useToast();
 const sendTest=()=>{void requestTestNotice().then(()=>notify('Test reminder sent. It should arrive in a few seconds.'),error=>notify(error instanceof Error&&error.message?error.message:'Could not send a test reminder.',{tone:'danger'}));};
 const mode=value.mode??'off',quiet={start:'22:00',end:'07:00',...value.quiet},digest={weekday:0 as NotifyPrefs extends {digest?:{weekday:infer W}}?W:number,time:'09:00',...value.digest};
 return <div className="v7-settings-body">
  <Group title="Reminders" note={'Times are in '+(settings.timeZone?zoneLongName(settings.timeZone):'your device’s time zone')+'.'}>
   <SwitchRow label="Reminders" checked={value.enabled===true} disabled={busy} onChange={enabled=>{put({enabled});if(enabled)void requestNotificationPermission();}}/>
   <ValueRow label="Schedule" value={scheduleWord[mode]} onOpen={()=>editor.setOpen({kind:'pick',title:'Schedule',value:mode,options:(Object.keys(scheduleWord) as (keyof typeof scheduleWord)[]).map(key=>({value:key,label:scheduleWord[key]})),onPick:((next:NotifyPrefs['mode'])=>put({mode:next})) as (value:never)=>void})}/>
   <ValueRow label="Preferred study time" value={value.studyTime??'09:00'} onOpen={()=>editor.setOpen({kind:'time',title:'Preferred study time',value:value.studyTime??'09:00',onSave:studyTime=>put({studyTime})})}/>
   <ValueRow label="At most" value={(value.maxPerDay??5)+' a day'} onOpen={()=>editor.setOpen({kind:'number',title:'Reminders a day, at most',value:value.maxPerDay??5,min:1,max:50,unit:n=>n+(n===1?' reminder':' reminders'),onSave:maxPerDay=>put({maxPerDay})})}/>
  </Group>
  <Group title="Remind me about">
   {rows.switches.map(({key,label})=><SwitchRow key={key} label={label} checked={value.kinds?.[key]??false} disabled={busy} onChange={on=>put({kinds:{[key]:on}})}/>)}
   {rows.proposalsSwitch&&<SwitchRow label="New card proposals" checked={value.approveCards===true} disabled={busy} onChange={approveCards=>put({approveCards})}/>}
   <ValueRow label="When cards due reach" value={(value.dueThreshold??10)+' cards'} onOpen={()=>editor.setOpen({kind:'pick',title:'When cards due reach',value:value.dueThreshold??10,options:[1,10,25,50].map(n=>({value:n,label:n+(n===1?' card':' cards')})),onPick:((dueThreshold:1|10|25|50)=>put({dueThreshold})) as (value:never)=>void})}/>
  </Group>
  {isFlagOn('examMode')&&(!app||server)&&<Group title="Exam reminders">
   <SwitchRow label="Morning of the exam" checked={value.kinds?.examMorning===true} disabled={busy} onChange={examMorning=>put({kinds:{examMorning}})}/>
   <SwitchRow label="Ask how the exam went" checked={value.kinds?.examFollowup===true} disabled={busy} onChange={examFollowup=>put({kinds:{examFollowup}})}/>
  </Group>}
  {server&&<Group title="Test"><LinkRow label="Send a test reminder" onOpen={sendTest}/></Group>}
  {app&&<Suspense fallback={null}><PhoneReminders/></Suspense>}
  {app&&!server&&<Group title="In your Inbox on this phone" info="Lemma for Android has no push service, so these wait in your Inbox instead of arriving as notifications.">
   <li className="v7-set-chips">{rows.inbox.map(label=>uiBeta
    ?<StaticTag key={label}>{label}</StaticTag>:<span key={label} className="v7-meta-chip">{label}</span>)}</li>
  </Group>}
  <Group title="Quiet hours">
   <ValueRow label="Starts" value={quiet.start} onOpen={()=>editor.setOpen({kind:'time',title:'Quiet hours start',value:quiet.start,onSave:start=>put({quiet:{start,end:quiet.end}})})}/>
   <ValueRow label="Ends" value={quiet.end} onOpen={()=>editor.setOpen({kind:'time',title:'Quiet hours end',value:quiet.end,onSave:end=>put({quiet:{start:quiet.start,end}})})}/>
  </Group>
  <Group title="Weekly digest">
   <ValueRow label="Day" value={weekdays[digest.weekday as number]} onOpen={()=>editor.setOpen({kind:'pick',title:'Digest day',value:digest.weekday as number,options:weekdays.map((label,n)=>({value:n,label})),onPick:((weekday:0|1|2|3|4|5|6)=>put({digest:{weekday,time:digest.time}})) as (value:never)=>void})}/>
   <ValueRow label="Time" value={digest.time} onOpen={()=>editor.setOpen({kind:'time',title:'Digest time',value:digest.time,onSave:time=>put({digest:{weekday:digest.weekday as 0|1|2|3|4|5|6,time}})})}/>
  </Group>
  {editor.sheet}
 </div>;
}
