import {afterPaintOnIdle,createLazyModule} from '../lazyModule';
import BootReady from '../BootReady';
import {useSurfaceBeta} from '../surfaceBeta';
import LazyOverlay from './LazyOverlay';
import RoutePending,{updatePendingTab,type RoutePendingHandle} from './RoutePending';
import {useRouteIntent} from './routeIntent';
import {dismissTopLayer,hasOpenLayer,restoreLayerFocus,topLayerOwnsHistory} from '../../ui/v7/layers';
import {Fragment,Suspense,useCallback,useContext,useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore,type ComponentProps,type CSSProperties,type MouseEvent,type PointerEvent,type ReactNode,type RefObject} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {startOutbox} from '../../data/outboxStart';
import {useHapticsSetting} from '../../ui/v7/useHapticsSetting';
import {useLifeWorkspaceDeviceCommands} from '../../features/home/v7/useLifeWorkspaceDeviceCommands';
import {openTodayLemmaBar} from '../../features/home/v7/lemmaBar';
import {peekCaptureText} from '../../platform/share';
import {handleWorkspaceBrowserLink} from '../../features/mini/workspaceLinks';
import {MiniBrowserPrompt} from '../../features/mini/MiniBrowserPrompt';
import {useMiniBrowserLayout} from '../../features/mini/useMiniBrowserLayout';
import {browserLastTabAvailable,browserNewTabAvailable,openBrowser,openBrowserNewTab} from '../../platform/browser';
import {externalLink,openBeside,popOutEnabled} from '../../features/popout/browser';
import {IPadLinkHint} from '../../features/popout/IPadLinkHint';
import {Link,matchPath,matchRoutes,UNSAFE_DataRouterContext,useBlocker,useLocation,useNavigate,useNavigationType} from 'react-router';
import {clearToasts,toast} from '../../ui/Toast';
import {Activity,BookOpen,CalendarDays,ChartColumn,ChevronDown,Ellipsis,Globe,GraduationCap,House,Pause,Play,Plus,Route,Search,Settings,Wallet} from 'lucide-react';
import {MEANING_ICON} from '../../ui/v7/meanings';
import {useHome} from '../../data/hooks';
import {getStudyApi} from '../../data/study';
import type {StudyEntryRecord} from '../../data/study/contract';
import {SubjectMark,subjectClass} from '../../ui/v7/Subject';
import {kitSubject} from '../../features/atlas/v7/model';
import {announceFocusChange,focusClock,focusWord,useActiveFocus,useFocusChangeListener,useNow} from './focus';
import {useRoutePresentation} from './useRoutePresentation';
import {useRouteLinkFocus} from './useRouteLinkFocus';
import {Button} from '../../ui/v7/Controls';
import {Sheet} from '../../ui/v7/Sheet';
import {Dock,PageTabEdges,ScrollTabEdges,WorkspaceDockTab,type DockShortcut} from '../../ui/v7/Dock';
import {SnackbarProvider,UniversalBarProvider,UniversalBarSlot} from '../../ui/v8';
import OfflineBanner from '../OfflineBanner';
import {useRouteGround} from '../../ui/v7/grounds';
import {OFFLINE_SETUP_MESSAGE,offlineSetupFailed,subscribeOfflineSetup} from '../pwa-notice';
import {EllMark} from '../../ui/v7/marks';
import {useMinWidth} from './useMinWidth';
import {V12Navigation} from '../v12/Navigation';
import {v12On} from '../../ui/v12/flag';
import {V12Icon} from '../../ui/v12/icons';
import {openSearch} from './PageHeaders';
import {useSubjectColours} from './subjectColours';
import {useSettings} from '../../data/hooks';
import {applyAppearance} from '../../styles/appearance';
import {getMode} from '../../data/mode';
import {applyReduceEffects} from '../../ui/v7/effects';
import type {SearchItem,SearchSnapshot} from './searchModel';
import type {SearchProps} from '../../features/search/SearchSheet';
import {needsWelcome} from '../../features/sign-in/v7/welcomeRule';
import {rememberRoomItem} from '../../ui/v7/room';
import {recentSession,recentSessionForMountedView,subscribeRecentSession} from '../../ui/v7/recentScope';
import {isFlagOn} from '../../flags';
import {readerEnabled} from '../../features/reader/library/entry';
import {markReadingAnchor} from './useRouteReadingFocus';
import {haptic} from '../../ui/v7/haptics';
import {useActiveRouteSignature} from './signatureTransition';
import {ShortcutHint} from '../../ui/KeyHints';
import CaptureMenu from './CaptureMenu';
import {captureMenuItems,captureMenuRoute,captureMenuTitle,type CaptureMenuChoice} from './captureMenuModel';
import type {CaptureKind} from './captureModel';
import {useOsNavigation} from './osNavPreference';
import {v8WorkspaceNavigationEnabled} from './routeKinds';
import {moneyDockShortcuts,studyDockShortcuts} from '../TabBar';
import {useNavigationAttention} from '../../features/browser-hub/navigationAttention';
import {activeBrowserUntil} from '../../features/browser-hub/sessions';
import {useLemmaBarShortcut} from '../routes';
import {lineOn} from '../../ui/line/flag';
import {localBarReady,openBar} from '../line/barText';
import {isNative} from '../../platform/native';
import {lineDestinations} from '../line/places';
import {lineFrameChunk} from '../shellChunks';
import {lazyFromModule} from '../lazyModule';
const captureModule=createLazyModule(()=>import('./CaptureSheet'));
const quickCaptureModule=createLazyModule(()=>import('./QuickCaptureSheet'));
const searchModule=createLazyModule(()=>import('../../features/search/SearchSheet'));
const LazyLineFrame=lazyFromModule(lineFrameChunk.read);
const LazyLineSync=lazyFromModule(()=>import('../../features/search/line/LineSync'));
const searchOpeners='[data-v7-search-opener], [data-today-lemma-bar] .v8-universal-bar, .browser-hub .v8-universal-bar';

function SearchOverlay({bodyProps,onNavigate,getLocation,...frame}:Parameters<typeof LazyOverlay<SearchProps>>[0]&Pick<SearchProps,'onNavigate'|'getLocation'>){
 return <LazyOverlay {...frame} bodyProps={{...bodyProps,onClose:frame.onClose,onNavigate,getLocation}}/>;
}

/** PLAN §6.1: floating tab bar, session row, capture button and the three header kinds. */
export const classicTabs=[
 {to:'/',label:'Today',Icon:House,match:(path:string)=>path==='/'},
 {to:'/projects',label:'Paths',Icon:Route,match:(path:string)=>path.startsWith('/projects')||path.startsWith('/p/')||path.startsWith('/s/')||path==='/atlas'||path.startsWith('/cards')},
 {to:'/review',label:'Review',Icon:MEANING_ICON.review,match:(path:string)=>path.startsWith('/review')||path.startsWith('/practice')},
 {to:'/calendar',label:'Calendar',Icon:CalendarDays,match:(path:string)=>path.startsWith('/calendar')||path.startsWith('/tasks')},
 {to:'/insights',label:'Progress',Icon:ChartColumn,match:(path:string)=>path.startsWith('/insights')||path.startsWith('/log')},
] as const;
const readerTabs=[...classicTabs,{to:'/read',label:'Library',Icon:BookOpen,match:(path:string)=>path==='/read'||path.startsWith('/read/')}] as const;

const studyTab = {to: '/review', label: 'Study', Icon: GraduationCap,
 match: (path: string) => classicTabs[1].match(path) || classicTabs[2].match(path) || path.startsWith('/pad')};
const lifeTab = {to: '/life', label: 'Life', Icon: Activity,
 match: (path: string) => path.startsWith('/life') || path.startsWith('/money')};
const lineIcons=[House,GraduationCap,Activity,Globe];
const lineTabs = lineDestinations.map((place,index)=>({...place,Icon:lineIcons[index]}));
const optionA = [classicTabs[0], studyTab, classicTabs[3], lifeTab, classicTabs[4]];
const v12LandingTabs = [classicTabs[0], {...studyTab, to:'/study'}, classicTabs[3], lifeTab, classicTabs[4]];
const moneyTab = {to: '/money', label: 'Money', Icon: Wallet,
 match: (path: string) => /^\/money(?:\/|$)/.test(path)||!!matchPath('/more/availability/money',path)||!!matchPath('/life/money',path)};
const browserPath='/browser';
const legacyBrowserPath='/life/browser';
const optionB = (browserTo:string,moneyTo='/money') => [classicTabs[0], studyTab, {...moneyTab,to:moneyTo},
 {to: browserTo, label: 'Browser', Icon: Globe, match: (path: string) => !!matchPath(browserTo,path)||!!matchPath(legacyBrowserPath,path)},
 {to: '/more', label: 'More', Icon: Ellipsis,
  match: (path: string) => /^\/(?:more|life|settings|read|pad)(?:\/|$)/.test(path) || classicTabs[3].match(path) || classicTabs[4].match(path)},
];
const optionBV7=optionB(legacyBrowserPath),optionBV8=optionB(browserPath);
const optionBV7MoneyOff=optionB(legacyBrowserPath,'/life/money'),optionBV8MoneyOff=optionB(browserPath,'/more/availability/money');
const emptySubjects: [] = [];
const lifeLinks = [
 ['/life','Activity'], ['/life/mail','Mail'], ['/life/memory','Memory'], ['/life/web','Web'], ['/settings?section=security','Security'],
] as const;

function SessionRow({entry}:{entry:StudyEntryRecord}){
 const home=useHome(),now=useNow(entry.status==='paused'?null:1000),navigate=useNavigate();
 const [busy,setBusy]=useState(false);
 const word=focusWord(entry),clock=focusClock(entry,now);
 const project=home.data?.projects.find(item=>item.id===entry.projectId);
 const subject=kitSubject(project?.subject.name??'');
 const toggle=async()=>{
  if(busy)return;setBusy(true);
  try{
   if(lineOn()&&typeof indexedDB!=='undefined'){
    const timer=await import('../../platform/timer');
    const local=await timer.readLineTimer();
    if(local?.id===entry.id){
     await (await import('../../actions/localTimer')).toggleLocal(entry);
     return;
    }
   }
   const study=getStudyApi(),fresh=await study.activeStudyEntry();
   if(fresh?.id===entry.id){if(fresh.status==='paused')await study.resumeStudyEntry(fresh.id,fresh.version);else await study.pauseStudyEntry(fresh.id,fresh.version);}
  }finally{setBusy(false);announceFocusChange();}
 };
 return <div className="v7-session-row" data-word={word}>
  <button type="button" className="v7-session-open" onClick={()=>navigate('/focus')} aria-label={'Open focus: '+entry.intent+', '+word+', '+clock.label+(clock.mode==='remaining'?' left':' focused')}>
   <span className={'v7-session-dot '+subjectClass(subject)} aria-hidden="true"><SubjectMark subject={subject}/></span>
   <span className="v7-session-title">{entry.intent}</span>
   <span className="v7-session-word">{word}</span>
   <span className="v7-session-time">{clock.label}</span>
  </button>
  <button type="button" className="v7-session-toggle" disabled={busy} onClick={()=>{void toggle();}}
   aria-label={entry.status==='paused'?'Resume focus':'Pause focus'}>{entry.status==='paused'?<Play aria-hidden="true"/>:<Pause aria-hidden="true"/>}</button>
 </div>;
}

type SearchVisit={key:string;scope:string;opener:HTMLElement|null;moneyOnly?:boolean;initial?:SearchSnapshot};
type CaptureMode='closed'|'sheet'|'picker'|'menu'|'focused'|'quick';
// Keep the legacy Capture ring independent of the load order of the component stylesheets.
const legacyCaptureFocusStyles = `
 @media not all and (forced-colors: active) {
  :where(html[data-v7]:not([data-v7-beta],[data-v8])) textarea.v7-capture-field:focus {
   outline:none;
   box-shadow:inset 0 0 0 var(--v7-hairline) var(--v7-role-focus-ring);
  }
 }
`;

/** The paperclip of the new look's bar (ui/line/iconPaths `clip`), drawn here so the shell does not carry the whole set. */
function LineClip(){
 return <svg className="ln-icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <path d="M19.5 11.5l-7.6 7.6a4.6 4.6 0 0 1-6.5-6.5l8-8a3 3 0 0 1 4.3 4.3l-7.9 7.9a1.5 1.5 0 0 1-2.1-2.1l7-7"/></svg>;
}

/** F. Capture: a tap follows the current destination, and a 350 ms press opens the picker. N302 (Owner): with captureMenu a
 *  tap opens a small menu instead, and the drawer then opens for the one thing chosen. */
function Capture({v8=false,v12=false,line=false}:{v8?:boolean;v12?:boolean;line?:boolean}){
 const uiBeta=useSurfaceBeta();
 const [{mode,visit},setCapture]=useState<{mode:CaptureMode;visit:number}>(()=>({mode:peekCaptureText()?'sheet':'closed',visit:0}));
 const setMode=useCallback((select:CaptureMode|((mode:CaptureMode)=>CaptureMode))=>{
  setCapture(current=>{
   const next=typeof select==='function'?select(current.mode):select;
   return next===current.mode?current:{mode:next,visit:current.visit+1};
  });
 },[]);
 const location=useLocation();
 const [focusedKind,setFocusedKind]=useState<CaptureKind>('task');
 const navigate=useNavigate();
 const onMoney=isFlagOn('money')&&/^\/money(?:\/|$)/.test(location.pathname);
 const menu=isFlagOn('captureMenu');
 const lineFiles=line&&isFlagOn('fileIntake');
 const filePicker=useRef<HTMLInputElement>(null);
 const receive=(files?:File[])=>{
  const owner=recentSession();
  void import('../../data/attachments/lineFiles').then(({addPicked})=>addPicked(owner,files))
   .then(added=>{if(added&&owner===recentSession())openBar();})
   .catch(()=>{if(owner===recentSession())void import('../line/doneCard').then(({done})=>{
    if(owner===recentSession())done({title:'Pick again',fault:true});
   });});
 };
 const screens=uiBeta;
 const timer=useRef<number|null>(null),long=useRef(false),opener=useRef<HTMLButtonElement>(null);
 useEffect(()=>{
  const open=()=>{
   if(peekCaptureText()){setMode(current=>current==='closed'||current==='menu'?'sheet':current);return;}
   if(onMoney){void navigate('/money/log');return;}
   opener.current?.focus({preventScroll:true});setMode('sheet');
  };
  window.addEventListener('v7:capture',open);
  return()=>window.removeEventListener('v7:capture',open);
 },[onMoney,navigate,setMode]);
 const close=()=>{
  const nextMode=peekCaptureText()?'sheet':'closed';
  // A dismissed sheet can finish saving after the next share has opened.
  setCapture(current=>current.visit===visit?{mode:nextMode,visit:visit+1}:current);
 };
 useEffect(()=>()=>{if(timer.current!==null)window.clearTimeout(timer.current);},[]);
 const up=()=>{if(timer.current!==null)window.clearTimeout(timer.current);timer.current=null;};
 const openPicker=()=>{
  if(onMoney)opener.current?.focus({preventScroll:true});
  setMode('picker');
 };
 const down=(event:PointerEvent<HTMLButtonElement>)=>{
  if(event.button!==0)return;
  up();if(!onCards)captureModule.warm();long.current=false;
  timer.current=window.setTimeout(()=>{timer.current=null;long.current=true;openPicker();},350);
 };
 const onCalendar=location.pathname.startsWith('/calendar');
 // On the card library Capture writes a new card (PLAN §6.11).
 const onCards=location.pathname==='/cards';
 // V14 (v7 UX audit r3): Capture sits in the dock row, so it no longer fades on scroll. Fading kept its slot and left
 // the bar lopsided; hiding the slot would make the tabs jump while scrolling.
 // R0 · F13: an error toast belongs to the screen that raised it.
 useEffect(()=>clearToasts(item=>item.tone==='danger'),[location.pathname]);
 // OS-L109: the bar's paperclip opens the same menu on every page.
 const menuTap=menu&&(line||(!onCards&&!onMoney));
 const sheetOpen=mode!=='closed'&&mode!=='menu';
 function pick(choice:CaptureMenuChoice){
  if(choice==='spend'||choice==='supply'||choice==='money'){setMode('closed');void navigate(captureMenuRoute[choice]);return;}
  if(choice==='quick'){setMode('quick');return;}
  setFocusedKind(choice);setMode('focused');
 }
 return <>
  {lineFiles&&<input hidden type="file" multiple ref={filePicker} onChange={event=>{
   const files=[...event.currentTarget.files??[]];event.currentTarget.value='';
   if(files.length)receive(files);
  }}/>}
  {sheetOpen&&<style href="lemma-v7-capture-focus" precedence="components">{legacyCaptureFocusStyles}</style>}
  <button ref={opener} type="button" data-part={line?'bar-clip':undefined} className={line?'ln-bar-clip':v12?'v12-fab':v8?'v7-capture v8-shell-capture':'v7-capture'} aria-label={line?'Add a photo or file':onMoney?'Log money':'Capture'} title={line?undefined:onMoney?'Log money · hold for more options':'Capture'} aria-description={onMoney&&!line?'Hold or press Shift+F10 for all Capture options.':undefined} aria-haspopup={menuTap?'menu':onMoney?undefined:'dialog'} aria-expanded={menuTap?mode==='menu':undefined} aria-keyshortcuts={onMoney&&!line?'N Shift+F10':screens&&!onCards?'N':undefined}
   onFocus={()=>{if(!onCards)captureModule.warm();}} onPointerEnter={event=>{if(event.pointerType==='mouse'&&!onCards)captureModule.warm();}}
   onPointerDown={down} onPointerUp={up} onPointerCancel={up} onPointerLeave={up}
   onContextMenu={onMoney?event=>{event.preventDefault();up();if(!long.current){long.current=true;openPicker();}}:undefined}
   onClick={event=>{if(long.current&&event.detail>0){long.current=false;return;}long.current=false;
    if(lineFiles&&localBarReady()){
     if(isNative()&&getMode()==='live')receive();else filePicker.current?.click();
     return;
    }
    if(line&&menuTap){setMode(current=>current==='menu'?'closed':'menu');return;}if(onCards){window.dispatchEvent(new Event('v7:new-card'));return;}if(onMoney){void navigate('/money/log');return;}
    if(menuTap){setMode(current=>current==='menu'?'closed':'menu');return;}setMode('sheet');}}
   onKeyDown={event=>{if(event.key==='ContextMenu'||(event.key==='F10'&&event.shiftKey)){event.preventDefault();openPicker();}}}>{line?<LineClip/>:v12?<V12Icon name="plus"/>:<Plus aria-hidden="true"/>}
   {/* N252: shown only as the iPad's wide rail row (ipad.css). */}
   {!line&&<span className={v12?'v12-fab-label':'v7-capture-label'} aria-hidden="true">{onMoney?'Log money':'Capture'}</span>}{screens&&!onCards&&!v12&&<ShortcutHint keys="N"/>}</button>
  {mode==='menu'&&<CaptureMenu anchor={()=>opener.current} items={captureMenuItems({money:isFlagOn('money'),supplies:isFlagOn('moneySupplies'),quick:true})}
   onPick={pick} onClose={()=>setMode(current=>current==='menu'?'closed':current)}/>}
  {mode==='quick'&&<LazyOverlay key={'quick:'+visit} title="Quick capture" onClose={close} source={quickCaptureModule} returnTarget={()=>opener.current}
   bodyProps={{onClose:close}}/>}
  {sheetOpen&&mode!=='quick'&&<LazyOverlay key={mode+':'+visit} title={mode==='focused'?captureMenuTitle[focusedKind]:'Capture'} onClose={close} source={captureModule} returnTarget={()=>opener.current}
   bodyProps={{onClose:close,picker:mode==='picker',moneyFirst:onMoney,focused:mode==='focused',
    initialKind:mode==='focused'?focusedKind:onCalendar&&mode==='sheet'?'block':null}}/>}
 </>;
}

/** Keep the single-row dock when all names and adjacent controls fit. */
function useTabLabelsFit(ref:RefObject<HTMLElement|null>,wide:boolean,enabled:boolean,hasSession:boolean,capture:boolean,layout:string|null):boolean{
 const [fit,setFit]=useState(true);
 useLayoutEffect(()=>{
  const nav=ref.current,row=nav?.parentElement;
  if(!nav||!row||wide){setFit(true);return;}
  const labels=[...nav.querySelectorAll<HTMLElement>('.v7-tab-label')];
  const measure=document.createRange();
  const check=()=>{
   // Measure the full-label footprint even in the compact layout.
   const dock=row.parentElement;
   if(!dock)return;
   const dockStyle=getComputedStyle(dock);
   const space=(token:string)=>parseFloat(dockStyle.getPropertyValue('--v7-space-'+token));
   const controls=(hasSession?44:0)+(capture?48:0);
   const width=Math.min(window.innerWidth-2*space('3'),parseFloat(dockStyle.maxWidth));
   const gutters=parseFloat(dockStyle.borderLeftWidth)+parseFloat(dockStyle.borderRightWidth)
    +2*space('1')+2*space('2');
   const slot=(width-controls-gutters)/labels.length;
   setFit(labels.every(label=>{
    measure.selectNodeContents(label);
    return [...measure.getClientRects()].reduce((width,rect)=>width+rect.width,0)<=slot-4;
   }));
  };
  check();
  const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(check);
  observer?.observe(row);
  labels.forEach(label=>observer?.observe(label));
  window.addEventListener('resize',check);
  let active=true;
  void document.fonts?.ready.then(()=>{if(active)check();}).catch(()=>undefined);
  return()=>{active=false;observer?.disconnect();window.removeEventListener('resize',check);};
 },[ref,wide,enabled,hasSession,capture,layout]);
 return fit;
}

function LibraryNav({route,pending,life}:{route:string;pending:number;life:boolean}){
 const path=route.split('?')[0];
 const scroll=useRef<HTMLElement>(null),[more,setMore]=useState(false);
 const moneyEnabled=isFlagOn('money');
 useLayoutEffect(()=>{
  const nav=scroll.current;
  if(!nav)return;
  const measure=()=>{
   const lastLink=nav.lastElementChild;
   setMore(Boolean(nav.clientHeight>0&&lastLink&&lastLink.getBoundingClientRect().bottom>nav.getBoundingClientRect().bottom+1));
  };
  measure();
  const resize=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure);
  resize?.observe(nav);
  for(const child of nav.children)resize?.observe(child);
  nav.addEventListener('scroll',measure,{passive:true});
  return()=>{resize?.disconnect();nav.removeEventListener('scroll',measure);};
 },[moneyEnabled,life]);
 function showMore(){
  const nav=scroll.current;
  if(!nav)return;
  const end=nav.getBoundingClientRect().bottom;
 const next=[...nav.querySelectorAll('a')].find(link=>link.getBoundingClientRect().bottom>end+1);
  next?.scrollIntoView({block:'nearest',inline:'nearest'});
  next?.focus({preventScroll:true});
 }
 return <div className="v7-rail-library-frame" data-library-more={more||undefined}>
  <nav ref={scroll} id="v7-rail-library" className="v7-rail-library" aria-label="Library"><p className="v7-eyebrow">Library</p>
   {moneyEnabled&&<Link to="/money" data-v7-state="row" aria-current={path==='/money'||path.startsWith('/money/')?'page':undefined}>Money</Link>}
   {life&&lifeLinks.map(([to,label])=><Link key={to} to={to} data-v7-state="row"
    aria-current={route===to||path===to?'page':undefined}>{label}</Link>)}
   {([['/proposals','Inbox'+(pending?' · '+pending:'')],['/cards','Cards'],['/atlas','Atlas'],['/tasks','Tasks'],['/practice','Practice'],['/log','Time log']] as const).map(([to,label])=><Link key={to} to={to} data-v7-state="row" aria-current={path===to||path.startsWith(to+'/')?'page':undefined}>{label}</Link>)}
  </nav>
  {more&&<button type="button" className="v7-rail-library-more" aria-controls="v7-rail-library" onClick={showMore}>More library links <ChevronDown aria-hidden="true" size={16}/></button>}
 </div>;
}

function OfflineSetupNotice(){
 const failed=useSyncExternalStore(subscribeOfflineSetup,offlineSetupFailed,()=>false);
 if(!failed)return null;
 return <p className="v7-offline-notice mx-auto max-w-[656px] px-4 py-2" role="status">{OFFLINE_SETUP_MESSAGE}</p>;
}

/** One delegated click handler also receives links rendered in the shell's React portals. */
function openWorkspaceBrowserLink(event:MouseEvent<HTMLDivElement>,scope:string,path:string,beside:boolean,nestedOnly=false){
 const from=/\/tutor(?:\/|$)/.test(path)?'tutor':path.startsWith('/read')?'reader':path.startsWith('/money')?'money':'other';
 handleWorkspaceBrowserLink(event,{scope,from,nestedOnly});
 if(event.defaultPrevented||!beside)return;
 const target=externalLink(event,window.location.origin,nestedOnly);
 if(!target)return;
 const current=()=>scope===recentSessionForMountedView();
 if(current()&&openBeside(window,target.url,target.link,current))event.preventDefault();
}

type DockTabProps=ComponentProps<typeof WorkspaceDockTab>;

function MoreDockTab({deferRead,todayReady,...props}:DockTabProps&{deferRead:boolean;todayReady:boolean}){
 const [backgroundReady,setBackgroundReady]=useState(false);
 useEffect(()=>{
  if(!deferRead||!todayReady||backgroundReady)return;
  // The badge is secondary to the live Today boot. Opening More reads immediately.
  const timer=window.setTimeout(()=>setBackgroundReady(true),5_000);
  return()=>window.clearTimeout(timer);
 },[backgroundReady,deferRead,todayReady]);
 const {total}=useNavigationAttention(!deferRead||backgroundReady);
 return <WorkspaceDockTab {...props} attention={total}/>;
}

function ordinaryLinkClick(event:MouseEvent){
 return !event.defaultPrevented&&event.button===0&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey;
}

function NativeBrowserDockTab({tab,scope,lastTab,newTab}:{
 tab:DockTabProps;scope:string;lastTab:()=>void;newTab?:()=>void;
}){
 const location=useLocation(),visit=useRef<object|null>(null);
 useLayoutEffect(()=>{
  visit.current={};
  return()=>{visit.current=null;};
 },[location.key]);
 const enabled=scope===recentSession();
 const active=useQuery({queryKey:['workspace-browser-session',scope],enabled,
  queryFn:()=>activeBrowserUntil(scope),refetchInterval:5_000});
 const now=useNow(enabled&&active.data?1_000:null);
 const choices:DockShortcut[]=[];
 if(newTab)choices.push({label:'New tab',onChoose:newTab});
 choices.push({label:'Last tab',onChoose:lastTab});
 if(enabled&&(active.data??0)>now)choices.push({label:'Watch Claude',onChoose:()=>{
  const openedFrom=visit.current;
  if(!openedFrom)return;
  void activeBrowserUntil(scope).then(until=>{
   if(scope!==recentSession()||visit.current!==openedFrom)return;
   if(until>Date.now())lastTab();
   else {void active.refetch();toast('No Claude session is active.');}
  });
 }});
 return <WorkspaceDockTab {...tab} choices={choices} onActivate={event=>{
  if(!ordinaryLinkClick(event))return;
  event.preventDefault();
  lastTab();
 }}/>;
}

type Props={children:ReactNode;immersive?:boolean;capture?:boolean;openUniversalBar?:ComponentProps<typeof UniversalBarProvider>['onOpen']};

/** Wraps every v7 route except the kit. Immersive screens provide their own navigation and actions. */
export default function V7Shell({children,immersive=false,capture=true,openUniversalBar}:Props){
 const uiBeta=useSurfaceBeta(),osNavigation=useOsNavigation();
 const v8=isFlagOn('v8Look'),beside=popOutEnabled();
 const v8Navigation=v8WorkspaceNavigationEnabled();
 const moneyEnabled=isFlagOn('money');
 const v12=v12On(),line=lineOn();
 const queries=useQueryClient();
 useEffect(()=>startOutbox(line,()=>import('../../data/outbox'),()=>{
   for(const key of ['line-waiting','home','tasks','calendar','study-entries','parked-thoughts','quick-captures'])
     void queries.invalidateQueries({queryKey:[key]});
 }),[line,queries]);
 // V12: the bottom navigation and rails are Today, Study, Calendar, Life, Progress (spec section 8).
 const dataRouter=useContext(UNSAFE_DataRouterContext);
 // Part G supplies /study; isolated phase-one builds still have /review.
 const studyLanding=dataRouter&&matchRoutes(dataRouter.router.routes,'/study')?.some(match=>match.route.path==='/study'||match.route.path==='study');
 const destinations=line?lineTabs:v12?(studyLanding?v12LandingTabs:optionA):osNavigation==='B'?(v8Navigation?(moneyEnabled?optionBV8:optionBV8MoneyOff):(moneyEnabled?optionBV7:optionBV7MoneyOff)):osNavigation==='A'?optionA:readerEnabled()?readerTabs:classicTabs;
 const location=useLocation(),navigate=useNavigate(),navigation=useNavigationType(),home=useHome();
 const universalSearch=isFlagOn('universalSearch');
 const browserDestination=!universalSearch&&v8Navigation&&!!matchPath(browserPath,location.pathname);
 const nativeBrowser=!immersive&&v8Navigation&&(line||osNavigation==='B')&&isFlagOn('browserLinks')&&browserLastTabAvailable();
 const searchLocation=useRef(location.pathname+location.search);
 searchLocation.current=location.pathname+location.search;
 const compactToday=location.pathname==='/'&&isFlagOn('life')&&getMode()!=='demo';
 const {entry}=useActiveFocus(compactToday&&home.data?.todayWorkspace!==null);
 useRouteGround(location.pathname,location.search);
 const beta=uiBeta,foundations=uiBeta,screens=uiBeta,baseMotion=uiBeta;
 const intent=useRouteIntent(baseMotion),warm=useRef(intent.warm);
 warm.current=intent.warm;
 useEffect(()=>{
  if(!baseMotion)return;
  const pendingDestinations=destinations.map(tab=>tab.to);
  let cancel=()=>{};
  function next(){
   const to=pendingDestinations.shift();
   if(to)cancel=afterPaintOnIdle(()=>{warm.current(to,beta&&!compactToday);next();});
  }
  next();
  return()=>cancel();
 },[baseMotion,beta,destinations,compactToday]);
 const progressOpen=osNavigation==='B'&&location.pathname==='/insights';
 useEffect(()=>{
  if(!baseMotion||!progressOpen)return;
  // Progress moved into More. Warm its default range when the screen opens.
  return afterPaintOnIdle(()=>warm.current('/insights'));
 },[baseMotion,progressOpen]);
 useFocusChangeListener(compactToday);
 // Ready together with the shell on a normal start; the lazy copy covers a Beta switch on an open page.
 const [LineFrame]=useState(()=>lineFrameChunk.peek()?.default??LazyLineFrame);
 const shell=useRef<HTMLDivElement>(null),routeTrigger=useRef<HTMLAnchorElement|null>(null);
 useMiniBrowserLayout(shell);
 const routePending=useRef<RoutePendingHandle>(null);
 const signature=!!useActiveRouteSignature();
 const presentation=useRoutePresentation(shell,location.pathname,location.key,navigation,baseMotion,signature);
 const {announcement,remember,prepareKeyboardNavigation}=useRouteLinkFocus(shell,location.pathname,location.key,navigation,baseMotion);
 const [searching,setSearching]=useState<SearchVisit|null>(null),[shortcuts,setShortcuts]=useState(false);
 const [newTabUnsupported,setNewTabUnsupported]=useState(false);
 const key=location.pathname+location.search+'\n'+location.key;
 const searchBack=useRef(new Map<string,SearchVisit>()),previousKey=useRef(key);
 const navigationScope=useSyncExternalStore(subscribeRecentSession,recentSession,recentSession);
 const mountedScope=recentSessionForMountedView();
 // ReadyGate remounts the shell for each owner. Until that happens, old route DOM belongs only to the original session.
 const recordingScope=useRef(mountedScope).current;
 useLayoutEffect(()=>{searchBack.current.clear();setSearching(null);},[navigationScope]);
 const wide=useMinWidth(v8?900:700);
 const keyboardWide=useMinWidth(700);
 const tabbar=useRef<HTMLElement>(null),labelsFit=useTabLabelsFit(tabbar,wide||v8||osNavigation==='B',!immersive,Boolean(entry),capture,osNavigation);
 const browserOpening=useRef(false),browserVisit=useRef<object|null>(null);
 useLayoutEffect(()=>{
  if(!nativeBrowser)return;
  browserVisit.current={};
  return()=>{browserVisit.current=null;};
 },[location.key,nativeBrowser]);
 const launchBrowserTab=useCallback((newTab:boolean)=>{
  const openedFrom=browserVisit.current;
  if(browserOpening.current||!openedFrom||recordingScope!==recentSessionForMountedView())return;
  browserOpening.current=true;
  if(uiBeta)haptic('select');
  const opened=newTab?openBrowserNewTab():openBrowser();
  void opened.then(result=>{
   if(recordingScope!==recentSessionForMountedView())return;
   if(newTab&&result==='unsupported')setNewTabUnsupported(true);
   if(browserVisit.current!==openedFrom)return;
   if(result==='unsupported'){
    if(!newTab){void navigate(browserPath);return;}
    toast('New tabs are unavailable in this version of Lemma Browser.');
   }
   else if(result==='tab_limit')toast('All browser tabs are in use. Close a tab and try again.');
   else if(result==='failed')toast('Could not open Lemma’s browser. Try again.',{tone:'danger'});
  }).finally(()=>{browserOpening.current=false;});
 },[navigate,recordingScope,uiBeta]);
 const lastBrowserTab=useCallback(()=>launchBrowserTab(false),[launchBrowserTab]);
 const newBrowserTab=!newTabUnsupported&&nativeBrowser&&browserNewTabAvailable()?()=>launchBrowserTab(true):undefined;
 const indicateTab=useCallback((path:string)=>{
  if(uiBeta&&path!==location.pathname)haptic('select');
  if(!baseMotion)return;
  updatePendingTab(tabbar.current,destinations.findIndex(tab=>tab.to===path),destinations.some(tab=>tab.to===location.pathname)&&path!==location.pathname);
 },[baseMotion,destinations,location.pathname,uiBeta]);
 useLayoutEffect(()=>{updatePendingTab(tabbar.current,-1,false);},[baseMotion,location.key]);
 // A subject colour chosen in Settings redraws every screen in that colour (PLAN §6.14).
 const colours=useSubjectColours(compactToday&&home.data?.todayWorkspace!==null ? home.data?.todayWorkspace?.subjects ?? emptySubjects : undefined);
 // PLAN §6.15: a new owner (no paths, first run neither finished nor skipped) starts on the first-run steps, once.
 const settings=useSettings();
 useLayoutEffect(()=>{
  if(!isFlagOn('v7Room')||navigationScope!==recordingScope)return;
  const path=location.pathname,to=path+location.search;
  const scope=recordingScope;
  if(/^\/p\/[^/]+(?:\/cp\/[^/]+)?\/tutor$/.test(path))return;
  const group=path.startsWith('/p/')?(path.includes('/cp/')?'Checkpoints':'Paths'):path.startsWith('/cards/')?'Cards':path.startsWith('/s/')?'Sessions':null;
  if(!group)return;
  const root=shell.current;
  if(!root)return;
  let lastTitle='';
  const record=()=>{
   const main=root.querySelector('main'),title=main?.querySelector('h1')?.textContent?.trim();
   if(!title||['Path','Card','Checkpoint','Loading…'].includes(title))return;
   const project=home.data?.projects.find(item=>path==='/p/'+item.slug);
   const next=project?.title??title;
   if(next===lastTitle)return;
   lastTitle=next;
   rememberRoomItem({id:to,group,title:next,to},scope);
  };
  record();const observer=new MutationObserver(record);observer.observe(root,{childList:true,subtree:true});
  return()=>observer.disconnect();
 },[location.pathname,location.search,home.data,navigationScope,recordingScope]);
 // A1: Reduce effects follows the account (set on another device) once settings load; the device copy applied at start.
 const reduceEffects=settings.data?.ui?.reduceEffects;
 const appearanceMode=settings.data?.ui?.mode,colourFamily=settings.data?.ui?.family;
 useEffect(()=>{
  if(getMode()==='demo'||!appearanceMode)return;
  applyAppearance({mode:appearanceMode,family:colourFamily??'warm'});
 },[appearanceMode,colourFamily]);
 // AW6: haptic() follows Lemma's Haptics switch everywhere in v7.
 useHapticsSetting();
 useLifeWorkspaceDeviceCommands();
 useEffect(()=>{if(typeof reduceEffects==='boolean')applyReduceEffects(reduceEffects);},[reduceEffects]);
 useEffect(()=>{
  if(location.pathname!=='/'||!settings.data||!home.data||uiBeta||v8)return;
  if(needsWelcome(settings.data.ui,home.data.projects.filter(project=>!project.system).length))navigate('/welcome',{replace:true});
 },[location.pathname,settings.data,home.data,navigate,uiBeta,v8]);
 // Restore only on return to the source history entry, never on an ordinary link to the same URL.
 useLayoutEffect(()=>{
  if(previousKey.current===key)return;
  previousKey.current=key;
  const visit=navigation==='POP'?searchBack.current.get(key):undefined;
  searchBack.current.delete(key);
  setSearching(visit?.scope===navigationScope?visit:null);
 },[key,navigation,navigationScope]);
 useEffect(()=>{
  const open=(event:Event)=>{
   const detail=(event as CustomEvent<HTMLElement|{query:string}>).detail;
   const preset=isFlagOn('universalSearch')&&detail&&!(detail instanceof HTMLElement)&&typeof detail.query==='string'?detail.query:undefined;
   const trigger=detail instanceof HTMLElement?detail:undefined;
   const candidate=trigger??document.activeElement;
   const opener=candidate instanceof HTMLElement?candidate:null;
   const moneyOnly=Boolean(opener?.hasAttribute('data-money-search'))||(!trigger&&/^\/money(?:\/|$)/.test(location.pathname));
   if(lineOn()&&openBar(detail&&!(detail instanceof HTMLElement)&&typeof detail.query==='string'?detail.query:undefined,moneyOnly))return;
   setSearching(current=>preset!==undefined?{key,scope:navigationScope,opener,moneyOnly:false,initial:{query:preset,activeId:null,expanded:[]}}:
    current?.key===key&&current.scope===navigationScope?current:{key,scope:navigationScope,opener,moneyOnly});
  };
  window.addEventListener('v7:search',open);return()=>window.removeEventListener('v7:search',open);
 },[key,location.pathname,navigationScope]);
 useLemmaBarShortcut();
 function searchOpener(){
  const opener=searching?.opener;
  if(opener?.isConnected&&opener!==document.body&&opener.getClientRects().length>0)return opener;
  return [...document.querySelectorAll<HTMLElement>(searchOpeners)].find(candidate=>candidate.getClientRects().length>0)??null;
 }
 useEffect(()=>{
  if(!location.state?.v7SearchFocus||location.state.v7SearchDestination||navigation==='POP')return;
  const root=shell.current;
  if(!root)return;
  let frame=0;
  const observer=new MutationObserver(schedule);
  function focus(){
   if(!root||hasOpenLayer())return;
   const heading=root.querySelector<HTMLElement>('main h1');
   if(!heading||heading.getClientRects().length===0||heading.closest('[data-loading-surface],[data-route-fallback]'))return;
   observer.disconnect();
   markReadingAnchor(heading);
   restoreLayerFocus(heading);
  }
  function schedule(){cancelAnimationFrame(frame);frame=requestAnimationFrame(focus);}
  observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['open','inert']});
  schedule();
  return()=>{observer.disconnect();cancelAnimationFrame(frame);};
 },[location.key,location.state,navigation]);
 function pickSearchItem(item:SearchItem,initial:SearchSnapshot,state?:Record<string,unknown>){
  if(!searching||searching.scope!==recentSession())return;
  const back=searchBack.current;
  back.delete(key);
  back.set(key,{...searching,initial});
  if(back.size>8){const oldest=back.keys().next().value;if(oldest)back.delete(oldest);}
  setSearching(null);
  intent.warm(item.to);
  navigate(item.to,{state:{...state,v7SearchFocus:true,v7SearchDestination:item.group==='Settings'}});
 }
 const openUniversalFallback:NonNullable<ComponentProps<typeof UniversalBarProvider>['fallbackOpen']>=({kind,query},opener)=>{
  const openSheet=()=>setSearching(current=>current?.key===key&&current.scope===navigationScope?current:{
   key,scope:navigationScope,opener,initial:query?{query,activeId:null,expanded:[]}:undefined,
  });
  if(v8&&kind==='search'&&opener.closest('[data-today-lemma-bar]'))openTodayLemmaBar(opener,openSheet);
  else openSheet();
 };
 // A route outside the five destinations (Inbox, Settings) highlights none of them; the Library link shows where you are.
 const due=home.data?.due??0,active=destinations.findIndex(tab=>tab.match(location.pathname));
 useEffect(()=>{
  const keys=(event:KeyboardEvent)=>{
   if(event.target instanceof HTMLElement&&event.target.closest('input,textarea,select,[contenteditable],dialog'))return;
   if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){
    event.preventDefault();
    if(v8&&openUniversalBar){
     const trigger=Array.from(shell.current?.querySelectorAll<HTMLButtonElement>('.v8-universal-bar')??[])
      .find(button=>button.getClientRects().length>0);
     if(trigger){openUniversalBar({kind:'search'},trigger);return;}
    }
    if(/^\/money(?:\/|$)/.test(location.pathname)){
     shell.current?.querySelector<HTMLButtonElement>('main [data-money-search]')?.click();
    }else window.dispatchEvent(new CustomEvent('v7:search'));
    return;
   }
   if(!immersive&&capture&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&event.key.toLowerCase()==='n'&&/^\/money(?:\/|$)/.test(location.pathname)&&isFlagOn('money')){
    if(event.isComposing||event.defaultPrevented||hasOpenLayer())return;
    event.preventDefault();window.dispatchEvent(new Event('v7:capture'));return;
   }
   if(!immersive&&lineOn()&&event.key==='/'&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&
     !event.isComposing&&!event.defaultPrevented&&!hasOpenLayer()&&openBar('/')){
    event.preventDefault();return;
   }
   if(!keyboardWide)return;
   if(event.ctrlKey||event.metaKey||event.altKey)return;
   if(event.key==='?'){event.preventDefault();setShortcuts(true);}
   else if(!immersive&&/^[1-6]$/.test(event.key)&&destinations[Number(event.key)-1]){
    if(event.defaultPrevented||(v8Navigation&&hasOpenLayer()))return;
    event.preventDefault();
    const {to}=destinations[Number(event.key)-1];
    if(nativeBrowser&&to===browserPath){lastBrowserTab();return;}
    prepareKeyboardNavigation();indicateTab(to);warm.current(to);navigate(to);
   }
   else if(!immersive&&event.key.toLowerCase()==='n'&&capture){event.preventDefault();window.dispatchEvent(new Event('v7:capture'));}
   else if(!immersive&&event.key.toLowerCase()==='f'){event.preventDefault();navigate(entry?'/focus':'/?quick=1');}
  };
  window.addEventListener('keydown',keys);return()=>window.removeEventListener('keydown',keys);
 },[keyboardWide,immersive,capture,navigate,entry,prepareKeyboardNavigation,indicateTab,location.pathname,destinations,v8,openUniversalBar,v8Navigation,nativeBrowser,lastBrowserTab]);
 function warmSearch(target:EventTarget|null){if(target instanceof Element&&target.closest(searchOpeners))searchModule.warm();}
 const tabs=<nav ref={tabbar} aria-label="Main navigation" className={v8?'v7-tabbar v8-shell-nav':'v7-tabbar'}
  data-os-navigation={osNavigation??undefined} data-labels={v8||osNavigation==='B'?undefined:labelsFit?'all':'selected'}
  style={{'--v7-tab-index':Math.max(0,active),'--v7-tab-count':destinations.length} as CSSProperties}>
  {!v8&&active>=0&&<span className="v7-tab-pill" aria-hidden="true"/>}
  {destinations.map(({to,label,Icon},index)=>{
   const tab:DockTabProps={to,label,Icon,v8,active:index===active,named:Boolean(osNavigation),
    hint:screens?String(index+1):undefined,keyShortcut:screens&&keyboardWide?String(index+1):undefined,
    due:label==='Review'||label==='Study'?due:0};
   if(v8Navigation&&label==='More')return <MoreDockTab key={label} {...tab}
    deferRead={compactToday} todayReady={home.isSuccess&&!home.isFetching}/>;
   if(nativeBrowser&&label==='Browser')return <NativeBrowserDockTab key={label} tab={tab}
    scope={recordingScope} lastTab={lastBrowserTab}
    newTab={newBrowserTab}/>;
   const choices=!v8Navigation?undefined:label==='Study'?studyDockShortcuts(navigate):
    label==='Money'&&isFlagOn('money')?moneyDockShortcuts(navigate):undefined;
   return <WorkspaceDockTab key={label} {...tab} choices={choices}/>;
  })}
 </nav>;
 const task=/^\/(?:life\/[^/]+|projects\/new|tasks|calendar|log|proposals|practice)\/?$/.test(location.pathname);
 return <UniversalBarProvider onOpen={v8?openUniversalBar:undefined} fallbackOpen={openUniversalFallback}><SnackbarProvider enabled={v8}>
 <div ref={shell} className="v7-shell" data-v8-task={v8&&task?'':undefined} data-surface-role={immersive?'S7':'S0'} data-immersive={immersive?'true':'false'} onClick={event=>openWorkspaceBrowserLink(event,recordingScope,location.pathname,beside)} onPointerOverCapture={event=>{if(event.pointerType==='mouse'){intent.warmLink(event.target,false);warmSearch(event.target);}}}
  onPointerDownCapture={event=>{if(event.button===0){intent.warmLink(event.target);warmSearch(event.target);}}}
  onFocusCapture={event=>{intent.warmLink(event.target);warmSearch(event.target);}} onClickCapture={event=>{
   const moneySearch=event.target instanceof Element?event.target.closest<HTMLElement>('[data-money-search]'):null;
   if(isFlagOn('universalSearch')&&moneySearch){
    event.preventDefault();event.stopPropagation();
    window.dispatchEvent(new CustomEvent('v7:search',{detail:moneySearch}));
    return;
   }
   openWorkspaceBrowserLink(event,recordingScope,location.pathname,beside,true);
   if(event.defaultPrevented)return;
   const tab=event.target instanceof Element?event.target.closest('.v7-tab'):null;
   if(tab?.hasAttribute('data-dock-held')&&event.detail>0)return;
   if(tab?.hasAttribute('data-dock-native')&&ordinaryLinkClick(event))return;
   const link=remember(event);
   if(link)routePending.current?.preview(link.hash.slice(1).split(/[?#]/,1)[0]);
   const previous=routeTrigger.current;
   if(previous)delete previous.dataset.routeDestination;
   routeTrigger.current=link??null;
   if(link?.classList.contains('v7-tab'))indicateTab(link.hash.slice(1));
   else if(link && dataRouter && link.hash!==window.location.hash){
    // The activated control can acknowledge the click before loading or mounting the destination.
    link.dataset.routeDestination='';
    requestAnimationFrame(()=>{
     if(dataRouter.router.state.navigation.state==='idle'&&routeTrigger.current===link){
      delete link.dataset.routeDestination;routeTrigger.current=null;
     }
    });
   }
  }}
  data-session={entry?'true':'false'} data-route-motion={presentation.motion}
  data-route-alternate={presentation.alternate&&presentation.motion?'':undefined} data-travel={presentation.travel}>
  <BootReady/>
  <MiniBrowserPrompt/>
  <OfflineBanner/>
  {beside&&<IPadLinkHint/>}
  {location.pathname==='/settings'&&<OfflineSetupNotice/>}
  {baseMotion&&<div ref={announcement} className="v7-sr-only" aria-live="polite"/>}
  {dataRouter&&<><LayerBack/>{baseMotion&&<RoutePending ref={routePending} shell={shell} trigger={routeTrigger} tabs={destinations} immediate={foundations}/>}</>}
  <Fragment key={colours}>{children}</Fragment>
  {searching?.key===key&&searching.scope===navigationScope&&<SearchOverlay key={key} title={universalSearch?'Lemma bar':searching.moneyOnly?'Search Money':'Search'} full className={'v7-search-dialog'+(universalSearch?' lemma-bar-dialog':'')}
   onClose={()=>setSearching(null)} returnTarget={searchOpener} source={searchModule} onNavigate={navigate} getLocation={()=>searchLocation.current}
   bodyProps={{onPick:pickSearchItem,initial:searching.initial,moneyOnly:searching.moneyOnly,browserDestination}}/>}
  {line&&<Suspense fallback={null}><LazyLineSync/></Suspense>}
  {!immersive&&line&&<Suspense fallback={null}><LineFrame openWeb={nativeBrowser?lastBrowserTab:undefined}
   capture={capture?<Capture key={mountedScope} v8 v12 line/>:undefined} session={entry?<SessionRow entry={entry}/>:undefined}/></Suspense>}
  {!immersive&&v12&&!line&&<V12Navigation destinations={destinations} due={home.data?.due??0}
   capture={capture?<Capture key={mountedScope} v8 v12/>:undefined} session={entry?<SessionRow entry={entry}/>:undefined}/>}
  {!immersive&&!v12&&<Dock className={v8?`v7-dock v8-shell-dock ${wide?'v8-shell-shared-rail':'v8-shell-mobile v8-shell-fixed'}`:'v7-dock'} navigation
   workspaceNavigation={Boolean(osNavigation)} v8={v8?{rail:wide,routeKey:location.key}:undefined} role="complementary" aria-label="App controls">
   <div className="v7-rail-head"><Link to="/" className={v8?'v7-rail-brand v8-shell-brand':'v7-rail-brand'} aria-label="Lemma home"><EllMark size={22}/><span>Lemma</span></Link>
    {v8?<UniversalBarSlot placeholder="Search" command="⌘ K"/>:<button type="button" data-v7-search-opener="" onClick={openSearch} aria-keyshortcuts={screens?'Control+K Meta+K':undefined}><Search aria-hidden="true"/><span>Search</span>{screens?<ShortcutHint keys="⌘ / Ctrl K"/>:<kbd>⌘ / Ctrl K</kbd>}</button>}</div>
   <div className={v8?'v7-dock-row v8-shell-rail-content':'v7-dock-row'}>
   {v8?<div className="v8-shell-tab-scroll">{tabs}{!wide&&<ScrollTabEdges nav={tabbar} label="main navigation" outside/>}</div>:tabs}
   {entry&&<SessionRow entry={entry}/>}
   {capture&&<Capture key={mountedScope} v8={v8}/>}
   </div>
   <LibraryNav life={Boolean(osNavigation)} route={location.pathname+location.search} pending={home.data?.pendingProposals??0}/>
   <Link className="v7-rail-settings" to="/settings" data-v7-state="row"><Settings aria-hidden="true"/><span>Settings</span></Link>
  </Dock>}
  {/* OS-L48 mounts the mini-browser chip and bubble here. The empty slot takes no layout space. */}
  {v8&&<div className="v8-shell-mini-browser-slot"/>}
  <Sheet open={shortcuts} onClose={()=>setShortcuts(false)} title="Keyboard shortcuts" footer={<Button variant="primary" onClick={()=>setShortcuts(false)}>Done</Button>}>
   <dl className="v7-shortcuts">{[['⌘ / Ctrl K','Search'],...(line?[[ '/', 'Go to a place' ]]:[]),['N','Capture'],['1–'+destinations.length,'Switch destinations'],['F','Start or return to focus'],['Space','Pause focus / reveal answer'],['1–4','Grade an answer'],['U','Undo last answer'],['Esc','Close the top layer'],['?','Show shortcuts']].map(([key,label])=><div key={key}><dt><kbd>{key}</kbd></dt><dd>{label}</dd></div>)}</dl>
  </Sheet>
 </div>
 {v8&&/^\/(?:life|money)(?:\/|$)/.test(location.pathname)&&<PageTabEdges shell={shell}/>}
 </SnackbarProvider></UniversalBarProvider>;
}

function LayerBack(){
 const blocker=useBlocker(({historyAction,currentLocation,nextLocation})=>{
  if(historyAction!=='POP'||!hasOpenLayer())return false;
  const leaving=currentLocation.pathname!==nextLocation.pathname||currentLocation.search!==nextLocation.search;
  return !leaving||!topLayerOwnsHistory();
 });
 useEffect(()=>{
  if(blocker.state!=='blocked')return;
  blocker.reset();
  dismissTopLayer('back');
 },[blocker]);
 return null;
}

export {HubHeader,DetailHeader,ImmersiveHeader} from './PageHeaders';
