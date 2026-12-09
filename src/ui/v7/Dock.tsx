import {useLayoutEffect,useRef,useState,type ComponentPropsWithoutRef,type RefObject} from 'react';
import {createPortal} from 'react-dom';
import {ChevronLeft,ChevronRight} from 'lucide-react';
import './dock.css';
import {observeBottomBar} from './bottomChrome';
import {hasOpenLayer} from './layers';

type Props = ComponentPropsWithoutRef<'div'> & {inset?: 'page' | 'edge';navigation?:boolean;v8?:{rail:boolean;routeKey:string}};

export function Dock({className,inset='page',navigation=false,v8,...props}:Props){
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
  {navigation&&!v8&&<div className="v7-dock-fade" aria-hidden="true"/>}
  <div ref={bar} data-surface-role="S1" data-v7-layer="overlay" {...props} className={['v7-pinned-dock',className].filter(Boolean).join(' ')} data-inset={inset} data-v7-navigation={navigation&&!v8||undefined}/>
 </>;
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
  const tabs=()=>Array.from(row.children).filter((child):child is HTMLAnchorElement=>child instanceof HTMLAnchorElement);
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
   const focus=row.ownerDocument.activeElement;
   reveal(focus&&links.includes(focus as HTMLAnchorElement)?focus:row.querySelector('a[aria-current="page"]'));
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
   if(event.target instanceof HTMLAnchorElement){reveal(event.target);update();}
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
