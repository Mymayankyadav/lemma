import {useLayoutEffect,useRef,useState} from 'react';
import {Sheet} from '../../../ui/v7/components';
import {Button,IconButton} from '../../../ui/v7/Controls';
import {V12Icon} from '../../../ui/v12/icons';
import {changeMonth,civilDate,dayKey,moveDay} from '../../../ui/v7/dateGrid';
import {formatDuration} from '../../../lib/format';
import {v12DayTitle} from './v12Calendar';

const weekday=new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',weekday:'short'});
const monthName=new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',month:'long',year:'numeric'});
const eyebrowDay=new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',weekday:'short',day:'numeric',month:'short',year:'numeric'});

/** V12 (frame cal10-06): Jump to date is a page: the month picker with the day's dots, and the destination card.
 *  The dialog keeps the name "Choose a date" and the grid's data-day buttons; choosing a day goes there at once. */
export function JumpToDate({open,date,today,zone,firstDay,dotsOf,timed,studyMinutes,onPick,onAgenda,onClose}:{
  open:boolean;date:string;today:string;zone:string;firstDay:number;dotsOf:(day:string)=>string[];timed:number;studyMinutes:number;
  onPick:(day:string)=>void;onAgenda:()=>void;onClose:()=>void;
}){
  const [cursor,setCursor]=useState(()=>civilDate(date));
  const grid=useRef<HTMLDivElement>(null),moveFocus=useRef(false);
  const focusKey=dayKey(cursor),month=cursor.getMonth();
  useLayoutEffect(()=>{
    if(!moveFocus.current)return;
    moveFocus.current=false;
    grid.current?.querySelector<HTMLElement>('[data-day="'+focusKey+'"]')?.focus({preventScroll:true});
  },[focusKey]);
  const first=new Date(cursor.getFullYear(),month,1,12);
  const lead=(first.getDay()-firstDay+7)%7;
  const start=new Date(first);start.setDate(1-lead);
  const cells=Array.from({length:Math.ceil((lead+new Date(cursor.getFullYear(),month+1,0).getDate())/7)*7},(_,index)=>{
    const day=new Date(start);day.setDate(start.getDate()+index);day.setHours(12);return day;
  });
  const heads=Array.from({length:7},(_,index)=>weekday.format(new Date(Date.UTC(2024,0,1+(index+firstDay+6)%7))));
  const noon=new Date(date+'T12:00:00Z');
  return <Sheet open={open} onClose={onClose} page="Calendar"
    title={<><span className="v7-sr-only">Choose a date</span><span aria-hidden="true">Jump to date</span></>}
    footer={<><p className="v12-eyebrow v12-page-eyebrow">{eyebrowDay.format(noon).replace(',','')} · {zone}</p>
      <div className="v12-page-actions"><Button onClick={()=>onPick(today)}>Today</Button></div></>}>
    <div className="v12-jump">
      <div className="v12-jump-main">
        <section className="v12-card v12-jump-picker" aria-label="Month picker">
          <h3 className="v12-card-title">Month picker</h3>
          <div className="v12-jump-nav">
            <IconButton label="Previous month" onClick={()=>setCursor(changeMonth(cursor,-1))}><V12Icon name="chevron-left" size={18}/></IconButton>
            <h4 aria-live="polite">{monthName.format(new Date(Date.UTC(cursor.getFullYear(),month,1)))}</h4>
            <IconButton label="Next month" onClick={()=>setCursor(changeMonth(cursor,1))}><V12Icon name="chevron-right" size={18}/></IconButton>
          </div>
          <div className="v12-jump-grid" role="group" aria-label="Days of month" ref={grid}>
            {heads.map(head=><span key={head} className="v12-jump-head">{head}</span>)}
            {cells.map(cell=>{
              const key=dayKey(cell),inMonth=cell.getMonth()===month,dots=inMonth?dotsOf(key):[];
              return <button key={key} type="button" tabIndex={key===focusKey?0:-1} data-day={key} data-outside={inMonth?undefined:'true'}
                data-v7-autofocus={key===focusKey?'true':undefined}
                aria-label={cell.toLocaleDateString(undefined,{dateStyle:'full'})} aria-pressed={key===date} aria-current={key===today?'date':undefined}
                onClick={()=>onPick(key)} onKeyDown={event=>{
                  const next=moveDay(cell,event.key,event.shiftKey);
                  if(!next)return;
                  event.preventDefault();event.stopPropagation();moveFocus.current=dayKey(next)!==key;setCursor(next);
                }}><span>{cell.getDate()}</span>
                <i aria-hidden="true">{dots.map(klass=><span key={klass} className={'v7-cal-day-dot '+klass}/>)}</i></button>;
            })}
          </div>
        </section>
      </div>
      <section className="v12-card v12-jump-dest" aria-label="Destination">
        <h3 className="v12-card-title">Destination</h3>
        <p className="v12-jump-day">{v12DayTitle(date)}</p>
        <p className="v12-side-chips"><span className="v12-chip" data-tone="path">{timed} timed {timed===1?'block':'blocks'}</span>
          {studyMinutes>0&&<span className="v12-chip" data-tone="study">{formatDuration(studyMinutes)} study</span>}</p>
        <Button variant="primary" className="v12-jump-agenda" onClick={onAgenda}>Show agenda<V12Icon name="chevron-right" size={16}/></Button>
      </section>
    </div>
  </Sheet>;
}
