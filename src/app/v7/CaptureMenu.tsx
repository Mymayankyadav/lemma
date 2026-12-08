import {useLayoutEffect,useRef,type ComponentType,type KeyboardEvent,type SVGProps} from 'react';
import {createPortal} from 'react-dom';
import {useLocation,useNavigate} from 'react-router';
import {Clock3,IndianRupee,MessageSquareText,Package,Wallet,Zap} from 'lucide-react';
import {MEANING_ICON} from '../../ui/v7/meanings';
import {dismissTopLayer,handoffLayer,registerLayer,requestLayerClose} from '../../ui/v7/layers';
import type {CaptureMenuChoice,CaptureMenuItem} from './captureMenuModel';
import {isFlagOn} from '../../flags';

const icons:Record<CaptureMenuChoice,ComponentType<SVGProps<SVGSVGElement>>>={
 quick:Zap,task:MEANING_ICON.task,block:Clock3,card:MEANING_ICON.card,thought:MessageSquareText,spend:IndianRupee,supply:Package,money:Wallet,
};

/** N302 (Owner): the + button's small menu, anchored above the button like a tooltip. A pick opens the drawer for that one
 *  thing; a tap elsewhere, Escape or Back closes it. */
type CaptureMenuProps={anchor:()=>HTMLElement|null;items:readonly CaptureMenuItem[];onPick:(choice:CaptureMenuChoice)=>void;onClose:()=>void};

export default function CaptureMenu(props:CaptureMenuProps){
 return isFlagOn('v8Look')?<V8CaptureMenu {...props}/>:<CaptureMenuContent {...props}/>;
}

function V8CaptureMenu({onPick,onClose,items,...props}:CaptureMenuProps){
 const navigate=useNavigate(),location=useLocation();
 function pick(choice:CaptureMenuChoice){
  if(choice==='spend'){
   handoffLayer(()=>{onClose();void navigate('/money/log',{state:{moneyReturnTo:location.pathname,moneyBackground:location.pathname.startsWith('/money')?location.pathname:'/money',moneyBackgroundLocation:location}});});
  }else onPick(choice);
 }
 return <CaptureMenuContent {...props} onClose={onClose} onPick={pick} items={items.map(item=>item.id==='spend'?{...item,label:'Log money'}:item)}/>;
}

function CaptureMenuContent({anchor,items,onPick,onClose}:CaptureMenuProps){
 const ref=useRef<HTMLDivElement>(null);
 const latest=useRef({onClose,anchor});
 latest.current={onClose,anchor};
 useLayoutEffect(()=>{
  const panel=ref.current;
  if(!panel)return;
  const doc=panel.ownerDocument,win=doc.defaultView??window,trigger=latest.current.anchor();
  let restore=true;
  function place(){
   const box=trigger?.getBoundingClientRect();
   if(!panel||!box)return;
   const width=doc.documentElement.clientWidth||win.innerWidth,height=win.visualViewport?.height??win.innerHeight;
   panel.style.right=Math.max(8,width-box.right)+'px';
   // Above the button (the phone's dock); below it when it sits near the top (the wide rail).
   const above=box.top-16,below=height-box.bottom-16;
   if(above>=Math.min(panel.scrollHeight,240)||above>=below){
    panel.style.top='auto';panel.style.bottom=Math.max(8,height-box.top+8)+'px';panel.style.maxHeight=Math.max(160,above)+'px';
   }else{
    panel.style.bottom='auto';panel.style.top=(box.bottom+8)+'px';panel.style.maxHeight=Math.max(160,below)+'px';
   }
  }
  place();
  win.addEventListener('resize',place);
  const release=registerLayer({element:panel,role:'S4',trigger,dismiss:reason=>{
   restore=reason!=='outside'&&reason!=='tab';
   latest.current.onClose();
  }});
  panel.querySelector<HTMLElement>('[role="menuitem"]')?.focus({preventScroll:true});
  const outside=(event:PointerEvent)=>{
   if(!(event.target instanceof Node)||panel.contains(event.target)||trigger?.contains(event.target))return;
   // A tap outside only closes the menu; it does not also press whatever was under the finger.
   const absorb=(click:MouseEvent)=>{click.preventDefault();click.stopImmediatePropagation();};
   doc.addEventListener('click',absorb,{capture:true,once:true});
   win.setTimeout(()=>doc.removeEventListener('click',absorb,true),400);
   requestLayerClose(panel,'outside');
  };
  doc.addEventListener('pointerdown',outside,true);
  return ()=>{
   doc.removeEventListener('pointerdown',outside,true);
   win.removeEventListener('resize',place);
   release(restore);
  };
 },[]);
 function keys(event:KeyboardEvent<HTMLDivElement>){
  const panel=event.currentTarget;
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();dismissTopLayer('escape',panel.ownerDocument);return;}
  if(event.key==='Tab'){event.preventDefault();requestLayerClose(panel,'tab');latest.current.anchor()?.focus({preventScroll:true});return;}
  const rows=[...panel.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const index=rows.indexOf(panel.ownerDocument.activeElement as HTMLElement);
  const next=event.key==='ArrowDown'?rows[(index+1)%rows.length]:event.key==='ArrowUp'?rows[index<=0?rows.length-1:index-1]:
   event.key==='Home'?rows[0]:event.key==='End'?rows.at(-1):undefined;
  if(next){event.preventDefault();next.focus({preventScroll:true});}
 }
 return createPortal(<div ref={ref} role="menu" aria-label="Add" className="v7-popover v7-capture-menu" data-v7-lifted="" onKeyDown={keys}>
  <div className="v7-popover-body">{items.map(item=>{const Icon=icons[item.id];
   return <button key={item.id} type="button" role="menuitem" tabIndex={-1} data-capture-choice={item.id} onClick={()=>onPick(item.id)}>
    <Icon aria-hidden="true"/><span>{item.label}</span></button>;})}</div>
 </div>,document.body);
}
