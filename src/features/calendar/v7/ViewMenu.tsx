import {useLayoutEffect,useRef,useState,type KeyboardEvent} from 'react';
import {Check,ChevronDown} from 'lucide-react';
import {registerLayer,requestLayerClose,tabFromLayer,type DismissReason} from '../../../ui/v7/layers';
import type {ActionItem} from '../../../ui/v7/ActionSheet';

/**
 * N161: on a phone the Calendar's Day / Week / Month / Agenda choice lives in the header as one button that opens a short
 * menu, so the day itself gets the row the segmented control used to take. Wide screens keep the segmented control.
 */
export function ViewMenu({value,options,onChange,actions}:{
 value:string;options:readonly string[];onChange:(value:string)=>void;actions?:ActionItem[];
}){
 const [open,setOpen]=useState(false);
 const root=useRef<HTMLDivElement>(null),button=useRef<HTMLButtonElement>(null),menu=useRef<HTMLDivElement>(null);
 const closing=useRef<DismissReason|null>(null);
 useLayoutEffect(()=>{
  const element=menu.current,trigger=button.current;
  if(!open||!element||!trigger)return;
  closing.current=null;
  const release=registerLayer({element,trigger,role:'S4',dismiss:reason=>{closing.current=reason;setOpen(false);}});
  element.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))requestLayerClose(element,'outside');};
  document.addEventListener('pointerdown',outside);
  return ()=>{
   document.removeEventListener('pointerdown',outside);
   release(closing.current!=='outside'&&closing.current!=='tab');
  };
 },[open]);
 const keys=(event:KeyboardEvent<HTMLDivElement>)=>{
  const items=[...(root.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"],[role="menuitem"]')??[])];
  const at=items.indexOf(document.activeElement as HTMLElement);
  if(!open||!menu.current||!items.length)return;
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();requestLayerClose(menu.current,'escape');}
  else if(event.key==='ArrowDown'||event.key==='ArrowUp'){
   event.preventDefault();
   items[(at+(event.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus();
  }
  else if(event.key==='Home'){event.preventDefault();items[0]?.focus();}
  else if(event.key==='End'){event.preventDefault();items[items.length-1]?.focus();}
  else if(event.key==='Tab'){
   event.preventDefault();requestLayerClose(menu.current,'tab');tabFromLayer(button.current,event.shiftKey);
  }
 };
 return <div ref={root} className="v7-cal-viewmenu" onKeyDown={keys}>
  <button ref={button} type="button" className="v7-cal-viewmenu-button" data-v7-state="button" aria-haspopup="menu" aria-expanded={open}
   aria-label={'Calendar view: '+value} onClick={()=>setOpen(state=>!state)}><span>{value}</span><ChevronDown aria-hidden="true"/></button>
  {open&&<div ref={menu} role="menu" aria-label="Calendar view" data-surface-role="S4" data-v7-layer="lifted" data-v7-lifted="" className="v7-cal-viewmenu-list">
   {options.map(option=><button key={option} type="button" role="menuitemradio" data-v7-state="row" aria-checked={option===value}
    onClick={()=>{setOpen(false);button.current?.focus();if(option!==value)onChange(option);}}>
    <span>{option}</span>{option===value&&<Check aria-hidden="true"/>}</button>)}
   {!!actions?.length&&<>
    <div className="v7-cal-viewmenu-rule" role="separator"/>
    {actions.map(action=><button key={action.label} type="button" role="menuitem" data-v7-state="row"
     onClick={()=>{setOpen(false);button.current?.focus();action.onClick();}}>
     <span>{action.label}</span><span aria-hidden="true">{action.icon}</span>
    </button>)}
   </>}
  </div>}
 </div>;
}
