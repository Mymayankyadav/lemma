import {useId, useRef, useState} from 'react';
import {Check, ChevronDown} from 'lucide-react';
import {ChoiceSurface, useWideSurface} from './ChoiceSurface';
import {moveRovingFocus} from './RadioGroup';

export function Picker({label,value,options,onChange,disabled=false,disabledReason,optional=false,containFocus=false,optionLabel,emptyLabel}: {
  label:string; value:string; options:string[]; onChange:(v:string)=>void; disabled?:boolean;
  disabledReason?:string; optional?:boolean; containFocus?:boolean; optionLabel?:(option:string)=>string; emptyLabel?:string;
}) {
  const [open,setOpen] = useState(false), [query,setQuery] = useState('');
  const [draft,setDraft] = useState<string>();
  const radios = useRef<(HTMLInputElement|null)[]>([]);
  const trigger = useRef<HTMLButtonElement>(null), id = useId(), wide = useWideSurface();
  const searchable = options.length > 8;
  const optionText = (option:string) => optionLabel?.(option) ?? option;
  const display = !value && emptyLabel ? emptyLabel : optionText(value);
  const shown = searchable && query.trim() ? options.filter(option=>optionText(option).toLowerCase().includes(query.trim().toLowerCase())) : options;
  const selected = draft ?? value;
  const tabStop = shown.includes(selected) ? selected : shown[0];
  function close() { setOpen(false); setQuery(''); setDraft(undefined); }
  function choose(option:string) { onChange(option); close(); }
  return <div className="v7-field-group v7-menu-anchor">
    <span>{label}{optional && <> <span className="v7-field-optional">· Optional</span></>}</span>
    <button type="button" ref={trigger} disabled={disabled||!!disabledReason} title={disabledReason} aria-label={label+': '+display}
      aria-haspopup={wide ? 'listbox':'dialog'} aria-expanded={open} className="v7-field v7-picker"
      onClick={()=>open ? close() : setOpen(true)} onKeyDown={event=>{
        if (['ArrowUp','ArrowDown'].includes(event.key)) {event.preventDefault(); setOpen(true);}
      }}>{display}<ChevronDown aria-hidden="true"/></button>
    {disabledReason && <p className="v7-disabled-reason">{disabledReason}</p>}
    <ChoiceSurface open={open} anchor={()=>trigger.current} title={label} role="listbox" onClose={close} containFocus={containFocus}>
      {searchable && <input type="search" className="v7-field v7-picker-search" placeholder={'Search '+label.toLowerCase()}
        aria-label={'Search '+label.toLowerCase()} value={query} onChange={event=>setQuery(event.target.value)}/>}
      {!shown.length && <p role="status" className="v7-meta">No matches.</p>}
      {shown.length>0 && (wide ? shown.map(option=><button type="button" role="option" tabIndex={-1} aria-selected={value===option} key={option}
        onClick={()=>choose(option)}><Check aria-hidden="true" className={value===option?'':'v7-hidden-label'}/>{optionText(option)}</button>)
        : <div role="radiogroup" aria-label={label}>{shown.map((option,index)=><label className="v7-radio-row" key={option}>
          <input type="radio" name={id} ref={node=>{radios.current[index]=node;}} tabIndex={option===tabStop?0:-1}
            data-v7-autofocus={option===tabStop?'true':undefined} checked={selected===option} onChange={()=>setDraft(option)}
            onClick={()=>choose(option)} onKeyDown={event=>{
              if(event.key==='Enter'){event.preventDefault();choose(option);return;}
              const next=moveRovingFocus(event,radios.current);
              if(next!==null)setDraft(shown[next]);
            }}/>{optionText(option)}
        </label>)}</div>)}
    </ChoiceSurface>
  </div>;
}
