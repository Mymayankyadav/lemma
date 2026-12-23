import type {Choice} from '../../../actions/types';
import {Icon,LineMark} from '../../../ui/line';
import {Panel,RowButton} from './Panel';
import type {whichOne} from './readingWords';

type Props={model:ReturnType<typeof whichOne>;line:string;choose:(choice:Choice)=>void;
  neither:()=>void;edit:()=>void;clear:()=>void;ask:()=>void;close:()=>void};

export function Unsure({model,line,choose,neither,edit,clear,ask,close}:Props) {
  const field=<div className="ln-unsure-field">
    <button type="button" aria-label="Choose who answers" onClick={ask}><LineMark size={30}/></button>
    <button type="button" onClick={edit}>{line}</button>
    <button type="button" aria-label="Clear the line" onClick={clear}><Icon name="close"/></button>
  </div>;
  return <Panel pulled label={model.title} close={close} pull={edit} field={field}>
    <div className="ln-write-scroll ln-unsure">
      <h2>{model.title}</h2>
      {model.choices.map((choice,i)=><RowButton key={i} row={{id:String(i),title:choice.label,
        icon:choice.field==='task'?'check':choice.field==='block'?'cal':'book',detail:choice.detail}}
        detail onPick={()=>choose(choice)}/>)}
      <RowButton row={{id:'neither',title:model.neither,icon:'close'}} onPick={neither}/>
    </div>
  </Panel>;
}
