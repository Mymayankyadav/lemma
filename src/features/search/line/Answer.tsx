import {useState} from 'react';
import {Icon,LineMark} from '../../../ui/line';
import {WeekMinutes,WeekTable} from '../../home/line/WeekMinutes';
import {weekday} from '../../home/line/dayRows';
import {moneyText} from '../../money/format';
import {Panel} from './Panel';
import {grouped,timeNumber,type AnswerData} from './answers';

type Props={data:AnswerData;query:string;table:boolean;switchView:()=>void;keep?:()=>void;
  clear:()=>void;edit:()=>void;ask:()=>void;start:()=>void;openDay:(date:string)=>void;initialDay?:string};
export function Answer({data,query,table,switchView,keep,clear,edit,ask,start,openDay,initialDay}:Props) {
  const [date,select]=useState(initialDay);
  const [expanded,explain]=useState(false);
  const money=data.kind==='spent',list=table&&!money;
  const model=grouped(data,list?3:2);
  const selected=model.days.find(day=>day.date===date);
  const field=<div className="ln-unsure-field">
    <button type="button" aria-label="Choose who answers" onClick={ask} disabled={money}><LineMark size={30}/></button>
    <button type="button" onClick={edit}>{query}</button>
    <button type="button" aria-label="Clear the line" onClick={clear}><Icon name="close"/></button>
  </div>;
  const format=(n:number)=>money?moneyText(n,{detail:n%100!==0}):timeNumber(n);
  return <Panel pulled label={data.title} close={clear} pull={edit} field={field}>
    <div className="ln-write-scroll ln-answer">
      <h2>{data.title}</h2>
      {data.empty?<p>The first minutes start with a timer.</p>:!data.hidden && (list?
        <WeekTable {...model} today={data.today} caption={data.kind==='studyTime'?'Minutes studied each day by subject':'Free minutes each day'}/>:
        <><WeekMinutes {...model} tallest={170} today={data.today} selected={date} onDay={day=>select(day.date)} format={format}/>
          {selected && <button className="ln-answer-day" type="button" onClick={()=>openDay(selected.date)}>
            <strong>{weekday(selected.date)}</strong><span>{selected.total?
              selected.parts.flatMap((amount,index)=>amount?[model.series[index].label+' '+format(amount)]:[]).join(', '):'rest'}</span>
            <Icon name="next" size={20}/>
          </button>}</>)}
      <div className="ln-answer-controls">
        {data.empty?<button type="button" onClick={start}>Start 25 min</button>:
          !money && <><button type="button" onClick={keep} disabled={!keep}>Keep it</button>
            <button type="button" onClick={switchView}>{list?'As a picture':'As a table'}</button></>}
        {!list && <button type="button" aria-label="How it is worked out" aria-expanded={expanded} onClick={()=>explain(!expanded)}>
          <Icon name="info"/>
        </button>}
      </div>
      {expanded && <p>{data.description}</p>}
    </div>
  </Panel>;
}
