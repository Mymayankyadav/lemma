import {useEffect,useState} from 'react';
import {Icon} from '../../../ui/line';
import type {Intake} from '../../../data/attachments/intake';
import {image} from '../../../data/attachments/intake';
import {kind,measure,statement,type FileChoice,type FileItem,type FileUse} from './fileRows';
import './files.css';

type Props={
  items:readonly FileItem[];choices:readonly FileChoice[];remove:(ref:string)=>void;use:(target:FileUse)=>void;
  reasons?:()=>void;draft?:Intake;busy?:boolean;select?:(ref:string)=>void;message?:string;
};
function Label({item,draft}:{item:FileItem;draft?:Intake}) {
  const [preview,set]=useState<string>();
  useEffect(()=>{
    const url=draft?.createPhotoPreview(item.ref);
    if (!url) return;
    set(url);
    return ()=>URL.revokeObjectURL(url);
  },[item.ref,draft]);
  return <span className="ln-file-type" data-statement={statement(item)||undefined}>
    {preview?<img src={preview} alt=""/>:kind(item)}
  </span>;
}
export function Files({items,choices,remove,use,reasons,draft,busy,select,message}:Props) {
  return <div className="ln-write-scroll ln-files">
    {items.map(item=>{
      const words=<><Label item={item} draft={draft}/>
        <span><strong>{item.displayName}</strong>
          <small>{item.detail??item.reason??(image(item)?'A photo, ':'')+measure(item.size)}</small></span>
      </>;
      return <div className="ln-file-item" key={item.ref}>
        {select?<button type="button" disabled={busy} onClick={()=>select(item.ref)}>{words}</button>:words}
        <button type="button" disabled={busy} onClick={()=>remove(item.ref)} aria-label={'Take '+item.displayName+' out'}>
          <Icon name="close" size={24}/>
        </button>
      </div>;
    })}
    {message&&<p role="status">{message}</p>}
    {choices.length>0&&<h2>Use {items.length===1?'it':'them'} for</h2>}
    {choices.map(row=><button type="button" key={row.id} className="ln-write-row" disabled={busy}
      aria-label={row.title+(row.detail?' '+row.detail:'')} onClick={()=>use(row.id)}>
      <span className="ln-write-sign"><Icon name={row.icon} size={23}/></span>
      <span><strong>{row.title}</strong>{row.detail&&<small>{row.detail}</small>}</span>
    </button>)}
    {reasons&&<button type="button" className="ln-files-why" disabled={busy} onClick={reasons}>When a file can’t go in</button>}
  </div>;
}
