import {formatDuration} from '../../../lib/format';
import {weekBars,weekday} from './dayRows';
import type {AnswerDay,AnswerSeries} from '../../search/line/answers';
import type {DayFacts} from './dayThings';

type Week={week: NonNullable<DayFacts['week']>; subjects: DayFacts['subjects']};
type Columns={days:readonly AnswerDay[];series:readonly AnswerSeries[];today:string;tallest:number;selected?:string;
  onDay:(day:AnswerDay)=>void;format?:(value:number)=>string};
export function WeekMinutes(props:Week|Columns) {
  if ('days' in props) return <ColumnsView {...props}/>;
  const {week,subjects}=props;
  const bars = weekBars(week);
  const total = bars.reduce((sum, item) => sum + item.minutes, 0);
  return <section className="ln-day-week">
    <h2>{formatDuration(total)} this week</h2>
    <div>{subjects?.slice(0, 2).map(s => <span key={s.name}>{s.name + ' '}<b>{formatDuration(s.minutes).replace(/ min$/, '')}</b></span>)}</div>
    <figure role="img" aria-label={'Minutes by day: ' + bars.map(b => b.spoken).join(', ')}>
      {bars.map(({day,height,secondaryHeight,minutes,short}) => <div key={day} aria-hidden="true">
        {minutes ? <><b>{Math.round(minutes)}</b>{secondaryHeight < height && <i style={{height:height-secondaryHeight}}/>}
          {secondaryHeight > 0 && <i data-second="" style={{height:secondaryHeight}}/>}</> : <span>rest</span>}
        <span>{short}</span>
      </div>)}
    </figure>
  </section>;
}

const time=(value:number)=>value>=60?formatDuration(value).replace(/ min$/,''):String(value);
function ColumnsView({days,series,today,tallest,onDay,selected,format=time}:Columns) {
  const largest=Math.max(1,...days.map(d=>Math.abs(d.total)));
  return <>
    <div className="ln-week-key">{series.map(({label,total,colour},i)=>
      <span key={i}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" color={'var(--ln-'+colour+')'}>
        {i===1 ? <rect x="1.5" y="1.5" width="13" height="13" rx="2" fill="currentColor"/> :
          i===0 ? <circle cx="8" cy="8" r="7" fill="currentColor"/> :
            <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="3"/>}
      </svg>{label+' '}<b>{format(total)}</b></span>)}</div>
    <div className="ln-week-scroll"><div className="ln-week-columns" role="group"
      aria-label={days.map(d=>weekday(d.date)+' '+(d.total?format(d.total):'none')).join(', ')}>
      {days.map(day=>{
        const chosen=selected===day.date;
        const label=weekday(day.date);
        const value=format(day.total);
        const hours=/^(\d+ h) (\d+)$/.exec(value);
        return <button key={day.date} aria-pressed={chosen} type="button" onClick={()=>onDay(day)}
          aria-label={label+', '+(day.total?value:'rest')} data-today={day.date===today||undefined}>
          {day.total?<><b>{hours?<>{hours[1]}<br/>{hours[2]}</>:value}</b>
            <span>{day.parts.map((amount,index)=>amount!==0 && <i key={index} data-index={index}
              style={{height:tallest*Math.abs(amount)/largest,color:'var(--ln-'+series[index].colour+')'}}/>)}</span>
          </>:<small>rest</small>}
          <span>{days.length>8?Number(day.date.slice(-2)):weekday(day.date,true)}</span>
        </button>;
      })}
    </div></div>
  </>;
}

type Table=Pick<Columns,'days'|'series'|'today'> & {caption:string};
export function WeekTable({days,series,today,caption}:Table) {
  return <div className="ln-week-table"><table aria-label={caption}>
    <caption className="ln-sr" aria-hidden="true"/>
    <thead><tr><th scope="col">Day</th>{series.map(s=><th scope="col" key={s.label}>{s.label}</th>)}<th scope="col">All</th></tr></thead>
    <tbody>{days.map(d=><tr key={d.date}>
      <th scope="row" data-today={d.date===today||undefined}>{d.date===today?'Today':weekday(d.date)}</th>
      {d.parts.map((n,i)=><td key={i}>{n||'–'}</td>)}<td>{d.total||'rest'}</td>
    </tr>)}</tbody>
    <tfoot><tr><th scope="row">All</th>{series.map(s=><td key={s.label}>{time(s.total)}</td>)}
      <td>{time(days.reduce((sum,d)=>sum+d.total,0))}</td></tr></tfoot>
  </table></div>;
}
