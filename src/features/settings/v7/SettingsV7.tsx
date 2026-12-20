import {setHideLifeOnToday,useHideLifeOnToday} from '../../life/todayPreference';
import {setOsNavigation,useOsNavigation} from '../../../app/v7/osNavPreference';
import {retryNamed} from '../../../app/lazyModule';
import {setTutorAutomatic,setTutorRecognition,useTutorInputPreferences} from '../../tutor/input/inputPreferences';
import {WritingAidSettings} from '../../tutor/writingAid/WritingAidSettings';
import {PlanningGoals} from '../../insights/v7/GoalEditor';
import {useStudyUi} from '../../../data/StudyUiRelease';
import {Diagnostics} from '../../adaptive/panels/Diagnostics';
import {Suspense,useEffect,useRef,useState,type ReactNode,type CSSProperties} from 'react';
import {MEANING_ICON} from '../../../ui/v7/meanings';
import {setHapticsEnabled} from '../../../ui/v7/haptics';
import {applyReduceEffects,REDUCE_EFFECTS_ATTR} from '../../../ui/v7/effects';
import {Link,useLocation,useNavigate,useNavigationType,useSearchParams} from 'react-router';
import {Bell,CalendarClock,Check,ChevronRight,Copy,Database,Eye,EyeOff,Globe,LogOut,MessageCircle,Palette,RefreshCw,Search,Shapes} from 'lucide-react';
import {useRotateConnectorSecret,useSettings,useSignOut,useSubjects,useUpdateSettings,useUpdateSubject} from '../../../data/hooks';
import type {Settings,Subject as DataSubject,UiPreferences} from '../../../data/types';
import {getMode} from '../../../data/mode';
import {usePlanRelease} from '../../../data/usePlanRelease';
import {applyAppearance,readAppearance,resolveColourTheme,useSystemNight} from '../../../styles/appearance';
import {colourThemes,type ColourFamily,type ColourThemeId} from '../../../styles/colourThemes';
import {setSurfaceBeta,useBaseSurfaceMotion,useSurfaceBeta} from '../../../app/surfaceBeta';
import {DetailHeader,HubHeader,openSearch} from '../../../app/v7/PageHeaders';
import {useDetailBack} from '../../../app/v7/useDetailBack';
import {chooseForSession,chosenColours,effectiveColours} from '../../../app/v7/subjectColours';
import {Button,Field,Sheet,Skeleton,Switch as LegacySwitch} from '../../../ui/v7/components';
import {AppBar} from '../../../ui/v8/AppBar';
import {Switch as V8Switch} from '../../../ui/v8/Controls';
import {RadioGroup} from '../../../ui/v7/RadioGroup';
import {SubjectMark,subjectClass,subjects as kitSubjects,type Subject} from '../../../ui/v7/Subject';
import {Emblem} from '../../../ui/v7/Emblem';
import {formatDuration} from '../../../lib/format';
import {useToast} from '../../../ui/Toast';
import {kitSubject} from '../../atlas/v7/model';
import {ConnectorAddress} from '../ConnectorAddress';
import StudyDefaults from '../v6/StudyDefaults';
import Activities from '../v6/Activities';
import Focus from '../v6/Focus';
import {Group,InfoRow,PlanningLists,ReminderLists,StudyLists,SettingsSaveButtons,SwitchRow} from './SettingsLists';
import {DataAccount} from './DataAccount';
import {CaptureTokens} from './CaptureTokens';
import {SecurityCentre} from '../../security/SecurityCentre';
import {SearchPrivacy} from './SearchPrivacy';
import './settings.css';
import {isNative} from '../../../platform/native';
import {useMinWidth} from '../../../app/v7/useMinWidth';
import {isFlagOn} from '../../../flags';
import {browserLinkLabels} from '../../mini/browserPreferences';
import {useBrowserSettings} from '../browserSettings';
import {BrowserSettings} from './BrowserSettings';
import {PAPERS,SKIES,chooseMutedBackground,choosePaper,chooseSky,readMutedBackground,readPaper,readSky,type Paper,type Sky} from '../../../ui/v7/paper';
// AW3: the app's version and updates, only inside the Android app.
const LifeIntegrations=retryNamed(()=>import('./LifeIntegrations'),module=>module.default);
const PhoneAbout=retryNamed(()=>import('./PhoneSettings'),module=>module.PhoneAbout);
const SettingsV8=retryNamed(()=>import('../v8/SettingsV8'),module=>module.default);

type Mode='auto'|'day'|'night';
type Section='appearance'|'tutor'|'study'|'planning'|'reminders'|'subjects'|'data'|'advanced'|'beta'|'security'|'integrations'|'browser'|'privacy';
const sectionTitle:Record<Section,string>={appearance:'Appearance',tutor:'Tutor',study:'Study and review',planning:'Planning',reminders:'Reminders',subjects:'Subjects',data:'Data and account',advanced:'Advanced',beta:'Beta',security:'Connections and security',integrations:'Integrations',browser:'Browser',privacy:'Privacy'};
/** Old `?section=` links keep working: each v6 section id opens the v7 page that now holds it. */
const legacySection:Record<string,Section>={appearance:'appearance',connector:'tutor',tutor:'tutor',study:'study',activities:'study',focus:'study',planning:'planning',reminders:'reminders',notifications:'reminders',subjects:'subjects',account:'data',export:'data'};
export const sectionOf=(value:string|null):Section|null=>value?legacySection[value]??((value in sectionTitle)?value as Section:null):null;
const modeWord:Record<Mode,string>={auto:'Auto',day:'Day',night:'Night'};

/** One line per index row with the current value (PLAN §6.14 "Done when"). */
export function settingsSummary(section:Section,settings:Settings|undefined,subjectCount:number,mode:Mode,systemNight:boolean,tutorReleased=false):string{
 if(!settings)return '';
 switch(section){
  case 'advanced':return 'Beta testing and diagnostics';
  case 'beta':return 'Navigation options';
  case 'security':return 'AI access, site rules and activity';
  case 'integrations':return 'Mail and public web sources';
  case 'browser':return 'Privacy and site settings';
  case 'privacy':return 'Search history on this device';
  case 'appearance':return mode==='auto'?(systemNight?'Night':'Day')+' · follows the system':modeWord[mode];
  case 'tutor':
   if(tutorReleased)return settings.connectorLastSeenAt?'Checkpoint chat · Connector used':'Checkpoint chat';
   return (settings.connectorUrl?'Connected':'Not connected')+' · '+(settings.preferredChat==='chatgpt'?'ChatGPT':'Claude');
  case 'study':return 'Target recall '+Math.round(settings.desiredRetention*100)+'% · '+settings.newPerDay+' new cards a day';
  case 'planning':{const p=settings.planning;return p?'Daily minimum '+formatDuration(p.daily_minimum_minutes)+' · day ends '+p.window_end:'Daily minimum and working hours';}
  case 'reminders':return settings.notify?.enabled?'On · '+(settings.notify.mode==='daily'?'daily':settings.notify.mode==='weekly'?'weekly':'as they happen')+(settings.notify.studyTime?' at '+settings.notify.studyTime:''):'Off';
  case 'subjects':return subjectCount+(subjectCount===1?' subject':' subjects');
  case 'data':return getMode()==='demo'?'Example workspace':'Export, sign out or delete';
 }
}
const icons:Record<Section,typeof Palette>={appearance:Palette,tutor:MessageCircle,study:MEANING_ICON.study,planning:CalendarClock,reminders:Bell,subjects:Shapes,data:Database,advanced:Shapes,beta:Shapes,security:Eye,integrations:Database,browser:Globe,privacy:Eye};
const groups:Section[][]=[['appearance','tutor'],['study','planning','reminders'],['subjects','data','advanced']];

function ThemeCard({mode}:{mode:Mode}){
 return <>
  <span className="v7-theme-preview" data-preview={mode} aria-hidden="true"><i/><i/><i/></span>
  <strong>{modeWord[mode]}</strong><small>{mode==='auto'?'Follows your device':mode==='day'?'Light paper':'Dark sky'}</small>
 </>;
}
/** N157 · U4 S14 (flag v7Paper): one paper by day and one sky by night, kept on this device. */
function PaperChoice(){
 const [paper,setPaper]=useState<Paper>(readPaper),[sky,setSky]=useState<Sky>(readSky);
 const word=(value:string)=>value==='grounds'?'Quiet grounds':value[0].toUpperCase()+value.slice(1);
 return <div className="v7-settings-card">
  <p className="v7-set-label">Paper by day</p>
  <RadioGroup label="Paper by day" className="v7-tk-picker" value={paper}
   options={PAPERS.map(value=>({value,className:'v7-filter-chip',children:word(value)}))}
   onChange={value=>{setPaper(value);choosePaper(value);}}/>
  <p className="v7-set-label">Sky by night</p>
  <RadioGroup label="Sky by night" className="v7-tk-picker" value={sky}
   options={SKIES.map(value=>({value,className:'v7-filter-chip',children:word(value)}))}
   onChange={value=>{setSky(value);chooseSky(value);}}/>
  <p className="v7-meta">Each theme keeps its own background. Reduce effects hides the pattern.</p>
 </div>;
}

function MutedBackgroundChoice(){
 const [muted,setMuted]=useState(readMutedBackground);
 return <div className="v7-settings-card">
  <V8Switch label="Muted background" checked={muted} onChange={value=>{chooseMutedBackground(value);setMuted(value);}}/>
  <p className="v7-meta">Quiet grounds add muted artwork to each page.</p>
 </div>;
}

function Appearance({settings}:{settings:Settings}){
 const update=useUpdateSettings(),notify=useToast();
 const v8=isFlagOn('v8Look'),Switch=v8?V8Switch:LegacySwitch;
 const [mode,setMode]=useState<Mode>(()=>(settings.ui?.mode as Mode|undefined)??readAppearance().mode);
 const [family,setFamily]=useState<ColourFamily>(()=>settings.ui?.family??readAppearance().family??'warm');
 const saving=useRef(false);
 const ui=settings.ui??{};
 async function save(patch:Partial<UiPreferences>){
  if(getMode()==='demo')return true;
  try{await update.mutateAsync({ui:{...ui,...patch}});return true;}catch{notify('Could not save settings.',{tone:'danger'});return false;}
 }
 async function choose(next:Mode){
  if(saving.current)return;
  saving.current=true;
  const previous=mode;setMode(next);applyAppearance({mode:next,family});
  if(!await save({mode:next,family})){setMode(previous);applyAppearance({mode:previous,family});}
  saving.current=false;
 }
 async function chooseColour(id:ColourThemeId){
  if(saving.current)return;
  const theme=colourThemes.find(theme=>theme.id===id)!;
  saving.current=true;
  const previous={mode,family};
  setMode(theme.mode);setFamily(theme.family);
  applyAppearance({mode:theme.mode,family:theme.family});
  if(!await save({mode:theme.mode,family:theme.family})){
   setMode(previous.mode);setFamily(previous.family);applyAppearance(previous);
  }
  saving.current=false;
 }
 const initial=(key:string,fallback:boolean)=>typeof ui[key]==='boolean'?ui[key] as boolean:fallback;
 const [flags,setFlags]=useState(()=>({reduceEffects:initial('reduceEffects',document.documentElement.hasAttribute(REDUCE_EFFECTS_ATTR)),haptics:initial('haptics',true),chime:initial('chime',false),sounds:initial('sounds',false)}));
 const flag=(key:keyof typeof flags)=>flags[key];
 async function toggle(key:keyof typeof flags,value:boolean){
  setFlags(old=>({...old,[key]:value}));
  if(key==='reduceEffects')applyReduceEffects(value);
  if(key==='haptics')setHapticsEnabled(value);
  if(!await save({[key]:value})){setFlags(old=>({...old,[key]:!value}));if(key==='reduceEffects')applyReduceEffects(!value);if(key==='haptics')setHapticsEnabled(!value);}
 }
 return <div className="v7-settings-body">
  <section className="v7-colour-section" aria-labelledby="v7-colour-title">
   <div><h2 id="v7-colour-title" className="v7-subhead">Colour theme</h2><p className="v7-meta">Two families, each with a day and night palette. The OLED versions use true black at night and their family's day palette by day.</p></div>
   <RadioGroup label="Colour theme" className="v7-colour-themes" value={resolveColourTheme({mode,family})} onChange={value=>{void chooseColour(value);}}
    options={colourThemes.map(theme=>({value:theme.id,className:'v7-colour-theme',disabled:update.isPending,'aria-label':theme.name,
     children:<><span className="v7-colour-preview" aria-hidden="true" style={{'--preview-page':theme.preview.page,'--preview-surface':theme.preview.surface,'--preview-accent':theme.preview.accent,'--preview-ink':theme.preview.ink} as CSSProperties}>
      <span className="v7-colour-preview-title">Your next step</span><span className="v7-colour-preview-card"><i/><i/><b>Continue</b></span>
     </span><span className="v7-colour-theme-name"><strong>{theme.name}</strong><span className="v7-colour-theme-check" aria-hidden="true">✓</span></span><small>{theme.mode==='day'?'Day':'Night'}</small></> }))}/>
  </section>
  <RadioGroup label="Theme" className="v7-theme-cards" value={mode} onChange={value=>{void choose(value);}}
   options={(['auto','day','night'] as const).map(value=>({value,className:'v7-theme-card',disabled:update.isPending,children:<ThemeCard mode={value}/> }))}/>
  {v8&&<MutedBackgroundChoice/>}
  <div className="v7-settings-card">
   <Switch label="Reduce effects" checked={flag('reduceEffects')} onChange={value=>{void toggle('reduceEffects',value);}}/>
   <p className="v7-meta">No movement, blur or glow.</p>
   <Switch label="Haptics" checked={flag('haptics')} onChange={value=>{void toggle('haptics',value);}}/>
   <Switch label="Phase chime" checked={flag('chime')} onChange={value=>{void toggle('chime',value);}}/>
   <Switch label="Sounds" checked={flag('sounds')} onChange={value=>{void toggle('sounds',value);}}/>
   <p className="v7-meta">A pencil tick when you grade, a page turn when a round ends, a low chime when you close the day.</p>
  </div>
  {!v8&&isFlagOn('v7Paper')&&<PaperChoice/>}
 </div>;
}
function SubjectSheet({subject,taken,current,onClose}:{subject:DataSubject;taken:Map<Subject,string>;current:Subject;onClose:()=>void}){
 const settings=useSettings(),update=useUpdateSettings(),edit=useUpdateSubject(),notify=useToast(),list=useSubjects();
 const [colour,setColour]=useState<Subject>(current),[glyph,setGlyph]=useState(subject.glyph),[busy,setBusy]=useState(false);
 const dirty=colour!==current||glyph.trim()!==subject.glyph;
 async function save(){
  if(!dirty||busy||!glyph.trim())return;
  setBusy(true);
  try{
   if(glyph.trim()&&glyph.trim()!==subject.glyph)await edit.mutateAsync({id:subject.id,patch:{name:subject.name,glyph:glyph.trim()}});
   if(colour!==current){
    if(getMode()==='demo')chooseForSession(subject.id,colour,settings.data?.ui,list.data??[]);
    else await update.mutateAsync({ui:{...(settings.data?.ui??{}),subjectColours:{...chosenColours(settings.data?.ui),[subject.id]:colour}}});
   }
   notify('Subject saved',{tone:'success'});onClose();
  }catch{notify('Could not save the subject.',{tone:'danger'});}finally{setBusy(false);}
 }
 return <Sheet open onClose={()=>{if(!busy)onClose();}} title={subject.name} page="Subjects" dirty={dirty&&!busy}
  footer={<SettingsSaveButtons changed={dirty&&!!glyph.trim()} busy={busy} onSave={()=>void save()}/>}>
  <div className={'v7-subject-preview '+subjectClass(colour)} aria-label="Preview"><Emblem subject={colour} seed={'subject-'+subject.id} size={96} animate={false}/><span className="v7-tag"><SubjectMark subject={colour}/><span>{subject.name}</span></span></div>
  <fieldset className="v7-subject-colours"><legend>Colour and emblem</legend>
   <RadioGroup label="Colour and emblem" className="v7-subject-options" value={colour} onChange={setColour}
    options={kitSubjects.map(value=>{const owner=taken.get(value);const other=owner&&owner!==subject.id;
     return {value,className:'v7-subject-swatch '+subjectClass(value),'aria-label':value+(other?' · taken':''),
      children:<><SubjectMark subject={value}/><span>{value}</span>{other&&<small>Taken</small>}</>,
     };})}/>
  </fieldset>
  <Field label="Glyph" value={glyph} maxLength={4} onChange={event=>setGlyph(event.target.value)}/>
 </Sheet>;
}
function Subjects({settings}:{settings:Settings}){
 const studyRepair=useStudyUi();
 const list=useSubjects(),[open,setOpen]=useState<DataSubject|null>(null);
 const picked=effectiveColours(settings.ui);
 const colourOf=(row:DataSubject)=>picked[row.id]??kitSubject(row.name);
 const taken=new Map<Subject,string>((list.data??[]).map(row=>[colourOf(row),row.id] as const));
 if(list.isPending)return <Skeleton/>;
 return <div className="v7-settings-body">
  {studyRepair&&list.isSuccess&&!list.data.length&&<p>Your tutor adds subjects when it sets up a study path. <Link to="/projects/new">Start a new path</Link></p>}
  <ul className="v7-settings-card v7-subject-rows">{(list.data??[]).map(row=><li key={row.id}>
  <button type="button" className={'v7-settings-row '+subjectClass(colourOf(row))} onClick={()=>setOpen(row)}>
   <span className="v7-subject-dot" aria-hidden="true"><SubjectMark subject={colourOf(row)}/></span>
   <span><strong>{row.name}</strong><small>{colourOf(row)+' · '+row.glyph}</small></span><ChevronRight aria-hidden="true"/></button></li>)}</ul>
  {open&&<SubjectSheet subject={open} taken={taken} current={colourOf(open)} onClose={()=>setOpen(null)}/>}
 </div>;
}
function Tutor({settings,released}:{settings:Settings;released:boolean}){
 const rotate=useRotateConnectorSecret(),notify=useToast(),[revealed,setRevealed]=useState(false);
 const input=useTutorInputPreferences();
 const lastUsed=settings.connectorLastSeenAt?new Date(settings.connectorLastSeenAt):null;
 return <div className="v7-settings-body">
  {released&&<Group title="Checkpoint tutor">
   {/* N220 (Owner report): one short line per route instead of a paragraph. */}
   <InfoRow label="Checkpoint chat" hint="Your connected tutor reads your answer and replies here."/>
   <InfoRow label="Manual handoff" hint="Copy a question or import a reply."/>
   <InfoRow label="ChatGPT plan on this phone" value="Unavailable" hint="Needs provider approval."/>
   <InfoRow label="Last connector activity" value={lastUsed&&Number.isFinite(lastUsed.getTime())?lastUsed.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}):'No activity recorded'}/>
  </Group>}
  <WritingAidSettings/>
  <Group title="Math input beta">
   <li className="v7-set-switch"><LegacySwitch label="Draw single symbols" checked={input.recognition}
    onChange={enabled=>{if(!setTutorRecognition(enabled))notify('Could not save math input settings.',{tone:'danger'});}}/></li>
   <li className="v7-set-switch"><LegacySwitch label="Automatic insertion when qualified" checked={input.automatic} disabled={!input.recognition}
    onChange={enabled=>{if(!setTutorAutomatic(enabled))notify('Could not save math input settings.',{tone:'danger'});}}/></li>
   <InfoRow label="Choose a match" hint="Draw one symbol, then tap a match."/>
  </Group>
  <div className="v7-settings-card">
   <p className="v7-eyebrow">Connector address</p>
   <ConnectorAddress value={revealed?settings.connectorUrl:settings.connectorUrl.replace(/\/[^/]+$/,'/••••••')}/>
   <div className="v7-connector-actions">
    <Button small onClick={()=>setRevealed(value=>!value)}>{revealed?<EyeOff aria-hidden="true"/>:<Eye aria-hidden="true"/>}{revealed?'Hide':'Show'}</Button>
    <Button small onClick={()=>{void navigator.clipboard?.writeText(settings.connectorUrl).then(()=>notify('Copied',{tone:'success'})).catch(()=>notify('Could not copy',{tone:'danger'}));}}><Copy aria-hidden="true"/>Copy</Button>
    <Button small loading={rotate.isPending} onClick={()=>{void rotate.mutateAsync().then(()=>notify('New address created; reconnect your tutor',{tone:'success'})).catch(()=>notify('Could not rotate the address',{tone:'danger'}));}}><RefreshCw aria-hidden="true"/>New address</Button>
   </div>
  </div>
  <SettingsCard><StudyDefaults v7 settings={settings} part="tutor"/></SettingsCard>
 </div>;
}
function BetaTesting(){
 const enabled=useSurfaceBeta();
 return <Group title="Beta testing" note="Try Money and the new Today, Atlas, Paths, Tutor and Calendar screens, with updated sheets and transitions. Changes apply immediately on this device.">
  <SwitchRow label="Beta testing" checked={enabled} onChange={setSurfaceBeta}/>
 </Group>;
}

function LifeTodaySetting(){
 const hidden=useHideLifeOnToday();
 return <Group title="Today"><SwitchRow label="Hide Life on Today" checked={hidden} onChange={setHideLifeOnToday}/></Group>;
}

function BetaNavigation(){
 const option=useOsNavigation();
 if(!option)return null;
 return <Group title="Main navigation" note="Choose the five destinations shown on this device.">
  <li><RadioGroup label="Main navigation layout" value={option} onChange={setOsNavigation}
   options={(['A','B'] as const).map(value=>({value,className:'v7-pick-row',children:<>
    <span className="v7-set-text"><span className="v7-set-label">{value==='A'?'Option A · Life and Progress':'Option B · Browser and More'}</span></span>
    {value===option&&<Check aria-hidden="true"/>}
   </>}))}/></li>
 </Group>;
}

function SettingsCard({children}:{children:ReactNode}){return <div className="v7-settings-card v7-settings-embedded">{children}</div>;}

/** PLAN §6.14 Settings: grouped index rows with the current value; Appearance and Subjects rebuilt; the other sections keep
 *  their forms on v7 pages with their `?section=` links. */
export default function SettingsV7(){
 const beta=useSurfaceBeta();
 return isFlagOn('v8Look')?<Suspense fallback={<Skeleton/>}><SettingsV8 beta={beta}/></Suspense>:<LegacySettingsV7/>;
}

function LegacySettingsV7(){
 const uiBeta=useSurfaceBeta();
 const [params,setParams]=useSearchParams(),navigate=useNavigate(),settings=useSettings(),subjects=useSubjects(),signOut=useSignOut();
 const backToSettings=useDetailBack('/settings');
 const tutorReleased=usePlanRelease('tutorThreads');
 const osNavigation=useOsNavigation();
 const lifeEnabled=isFlagOn('life');
 const {preference:browserPreference,showNativeSettings:nativeBrowserSettings}=useBrowserSettings();
 const titleFor=(item:Section)=>item==='security'&&!lifeEnabled?'Security':sectionTitle[item];
 const navigationSections: Section[] = [];
 if(osNavigation&&uiBeta)navigationSections.push('beta');
 if(lifeEnabled)navigationSections.push('integrations');
 if(osNavigation||lifeEnabled)navigationSections.push('security');
 if(browserPreference||nativeBrowserSettings)navigationSections.push('browser');
 if(isFlagOn('universalSearch'))navigationSections.push('privacy');
 const requestedSection=sectionOf(params.get('section'));
 const section=(requestedSection==='beta'||requestedSection==='security'||requestedSection==='integrations'||requestedSection==='browser'||requestedSection==='privacy')&&!navigationSections.includes(requestedSection)?null:requestedSection;
 const animatePanel=useBaseSurfaceMotion();
 const panelKey=animatePanel?(section??'index')+(section==='study'&&params.get('advanced')==='1'?'-advanced':''):undefined;
 const panelMotion=animatePanel?{'data-v7-panel-motion':'','data-motion-opacity':''}:{};
 const location=useLocation(),navigation=useNavigationType(),heading=useRef<HTMLHeadingElement>(null);
 const focusResult=location.state?.v7SearchDestination===true&&navigation!=='POP';
 useEffect(()=>{
  if(!focusResult)return;
  // The dialog first closes and restores its trigger. Move focus to the newly rendered heading after that cleanup.
  const frame=requestAnimationFrame(()=>heading.current?.focus());
  return()=>cancelAnimationFrame(frame);
 },[focusResult,location.key]);
 const mode=((settings.data?.ui?.mode as Mode|undefined)??readAppearance().mode);
 const systemNight=useSystemNight();
 // N157 · U1: from 840 px the index stays on the left and the section opens on the right (the first one when none is chosen).
 const split=useMinWidth(uiBeta?820:840);
 const data=settings.data;
 const index=(current:Section|null)=><>
  {settings.isPending&&<Skeleton/>}
  {settings.isError&&<div role="alert" className="v7-progress-error"><p>Erratum: your settings didn’t load. Try again.</p><Button onClick={()=>{void settings.refetch();}}>Retry</Button></div>}
  {settings.data&&(navigationSections.length?[...groups,navigationSections]:groups).map((group,index)=><ul key={index} className="v7-settings-card">{group.map(item=>{const Icon=icons[item];return <li key={item}>
   <Link className="v7-settings-row" to={'/settings?section='+item} aria-current={item===current?'page':undefined}><span className="v7-settings-icon" aria-hidden="true"><Icon/></span>
    <span><strong>{titleFor(item)}</strong><small>{item==='browser'&&browserPreference?browserLinkLabels[browserPreference]:settingsSummary(item,settings.data,subjects.data?.length??0,mode,systemNight,tutorReleased)}</small></span><ChevronRight aria-hidden="true"/></Link></li>;})}</ul>)}
 </>;
 const content=(section:Section)=>section==='advanced'
  ?<div className="v7-settings-body"><BetaTesting/>{uiBeta&&osNavigation&&<BetaNavigation/>}<h2 className="v7-subhead">Stats for nerds</h2><Diagnostics/></div>
  :section==='browser'?<BrowserSettings preference={browserPreference} showNativeSettings={nativeBrowserSettings}/>
  :!data?<Skeleton/>:<>
  {section==='appearance'&&<><Appearance settings={data}/>
   {isFlagOn('life')&&<div className="v7-settings-body"><LifeTodaySetting/></div>}</>}
  {section==='subjects'&&<Subjects settings={data}/>}
  {section==='tutor'&&<Tutor settings={data} released={tutorReleased}/>}
  {section==='study'&&(params.get('advanced')==='1'
   ?<div className="v7-settings-body"><h2 className="v7-subhead">Advanced</h2><SettingsCard><StudyDefaults v7 settings={data} part="study"/></SettingsCard><SettingsCard><Focus v7 settings={data}/></SettingsCard><SettingsCard><Activities v7/></SettingsCard></div>
   :<StudyLists settings={data} onAdvanced={()=>navigate('/settings?section=study&advanced=1')}/>)}
  {section==='planning'&&<><PlanningLists settings={data} capacityRequested={params.get('capacity')==='1'} onCapacityOpen={()=>{
   const next=new URLSearchParams(params);
   next.delete('capacity');
   setParams(next,{replace:true});
  }}/><PlanningGoals/></>}
  {section==='reminders'&&<ReminderLists settings={data}/>}
  {section==='beta'&&<div className="v7-settings-body"><BetaTesting/><BetaNavigation/></div>}
  {section==='integrations'&&<Suspense fallback={<Skeleton/>}><LifeIntegrations/></Suspense>}
  {section==='privacy'&&<SearchPrivacy/>}
  {section==='security'&&(lifeEnabled?<SecurityCentre/>:
   <section className="v7-settings-body" aria-label="Life security"><p>Life is turned off on this device.</p><Link to="/settings?section=advanced">Open Beta settings</Link></section>)}
  {section==='data'&&<>
   <DataAccount demo={getMode()==='demo'} signingOut={signOut.isPending} onSignOut={()=>{void signOut.mutateAsync().then(()=>navigate('/sign-in'));}}/>
   {isFlagOn('lifeCapture')&&<div className="v7-settings-body"><CaptureTokens/></div>}
   {isNative()&&<div className="v7-settings-body"><Suspense fallback={null}><PhoneAbout/></Suspense></div>}
  </>}
 </>;
 if(split){
  const shown=section??groups[0][0];
  return <main id="main-content" className="v7-page v7-settings" data-split="" aria-label="Settings">
   <HubHeader title="Settings" headingRef={section?undefined:heading}/>
   <div className="v7-settings-split">
    <nav className="v7-settings-index" aria-label="Settings sections">{index(shown)}</nav>
    <section key={panelKey} className="v7-settings-pane" aria-labelledby="v7-settings-pane-title" {...panelMotion}>
     <h2 ref={section?heading:undefined} tabIndex={-1} id="v7-settings-pane-title" className="v7-settings-pane-title">{titleFor(shown)}</h2>
     {content(shown)}
    </section>
   </div>
  </main>;
 }
 if(!section)return <main key={panelKey} id="main-content" className="v7-page v7-settings" aria-label="Settings" {...panelMotion}>
  <HubHeader title="Settings" headingRef={section?undefined:heading}/>
  {index(null)}
 </main>;
 const title=titleFor(section);
 return <main key={panelKey} id="main-content" className="v7-page v7-settings" aria-label={title} {...panelMotion}>
  {isFlagOn('v8Look')
   ?<AppBar title={title} eyebrow="Settings" headingRef={heading} onBack={backToSettings} actions={[{label:'Search',icon:<Search/>,onClick:openSearch}]}/>
   :<><DetailHeader title={title} back="/settings"/><h1 ref={heading} tabIndex={-1} className="v7-learn-title">{title}</h1></>}
  {content(section)}
 </main>;
}
