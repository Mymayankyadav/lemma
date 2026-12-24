import type {DayPlanRecord} from '../../../data/day-plans';
import type {CalendarBlockRecord} from '../../../data/study/contract';
import {dateOf,initial,length} from '../../../ui/line/words';
import {daysApart} from './dayThings';
import {weekday} from './dayRows';

export {weekFigures,weekTitle,type WeekCounts} from '../../../ui/line/weekLine';
type Plan=Pick<DayPlanRecord,'planDate'|'status'|'ritual'>;
type Block=Pick<CalendarBlockRecord,'startsAt'|'endsAt'|'status'|'kind'|'projectId'|'subjectId'>;
export type Mark={key:string;name:string;at:string;kind:'pass'|'unaided'|'recheck_fail'};
export type Exam={at:string;subject?:string;projects:string[]};
const namedDay=(day:string)=>new Date(day+'T12:00:00Z')
  .toLocaleDateString('en-GB',{timeZone:'UTC',day:'numeric',month:'long'});

export function weekRange(from:string,through:string){
  const first=from.slice(0,7)===through.slice(0,7)?String(Number(from.slice(-2))):namedDay(from);
  return first+' to '+namedDay(through);
}

export function weekDays(dates:readonly string[],plans:readonly Plan[],study:readonly {day:string;minutes:number}[],
  cards:readonly {date:string;count:number}[]){
  return dates.map(day=>plans.some(plan=>plan.planDate===day&&(plan.status==='closed'||plan.ritual.restDay===true))
    ||study.some(row=>row.day===day&&row.minutes>=10)||cards.some(row=>row.date===day&&row.count>0));
}

/** Newest first. A later pass repairs only the same checkpoint or idea. */
export function weekLines(marks:readonly Mark[]){
  const ordered=[...marks].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
  const passed=new Set<string>();
  let held='',loose='';
  for(const mark of ordered){
    if(mark.kind==='recheck_fail'){
      if(!loose&&mark.name&&!passed.has(mark.key))loose=mark.name;
    }else{
      passed.add(mark.key);
      if(!held&&mark.kind==='unaided'&&mark.name)held=mark.name;
    }
    if(held&&loose)break;
  }
  const opens=/\b(?:sets|numbers|series|functions|spaces|proofs|equations|graphs|groups|maps|sequences)$/i.test(loose)
    ?'they open':'it opens';
  return [held&&held+', in your own words.',loose&&loose+' came loose again, so '+opens+' tomorrow.'].filter(Boolean).join(' ');
}

export function heldMinutes(exam:Exam,blocks:readonly Block[],now:number){
  const at=Date.parse(exam.at);
  const periods=blocks.filter(block=>block.kind==='study'&&block.status==='planned'&&
    ((!!exam.subject&&block.subjectId===exam.subject)||(!!block.projectId&&exam.projects.includes(block.projectId))))
    .map(block=>[Math.max(now,Date.parse(block.startsAt)),Math.min(at,Date.parse(block.endsAt))])
    .filter(([start,end])=>end>start).sort((a,b)=>a[0]-b[0]);
  let covered=now,ms=0;
  for(const [start,end] of periods){
    ms+=Math.max(0,end-Math.max(start,covered));
    covered=Math.max(end,covered);
  }
  return ms?Math.max(30,Math.round(ms/1800000)*30):0;
}

export function examLine(exam:Exam|undefined,blocks:readonly Block[]|null,now:number,zone:string){
  if(!exam||!(Date.parse(exam.at)>now))return '';
  const today=dateOf(now,zone),day=dateOf(exam.at,zone);
  const away=daysApart(today,day);
  if(away>14)return '';
  const offset=(new Date(today+'T12:00Z').getUTCDay()+6)%7;
  const which=Math.floor((offset+away)/7);
  const when=(which===1?'Next week the exam':'The exam')+' is on '+(which>=2?namedDay(day):weekday(day))+'.';
  if(!blocks)return when;
  const minutes=heldMinutes(exam,blocks,now);
  const held=minutes?initial(length(minutes,{in:'sentence'}))+(minutes<=60?' is':' are')+' held for it.':
    'Nothing is held for it yet.';
  return when+' '+held;
}
