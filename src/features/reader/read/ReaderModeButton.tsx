import {useRef} from 'react';
import {ChevronDown} from 'lucide-react';
import {Sheet} from '../../../ui/v8';

export function ReaderModeButton<T extends string>({value,options,open,onOpen,onChange}:{
 value:T;options:readonly {value:T;label:string}[];open:boolean;onOpen:(open:boolean)=>void;onChange:(value:T)=>void;
}){
 const trigger=useRef<HTMLButtonElement>(null);
 const label=options.find(option=>option.value===value)?.label??value;
 return <>
  <button ref={trigger} type="button" data-reader-mode-button="" className="v8-control v8-action-button" aria-haspopup="dialog" aria-expanded={open} onClick={()=>onOpen(true)}>{label}<ChevronDown size={16} aria-hidden="true"/></button>
  <Sheet open={open} onClose={()=>onOpen(false)} title="Reading mode" initialDetent="peek" returnTarget={()=>trigger.current}>
   <div role="group" aria-label="Reading modes" className="reader-mode-options">
    {options.map(option=><button key={option.value} type="button" className="v8-control v8-action-button" aria-pressed={option.value===value}
     onClick={()=>{onOpen(false);if(option.value!==value)onChange(option.value);}}>{option.label}</button>)}
   </div>
  </Sheet>
 </>;
}
