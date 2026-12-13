import {useSurfaceBeta} from '../surfaceBeta';
import {Children,isValidElement,useEffect,useRef,useState,type MouseEvent,type ReactNode,type RefObject} from 'react';
import {Link,useLocation,useNavigate} from 'react-router';
import {ChevronLeft,Inbox,Search,Settings,IndianRupee} from 'lucide-react';
import {useHome} from '../../data/hooks';
import {isFlagOn} from '../../flags';
import {useDevicePrefValue} from '../../platform/useDevicePref';
import {IconButton} from '../../ui/v7/Controls';
import {ShortcutHint} from '../../ui/KeyHints';
import {EllMark} from '../../ui/v7/marks';
import {SyncMark} from '../../ui/v7/SyncMark';
import {useDetailBack} from './useDetailBack';
import {StudyTabs} from './StudyTabs';
import './shellAppearance';
import {BarSlot,V12Bar} from '../../ui/v12/AppBar';
import {v12On} from '../../ui/v12/flag';
import {useHubTrailing} from '../../ui/v12/HubActions';

export const openSearch=(event:MouseEvent<HTMLButtonElement>)=>window.dispatchEvent(new CustomEvent('v7:search',{detail:event.currentTarget}));

/** A. Hub header. Today: the date and page actions, then the greeting in Display 44 (the one Display per page). Other hubs: the
 *  title in Title 32 shares the row with the actions, so content starts higher (CD1). The Inbox count shows on every hub;
 *  Settings only on Today (SH4). */
export function HubHeader({title,date,settings=false,inbox=true,display=false,control,titleControl,children,headingRef,titleFollowsTab=true,extraAction}:{title:string;date?:string;settings?:boolean;inbox?:boolean;display?:boolean;
 headingRef?:RefObject<HTMLHeadingElement|null>;
 /** N161: one compact control beside the title (Calendar's view menu on a phone). */
 control?:ReactNode;titleControl?:ReactNode;children?:ReactNode;titleFollowsTab?:boolean;extraAction?:ReactNode}){
 // V12: the hub tier names the hub (never the selected tab) and carries exactly Search, Inbox and More.
 if(v12On()&&!display)return <V12HubHeader title={title} inbox={inbox} headingRef={headingRef} control={control} titleControl={titleControl} extraAction={extraAction}>{children}</V12HubHeader>;
 return <V7HubHeader {...{title,date,settings,inbox,display,control,titleControl,children,headingRef,titleFollowsTab,extraAction}}/>;
}
function V12HubHeader({title,inbox,headingRef,control,titleControl,extraAction,children}:{title:string;inbox:boolean;headingRef?:RefObject<HTMLHeadingElement|null>;control?:ReactNode;titleControl?:ReactNode;extraAction?:ReactNode;children?:ReactNode}){
 const {pathname,search}=useLocation();
 const navigate=useNavigate();
 const standard=useHubTrailing({inbox});
 // A page's own "⋯" menu takes More's slot, so the bar never carries more than Search, Inbox and one menu.
 const trailing=extraAction?[...standard.slice(0,-1),<span key="page-more" className="v12-more">{extraAction}</span>]:standard;
 const below=control||titleControl;
 const progressDetail=pathname==='/log'?'Time log':pathname==='/insights'&&new URLSearchParams(search).get('tab')==='learning'?'Learning':undefined;
 if(progressDetail)return <>
  <V12Bar tier="detail" title={progressDetail} sub="Progress" onBack={()=>{void navigate('/insights');}} trailing={extraAction?[extraAction]:[]}/>
  {below&&<div className="v12-rescued">{titleControl}{control}</div>}
 </>;
 return <>
  <V12Bar tier="hub" title={hubName(children)??v12HubName(pathname)??title} trailing={trailing} headingRef={headingRef}/>
  {children&&<div className="v7-hub-extra v12-hub-extra">{children}</div>}
  {below&&<div className="v12-rescued">{titleControl}{control}</div>}
 </>;
}
/** V12 · the hub a route belongs to, by the bottom navigation's own rules (Today, Study, Calendar, Life, Progress): a hub
 *  bar names the hub, never the section (Paths, Cards and Atlas sit under "Study"). */
export function v12HubName(path:string):string|undefined{
 if(path==='/')return 'Today';
 if(/^\/(?:study|projects|p|s|cards|atlas|review|practice|pad)(?:\/|$)/.test(path))return 'Study';
 if(/^\/(?:calendar|tasks)(?:\/|$)/.test(path))return 'Calendar';
 if(/^\/(?:life|money)(?:\/|$)/.test(path))return 'Life';
 if(/^\/(?:insights|log)(?:\/|$)/.test(path))return 'Progress';
}
/** "Study" over the Study tabs, "Calendar" over Schedule · Tasks, "Progress" over its sections: the bar names the hub
 *  and the tab names the section (placement rule 3). */
export function hubName(nodes:ReactNode):string|undefined{
 for(const node of Children.toArray(nodes)){
  if(!isValidElement<{children?:ReactNode;className?:string;'aria-label'?:string}>(node))continue;
  if(node.type===StudyTabs)return 'Study';
  const label=node.props['aria-label'];
  if(typeof node.props.className==='string'&&node.props.className.includes('v7-hub-tabs')&&label){
   const hub=/^(Study|Calendar|Progress|Review) sections$/.exec(label)?.[1];
   if(hub)return hub==='Review'?'Study':hub;
  }
  const nested=hubName(node.props.children);if(nested)return nested;
 }
}
function V7HubHeader({title,date,settings=false,inbox=true,display=false,control,titleControl,children,headingRef,titleFollowsTab=true,extraAction}:{title:string;date?:string;settings?:boolean;inbox?:boolean;display?:boolean;
 headingRef?:RefObject<HTMLHeadingElement|null>;control?:ReactNode;titleControl?:ReactNode;children?:ReactNode;titleFollowsTab?:boolean;extraAction?:ReactNode}){
 const uiBeta=useSurfaceBeta();
 const findSelected=(nodes:ReactNode):string|undefined=>{
  for(const node of Children.toArray(nodes)){
   if(!isValidElement<{children?:ReactNode;'aria-current'?:string}>(node))continue;
   if(node.props['aria-current']==='page'&&typeof node.props.children==='string')return node.props.children;
   const nested=findSelected(node.props.children);if(nested)return nested;
  }
 };
 if(isFlagOn('v7Room')&&!display&&titleFollowsTab)title=findSelected(children)??title;
 const pending=useHome().data?.pendingProposals??0,screens=uiBeta;
 // N157 · AW3: the app's daily check found a newer APK (only the Android app writes this).
 const update=useDevicePrefValue<number|null>('updateAvailable',null);
 // CD1: on hubs other than Today the title row is a sticky solid bar whose Title 32 shrinks to Subhead 20 once the page
 // scrolls, so content gets the room back (the tabs and controls below scroll away).
 const [collapsed,setCollapsed]=useState(false);
 useEffect(()=>{
  if(display)return;
  const onScroll=()=>setCollapsed(previous=>previous?window.scrollY>=8:window.scrollY>32);
  onScroll();window.addEventListener('scroll',onScroll,{passive:true});return()=>window.removeEventListener('scroll',onScroll);
 },[display]);
 const actions=<nav aria-label="Page actions" className="v7-page-actions">
    <button type="button" aria-label="Search" title={screens?undefined:'Search'} aria-haspopup="dialog" aria-keyshortcuts={screens?'Control+K Meta+K':undefined} data-v7-search-opener="" onClick={openSearch}><Search aria-hidden="true"/>{screens&&<ShortcutHint keys="⌘ / Ctrl K"/>}</button>
    {inbox&&<Link to="/proposals" aria-label={'Inbox'+(pending?', '+pending+' pending':'')} title="Inbox"><Inbox aria-hidden="true"/>{pending>0&&<span className="v7-count-badge" aria-hidden="true">{pending>99?'99+':pending}</span>}</Link>}
    {settings&&<Link to="/settings" aria-label={update!==null?'Settings, a newer version is available':'Settings'} title="Settings"><Settings aria-hidden="true"/>{update!==null&&<span className="v7-update-dot" aria-hidden="true"/>}</Link>}
    {/* N302 (Owner): with the + menu, Money opens from there and no longer crowds Today's header. */}
    {display&&isFlagOn('money')&&!isFlagOn('captureMenu')&&<Link to="/money" aria-label="Money" title="Money"><IndianRupee aria-hidden="true"/></Link>}
    {extraAction}
   </nav>;
 if(!display)return <>
  <header data-surface-role="S1" className="v7-hub-bar" data-collapsed={collapsed?'true':'false'}><div className="v7-hub-row"><h1 ref={headingRef} tabIndex={headingRef?-1:undefined} className={titleControl?"v7-sr-only":"v7-hub-title"}><span>{title}</span></h1>{titleControl}{control&&<div className="v7-hub-control">{control}</div>}{actions}</div></header>
  {children&&<div className="v7-hub-extra">{children}</div>}
 </>;
 return <header data-surface-role="S1" className="v7-hub-header" data-display="true">
  <div className="v7-hub-row">
   {date?<p className="v7-hub-date"><SyncMark><span className="v7-hub-mark" aria-hidden="true"><EllMark size={18}/></span></SyncMark><span>{date}</span></p>:<span/>}
   {actions}
  </div>
  <h1 className="v7-hub-title v7-display">{title}</h1>
  {children}
 </header>;
}
/** V12 · the parent line a detail bar shows under its title (assets-v12 frames, spec section 6): the place its Back
 *  returns to. A page passes its own (a path's title over a checkpoint); otherwise it follows the fallback route. */
export function v12ParentFor(back:string|undefined):string|undefined{
 if(!back)return undefined;
 const path=back.split(/[?#]/)[0];
 if(/^\/projects\/?$/.test(path))return 'Paths';
 if(/^\/cards\/?$/.test(path))return 'Cards';
 if(/^\/(?:study|review|practice|atlas)\/?$/.test(path))return 'Study';
 if(/^\/proposals\/?$/.test(path))return 'Inbox';
 if(/^\/settings\/?$/.test(path))return 'Settings';
 if(/^\/more\/?$/.test(path))return 'More';
 if(/^\/(?:calendar|tasks)(?:\/|$)/.test(path))return 'Calendar';
 if(/^\/life\/?$/.test(path))return 'Life';
 if(/^\/money\/?$/.test(path))return 'Money';
 if(/^\/insights\/?$/.test(path))return 'Progress';
 return undefined;
}
/** V12 · a detail bar's Back names where it goes when the bar has a parent line ("Back to Paths"), as the frames do. */
export const v12BackLabel=(parent?:ReactNode)=>typeof parent==='string'&&parent.trim()?'Back to '+parent.trim():'Back';
/** B. Detail header: a sticky glass bar with Back, a short title and one action. */
export function DetailHeader({title,back,action,extraAction,compact,focus,step,parent}:{title:string;back?:string;action?:ReactNode;extraAction?:ReactNode;
 /** V12: a focus screen (tutor): Close, a centred title and step line, at most one action. */
 focus?:boolean;step?:ReactNode;
 /** V12: the parent line under the title. Default: named after `back` (v12ParentFor); `null` shows none. */
 parent?:string|null;
 /** R2 · F11: shown beside the bar title once the page's large title has scrolled away (an emblem thumbnail, a progress ring). */
 compact?:ReactNode}){
 const goBack=useDetailBack(back),location=useLocation(),ref=useRef<HTMLElement>(null);
 // R1 · F18: the small bar title stays hidden while the page's own large title is on screen, so a title is never shown
 // twice; it appears once the large title scrolls under the bar. Pages without a visible H1 always show it.
 const [pageTitleVisible,setPageTitleVisible]=useState(false);
 useEffect(()=>{
  const header=ref.current,heading=header?.parentElement?.querySelector<HTMLElement>('h1:not(.v7-sr-only)');
  if(!header||!heading||typeof IntersectionObserver==='undefined'){setPageTitleVisible(false);return;}
  let observer:IntersectionObserver|undefined,margin=-1;
  function observe(height:number){
   const rounded=Math.round(height);
   if(rounded===margin)return;
   margin=rounded;observer?.disconnect();
   observer=new IntersectionObserver(([entry])=>setPageTitleVisible(entry.isIntersecting),{rootMargin:'-'+rounded+'px 0px 0px 0px'});
   observer.observe(heading!);
  }
  const size=typeof ResizeObserver==='undefined'?null:new ResizeObserver(([entry])=>{
   observe(entry.borderBoxSize?.[0]?.blockSize??entry.contentRect.height);
  });
  if(size)size.observe(header);
  else observe(56);
  return ()=>{size?.disconnect();observer?.disconnect();};
 },[title,location.pathname,location.search]);
 // V12: the bar always shows the title, so a page heading that only repeats it is hidden on screen (kept for screen
 // readers, where it stays the page's one h1; the bar title is aria-hidden).
 useEffect(()=>{
  if(!v12On())return;
  const heading=ref.current?.parentElement?.querySelector<HTMLElement>('h1:not(.v7-sr-only)');
  if(!heading||heading.textContent?.trim()!==title.trim())return;
  heading.setAttribute('data-v12-hidden','');
  return ()=>heading.removeAttribute('data-v12-hidden');
 },[title,location.pathname,location.search]);
 if(v12On()&&focus)return <V12Bar ref={ref} tier="focus" titleAs="p" title={title} sub={step}
  leading={<BarSlot icon="close" label="Close" onClick={goBack}/>}
  trailing={action||extraAction?[<nav key="actions" aria-label="Page actions" className="v7-page-actions">{action}{extraAction}</nav>]:[]}/>;
 // V12: the bar holds the lead, the titles (with the parent line) and the page's own actions only: the frames' detail bars
 // carry no default Search (Ctrl K and the hubs keep it). The compact emblem and progress ring stay in the page.
 if(v12On()){
  const sub=parent===null?undefined:parent??v12ParentFor(back);
  return <V12Bar ref={ref} tier="detail" titleAs="p" title={title} sub={sub}
   leading={<BarSlot icon="back" label={v12BackLabel(sub)} onClick={goBack}/>}
   trailing={action||extraAction?[<nav key="actions" aria-label="Page actions" className="v7-page-actions">{action}{extraAction}</nav>]:[]}/>;
 }
 return <header data-surface-role="S1" className="v7-detail-header" ref={ref} data-title-hidden={pageTitleVisible?'true':undefined}>
  <IconButton label="Back" onClick={goBack}><ChevronLeft aria-hidden="true"/></IconButton>
  <p className="v7-detail-title" aria-hidden="true">{compact&&<span className="v7-detail-compact">{compact}</span>}<span>{title}</span></p>
  <nav aria-label="Page actions" className="v7-page-actions">{action??<button type="button" aria-label="Search" title="Search" aria-haspopup="dialog" data-v7-search-opener="" onClick={openSearch}><Search aria-hidden="true"/></button>}{extraAction}</nav>
 </header>;
}
/** C. Immersive header: leave on the left, progress in the centre, more on the right. */
export function ImmersiveHeader({leave,center,more}:{leave:ReactNode;center:ReactNode;more?:ReactNode}){
 // V12: the focus tier: Close in the leading slot, the centred context, at most one action; no bottom navigation.
 if(v12On())return <V12Bar tier="focus" titleAs="div" title={center} leading={leave} trailing={more?[<nav key="more" aria-label="Page actions" className="v7-page-actions">{more}</nav>]:[]}/>;
 return <header data-surface-role="S1" className="v7-immersive-header">
  {leave}<div className="v7-immersive-center">{center}</div>
  {/* SH3: no disabled, outlined "⋯" placeholder — a screen without a menu keeps an empty 44 px slot. */}
  <nav aria-label="Page actions" className="v7-page-actions">{more??<span className="v7-icon-spacer" aria-hidden="true"/>}</nav>
 </header>;
}
