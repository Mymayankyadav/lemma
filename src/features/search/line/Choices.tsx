import {useState} from 'react';
import {Icon} from '../../../ui/line';
import {choicePage,type WordOption} from './readingWords';

export function Choices({options,pick}:{options:readonly WordOption[];pick:(words:string)=>void}) {
  const [offset,page]=useState(0);
  const {visible,next}=choicePage(options,offset);
  return <div className="ln-reading-options ln-reading-choices">
    {visible.map((option,index)=><button className="ln-write-row" key={index} type="button"
      aria-pressed={option.selected} onClick={()=>pick(option.words)}>
      <strong>{option.label}</strong>{option.selected && <Icon name="check"/>}
    </button>)}
    {next!==undefined && <button className="ln-write-row" type="button" onClick={()=>page(next)}>Pick another</button>}
  </div>;
}
