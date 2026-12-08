import {useCallback,useLayoutEffect,useRef,useState,type ComponentPropsWithoutRef,type MouseEvent,type PointerEvent,type RefObject} from 'react';
import {createPortal} from 'react-dom';
import {ChevronLeft,ChevronRight,Ellipsis,type LucideIcon} from 'lucide-react';
import {Link,useLocation} from 'react-router';
import {ShortcutHint} from '../KeyHints';
import {IconButton} from '../v8/Controls';
import './dock.css';
import {observeBottomBar} from './bottomChrome';
import {ChoiceSurface} from './ChoiceSurface';
import {handoffLayer,hasOpenLayer} from './layers';

type Props = ComponentPropsWithoutRef<'div'> & {
 inset?: 'page' | 'edge';
 navigation?:boolean;
 workspaceNavigation?:boolean;
 v8?:{rail:boolean;routeKey:string};
};

export function Dock({className,inset='page',navigation=false,workspaceNavigation=false,v8,...props}:Props){
 const bar=useRef<HTMLDivElement>(null);
 const rail=v8?.rail??false,routeKey=v8?.routeKey;
 useLayoutEffect(()=>!rail&&bar.current?observeBottomBar(bar.current):undefined,[rail]);
 useLayoutEffect(()=>{
  const dock=bar.current;
  if(rail||routeKey===undefined||!dock)return;
  const doc=dock.ownerDocument,win=doc.defaultView!,root=doc.documentElement;
  const measure=()=>{
   if(dock.offsetHeight)root.style.setProperty('--v8-dock-measure',`${dock.offsetHeight}px`);
  };
  measure();
  const size=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure);
  size?.observe(dock);
  const reveal=()=>dock.removeAttribute('data-v8-dock-hidden');
  const offsets=new WeakMap<Element,number>(),page=doc.scrollingElement??root;
  offsets.set(page,win.scrollY);
  function scroll(event:Event){
   const target=event.target;
   const scroller=target instanceof HTMLElement?target:page;
   if(scroller!==page&&(!dock?.parentElement?.contains(scroller)||dock.contains(scroller)||scroller.closest('dialog,[role="dialog"]')))return;
   const top=scroller===page?win.scrollY:scroller.scrollTop;
   if(scroller.scrollHeight-scroller.clientHeight<96)return;
   const change=top-(offsets.get(scroller)??0);
   if(top>48&&Math.abs(change)<8)return;
   offsets.set(scroller,top);
   const focused=doc.activeElement;
   if(top<=48||change<0||(focused?.matches(':focus-visible')&&dock?.contains(focused))||hasOpenLayer()){reveal();return;}
   dock?.setAttribute('data-v8-dock-hidden','');
  }
  win.addEventListener('scroll',scroll,{capture:true,passive:true});
  dock.addEventListener('focusin',reveal);
  return()=>{
   win.removeEventListener('scroll',scroll,true);
   dock.removeEventListener('focusin',reveal);
   size?.disconnect();
   root.style.removeProperty('--v8-dock-measure');
   reveal();
  };
 },[rail,routeKey]);
 return <>
  {workspaceNavigation&&<style href="lemma-workspace-dock" precedence="components">{workspaceDockStyles}</style>}
  {navigation&&!v8&&<div className="v7-dock-fade" aria-hidden="true"/>}
  <div ref={bar} data-surface-role="S1" data-v7-layer="overlay" {...props} className={['v7-pinned-dock',className].filter(Boolean).join(' ')} data-inset={inset} data-v7-navigation={navigation&&!v8||undefined}/>
 </>;
}

const workspaceDockStyles = `
 .v7-tabbar[data-os-navigation="B"] .v7-tab {
  min-inline-size:48px;
  min-block-size:48px;
 }
 .v7-tabbar[data-os-navigation] .workspace-dock-attention {
  display:inline-flex;
  align-items:center;
  gap:3px;
  font:600 .75rem/1 var(--v8-sans, var(--v7-sans));
  font-variant-numeric:tabular-nums;
 }
 .workspace-dock-attention > span {
  inline-size:6px;
  block-size:6px;
  flex:none;
  border:1px solid var(--v8-accent, var(--v7-role-action-bg));
  background:var(--v8-accent, var(--v7-role-action-bg));
  border-radius:50%;
 }
 .v7-tabbar[data-os-navigation] .v7-tab-icon:has(.workspace-dock-attention) { display:flex; gap:2px; }
 [data-dock-shortcut-group] {
  position:relative;
  display:grid;
  min-inline-size:48px;
  flex:1 0 auto;
 }
 [data-dock-shortcut-group] > a { -webkit-touch-callout:none; user-select:none; }
 .v7-tabbar [data-dock-shortcut-trigger] {
  position:absolute;
  z-index:1;
  inset-block-start:50%;
  left:50%;
  transform:translate(-50%, -50%);
  inline-size:48px;
  block-size:48px;
  opacity:0;
  pointer-events:none;
 }
 .v7-tabbar [data-dock-shortcut-trigger]:is(:focus, [aria-expanded="true"]) {
  opacity:1;
  pointer-events:auto;
  background:var(--v8-overlay);
  outline-offset:-3px;
 }
 @media (width >= 900px) {
  .v7-tabbar [data-dock-shortcut-trigger] {
   left:auto;
   inset-inline-end:0;
   transform:translateY(-50%);
  }
 }
 html[data-v7]:not([data-v8]) .v7-tabbar[data-os-navigation="B"] .v7-tab-icon:has(.v7-tab-pip) {
  display:flex;
  gap:2px;
 }
 html[data-v7]:not([data-v8]) .v7-tabbar[data-os-navigation="B"] .v7-tab-pip {
  position:static;
  inline-size:auto;
  min-inline-size:18px;
  block-size:auto;
  min-block-size:18px;
  padding:2px 4px;
 }
 @media (width < 700px) {
  html[data-v7]:not([data-v8]) .v7-dock:has(.v7-tabbar[data-os-navigation="B"]) {
   inset-inline:var(--v7-space-1);
  }
  html[data-v7]:not([data-v8]) .v7-tabbar[data-os-navigation="B"] {
   grid-template-columns:repeat(var(--v7-tab-count, 5), minmax(min-content, 1fr));
   block-size:auto;
   min-block-size:64px;
   overflow-x:auto;
   padding-inline:var(--v7-space-1);
  }
  html[data-v7]:not([data-v8]) .v7-tabbar[data-os-navigation="B"] .v7-tab-pill { display:none; }
  html[data-v7]:not([data-v8]) .v7-tabbar[data-os-navigation="B"] .v7-tab[data-tab-destination],
  html[data-v7]:not([data-v8]) .v7-tabbar[data-os-navigation="B"]:not([data-tab-pending]) .v7-tab[aria-current="page"] {
   background:var(--v7-role-selection-subtle);
  }
 }
 @media (width >= 700px) {
  html[data-v7]:not([data-v8]) .v7-tabbar[data-os-navigation="B"] .v7-tab-label {
   position:static;
   clip-path:none;
   inline-size:auto;
   block-size:auto;
   overflow:visible;
   white-space:normal;
   overflow-wrap:anywhere;
  }
 }
`;

export type DockShortcut = {label:string;onChoose:()=>void};

type WorkspaceDockTabProps = {
 to:string;
 label:string;
 Icon:LucideIcon;
 v8?:boolean;
 active?:boolean;
 named?:boolean;
 hint?:string;
 keyShortcut?:string;
 due?:number;
 attention?:number;
 choices?:readonly DockShortcut[];
 onActivate?:(event:MouseEvent<HTMLAnchorElement>)=>void;
};

const holdDelay = 400;
const holdSlop = 10;
type Hold = {pointerId:number;x:number;y:number;timer:number};

export function WorkspaceDockTab({to,label,Icon,v8,active,named,hint,keyShortcut,due=0,attention=0,choices,onActivate}:WorkspaceDockTabProps){
 const {key:routeKey}=useLocation();
 const [open,setOpen]=useState(false);
 const linkElement=useRef<HTMLAnchorElement>(null);
 const opener=useRef<HTMLButtonElement>(null);
 const pending=useRef<Hold|null>(null);
 const cancelHold=useCallback((pointerId?:number)=>{
  const hold=pending.current;
  if(!hold||(pointerId!==undefined&&pointerId!==hold.pointerId))return;
  window.clearTimeout(hold.timer);
  pending.current=null;
 },[]);
 useLayoutEffect(()=>{
  setOpen(false);
  return cancelHold;
 },[routeKey,cancelHold]);

 function openMenu(){
  opener.current?.focus({preventScroll:true});
  setOpen(true);
 }
 function startHold(event:PointerEvent<HTMLAnchorElement>){
  if(!event.isPrimary)return;
  const link=event.currentTarget;
  if(event.button!==0||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
  cancelHold();
  pending.current={
   pointerId:event.pointerId,x:event.clientX,y:event.clientY,
   timer:window.setTimeout(()=>{
    pending.current=null;
    link.setAttribute('data-dock-held','');
    openMenu();
   },holdDelay),
  };
 }
 function move(event:PointerEvent<HTMLAnchorElement>){
  const hold=pending.current;
  if(hold&&Math.hypot(event.clientX-hold.x,event.clientY-hold.y)>holdSlop)cancelHold(event.pointerId);
 }
 const menuLabel=label+' shortcuts';
 const canOpen=Boolean(v8&&choices?.length);
 const description=label==='Study'&&due>0?due+' cards due':attention>0?
  `${attention} ${attention===1?'item needs':'items need'} you`:undefined;
 const link=<Link ref={linkElement} to={to} className={v8?'v7-tab v8-shell-tab':'v7-tab'} data-v7-state="tab"
  data-dock-native={Boolean(onActivate)||undefined} aria-label={named?label:undefined} aria-description={description}
  aria-current={active?'page':undefined} aria-keyshortcuts={keyShortcut}
  onClick={onActivate} draggable={canOpen?false:undefined}
  onPointerDown={canOpen?startHold:undefined} onPointerMove={canOpen?move:undefined}
  onPointerUp={canOpen?event=>cancelHold(event.pointerId):undefined}
  onPointerCancel={canOpen?event=>cancelHold(event.pointerId):undefined}
  onPointerLeave={canOpen?event=>cancelHold(event.pointerId):undefined}
  onContextMenu={canOpen?event=>{
   event.preventDefault();
   cancelHold();
   if(event.currentTarget.hasAttribute('data-dock-held'))return;
   event.currentTarget.setAttribute('data-dock-held','');
   openMenu();
  }:undefined}
  onKeyDown={canOpen?event=>{
   if(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10')){
    event.preventDefault();
    event.stopPropagation();
    cancelHold();
    openMenu();
   }
  }:undefined}>
   <span className="v7-tab-icon"><Icon aria-hidden="true"/>
    {due>0&&<span className="v7-tab-pip" aria-label={due+' cards due'}>{due>99?'99+':due}</span>}
    {attention>0&&<span className="workspace-dock-attention" aria-hidden="true"><span/>{attention}</span>}
   </span>
   {hint&&<ShortcutHint keys={hint}/>}
   <span className="v7-tab-label">{label}</span>
  </Link>;
 if(!canOpen)return link;

 return <div data-dock-shortcut-group="" onPointerDownCapture={event=>{
  if(event.isPrimary)linkElement.current?.removeAttribute('data-dock-held');
 }} onMouseDownCapture={event=>{
  // A touch release can send mouse events to the newly opened menu.
  if(linkElement.current?.hasAttribute('data-dock-held'))event.preventDefault();
 }} onClickCapture={event=>{
  const link=linkElement.current;
  if(event.detail>0&&link?.hasAttribute('data-dock-held')){
   link.removeAttribute('data-dock-held');
   event.preventDefault();
   event.stopPropagation();
  }
 }}>
  {link}
  <IconButton ref={opener} label={menuLabel} data-dock-shortcut-trigger="" aria-haspopup="menu"
   aria-expanded={open} onClick={()=>{cancelHold();setOpen(value=>!value);}}
   onKeyDown={event=>{
    if(event.key==='ArrowDown'){
     event.preventDefault();
     openMenu();
    }
   }}><Ellipsis/></IconButton>
  <ChoiceSurface open={open} title={menuLabel} role="menu" anchor={()=>opener.current}
   onClose={()=>setOpen(false)} className="v8-action-popover">
   <div className="v8-action-menu">
    {choices?.map((choice,index)=><button type="button" key={choice.label} role="menuitem"
     className="v8-control v8-menu-item" tabIndex={index===0?0:-1} data-v7-autofocus={index===0?'true':undefined}
     onClick={()=>handoffLayer(()=>{
      setOpen(false);
      choice.onChoose();
     })}>{choice.label}</button>)}
   </div>
  </ChoiceSurface>
 </div>;
}

type TabEdgesProps={nav:HTMLElement|RefObject<HTMLElement|null>;label:string;outside?:boolean};

/** The dock and the page's own tabs share the same scroll, focus and edge controls. */
export function ScrollTabEdges({nav,label,outside=false}:TabEdgesProps){
 const before=useRef<HTMLButtonElement>(null),after=useRef<HTMLButtonElement>(null);
 const move=useRef<(direction:number)=>void>(()=>{});
 useLayoutEffect(()=>{
  const row=nav instanceof HTMLElement?nav:nav.current,start=before.current,end=after.current;
  const widthSource=outside?row?.parentElement:row;
  if(!row||!start||!end||!widthSource)return;
  const tabs=()=>Array.from(row.children).filter((child):child is HTMLElement=>
   child instanceof HTMLElement&&(child instanceof HTMLAnchorElement||child.hasAttribute('data-dock-shortcut-group')));
  const tabFor=(item:Element|null)=>{
   const tab=item?.closest('[data-dock-shortcut-group]')??item?.closest('a');
   return tab?.parentElement===row?tab:null;
  };
  const direction=()=>getComputedStyle(row).direction==='rtl'?-1:1;
  const bounds=()=>{
   const box=row.getBoundingClientRect();
   const leftPad=outside?0:(direction()>0?start:end).offsetWidth;
   const rightPad=outside?0:(direction()>0?end:start).offsetWidth;
   return {left:box.left+leftPad,right:box.right-rightPad};
  };
  function setEdge(button:HTMLButtonElement,available:boolean){
   button.setAttribute('aria-disabled',String(!available));
   button.tabIndex=available?0:-1;
  }
  function update(){
   const links=tabs(),first=links[0]?.getBoundingClientRect(),last=links.at(-1)?.getBoundingClientRect();
   if(!first||!last||!start||!end)return;
   const {left,right}=bounds(),ltr=direction()>0;
   setEdge(start,ltr?first.left<left-1:first.right>right+1);
   setEdge(end,ltr?last.right>right+1:last.left<left-1);
  }
  function reveal(item:Element|null){
   if(!item||!row)return;
   const box=item.getBoundingClientRect(),{left,right}=bounds();
   if(box.left<left)row.scrollLeft+=Math.floor(box.left-left);
   else if(box.right>right)row.scrollLeft+=Math.ceil(box.right-right);
  }
  function initialize(){
   if(!widthSource?.clientWidth||!row||!start||!end)return;
   const links=tabs(),first=links[0]?.getBoundingClientRect(),last=links.at(-1)?.getBoundingClientRect();
   if(!first||!last){start.hidden=end.hidden=true;return;}
   const span=Math.max(first.right,last.right)-Math.min(first.left,last.left);
   const style=getComputedStyle(widthSource);
   const padding=(parseFloat(style.paddingLeft)||0)+(parseFloat(style.paddingRight)||0);
   start.hidden=end.hidden=span<=widthSource.clientWidth-padding+1;
   reveal(tabFor(row.ownerDocument.activeElement)??tabFor(row.querySelector('a[aria-current="page"]')));
   update();
  }
  move.current=step=>{
   const {left,right}=bounds();
   row.scrollLeft+=step*direction()*Math.max(48,Math.floor((right-left)*.75));
   update();
  };
  row.setAttribute('data-v8-scroll-tabs','');
  initialize();
  const focus=(event:FocusEvent)=>{
   const tab=event.target instanceof Element?tabFor(event.target):null;
   if(tab){reveal(tab);update();}
  };
  const size=typeof ResizeObserver==='undefined'?null:new ResizeObserver(initialize);
  const observeTabs=()=>{size?.disconnect();size?.observe(widthSource);tabs().forEach(tab=>size?.observe(tab));};
  observeTabs();
  const change=new MutationObserver(()=>{observeTabs();initialize();});
  change.observe(row,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-current']});
  row.addEventListener('scroll',update,{passive:true});
  row.addEventListener('focusin',focus);
  row.ownerDocument.defaultView?.addEventListener('resize',initialize);
  let mounted=true;
  void row.ownerDocument.fonts?.ready.then(()=>{if(mounted)initialize();}).catch(()=>undefined);
  return()=>{
   mounted=false;
   size?.disconnect();change.disconnect();
   row.removeEventListener('scroll',update);
   row.removeEventListener('focusin',focus);
   row.ownerDocument.defaultView?.removeEventListener('resize',initialize);
   row.removeAttribute('data-v8-scroll-tabs');
  };
 },[nav,outside]);
 return <>
  <button ref={before} type="button" className="v8-shell-tab-scroll-button" data-v8-tab-edge="start" hidden
   aria-label={`Scroll ${label} back`} onClick={event=>{if(event.currentTarget.getAttribute('aria-disabled')!=='true')move.current(-1);}}><ChevronLeft aria-hidden="true"/></button>
  <button ref={after} type="button" className="v8-shell-tab-scroll-button" data-v8-tab-edge="end" hidden
   aria-label={`Scroll ${label} forward`} onClick={event=>{if(event.currentTarget.getAttribute('aria-disabled')!=='true')move.current(1);}}><ChevronRight aria-hidden="true"/></button>
 </>;
}

/** These area tabs already own their links and route state. Portals add edges to the same nav without replacing its links. */
export function PageTabEdges({shell}:{shell:RefObject<HTMLDivElement|null>}){
 const [rows,setRows]=useState<HTMLElement[]>([]);
 useLayoutEffect(()=>{
  const host=shell.current;
  if(!host)return;
  const collect=()=>{
   const next=Array.from(host.querySelectorAll<HTMLElement>('main nav:is(.money-tabs,.life-data-links)'));
   setRows(current=>next.length===current.length&&next.every((row,index)=>row===current[index])?current:next);
  };
  collect();
  const change=new MutationObserver(collect);
  change.observe(host,{childList:true,subtree:true});
  return()=>change.disconnect();
 },[shell]);
 return rows.map((row,index)=>createPortal(<ScrollTabEdges nav={row} label={row.getAttribute('aria-label')??'page tabs'}/>,row,String(index)));
}
