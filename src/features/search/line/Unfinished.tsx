import type {Draft} from '../../../actions/drafts';
import {Icon,IconButton,LineMark} from '../../../ui/line';
import {draftRow,type DraftInfo,type WaitingRow} from './waiting';
import './waiting.css';

export function WaitingItem({row,open,remove,trash}:{
  row:WaitingRow;open?:()=>void;remove:()=>void;trash?:boolean;
}){
  const inside=<>
    <span className="ln-wait-sign" data-sign={row.sign}>
      {row.sign==='lemma'?<LineMark size={26}/>:<Icon name={row.sign} size={23}/>}
    </span>
    <span className="ln-wait-words"><strong>{row.title}</strong><span>{row.detail}</span></span>
  </>;
  return <div className="ln-wait-item">
    {open&&!row.inert?<button className="ln-wait-read" type="button" aria-label={row.title+' '+row.detail} onClick={open}>{inside}</button>:
      <div className="ln-wait-read">{inside}</div>}
    {row.remove&&<IconButton icon={trash?'trash':'close'} size={24} label={row.remove} onClick={remove}/>}
  </div>;
}

type Props={
  rows:readonly Draft[];open:(row:Draft)=>void;remove:(id:string)=>void;zone?:string;
  describe?:(draft:Draft)=>DraftInfo;conflicts?:readonly WaitingRow[];review?:(id:string)=>void;
};
export function Unfinished({rows,open,remove,zone,describe,conflicts,review}:Props){
  return <div className="ln-write-scroll ln-unfinished">
    <h1>Not finished yet</h1>
    {rows.length>0&&<p>You closed the bar in the middle. Nothing you typed is lost.</p>}
    <div>
      {conflicts?.map(row=><WaitingItem key={row.id} row={row} trash
        open={review?()=>review(row.id):undefined} remove={()=>remove(row.id)}/>)}
      {rows.map(draft=><WaitingItem key={draft.id} row={draftRow(draft,zone,describe?.(draft))} trash
        open={()=>open(draft)} remove={()=>remove(draft.id)}/>)}
    </div>
    {rows.some(row=>row.files?.length)&&<p>Each one keeps its own files. They stay on this phone until you finish them or throw them away.</p>}
  </div>;
}
