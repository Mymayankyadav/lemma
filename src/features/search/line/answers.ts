import type {Question} from '../../../actions/questions';
import {addDays} from '../../../actions/words';
import type {StudyEntryRecord} from '../../../data/study/contract';
import {dayBounds} from '../../../lib/effort';
import {formatDuration} from '../../../lib/format';
import {subjectColours} from '../../../ui/line/subjects';
import {dateOf} from '../../../ui/line/words';
import {weekday} from '../../home/line/dayRows';
import {moneyText,hiddenAmount} from '../../money/format';
import {DEFAULT_PLANNING,freeWindows,type PlannerAvailability} from '../../planner/model';
import {effortSummary,partitionWholeMinutes,periodFor} from '../../progress-v6/model';
import {SNAPSHOT_ROW_LIMIT} from '../moneyProvider';
import type {PreviewInput} from './readingWords';

export type AnswerDay={date:string;parts:readonly number[];total:number};
export type AnswerSeries={label:string;colour:string;total:number};
export type AnswerData={
  kind:Question['kind'];today:string;title:string;description:string;
  days:AnswerDay[];series:AnswerSeries[];empty?:boolean;hidden?:boolean;
};
export const timeNumber=(minutes:number)=>minutes>=60?formatDuration(minutes).replace(/ min$/,''):String(minutes);
const fold=(name:string)=>name.normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase();

export function studyAnswer(question:Extract<Question,{kind:'studyTime'}>,input:PreviewInput,entries:StudyEntryRecord[]):AnswerData {
  const now=new Date(input.clock),zone=input.zone;
  const period=periodFor('7',now,zone);
  const names=new Map<string,string>();
  for (const path of input.known.paths??[]) if (path.subjectId) names.set(path.subjectId,path.subject??path.title);
  const rows=question.subject?entries.filter(entry=>fold(names.get(entry.subjectId??'')??'')===fold(question.subject!)):entries;
  const week=effortSummary(rows,period,zone,now.toISOString());
  const label=(id:string)=>names.get(id)??'Other';
  // Apportion at both boundaries, so the seven rounded days and the visible
  // subject totals still add up to the exact week page's displayed total.
  const byDate=partitionWholeMinutes(Object.fromEntries(week.daily.map(d=>[d.day,d.minutes])),week.displayMinutes);
  const byName=new Map<string,number>();
  const data=week.daily.map(({day})=>{
    const total=byDate.find(d=>d.id===day)?.minutes??0;
    const result=effortSummary(rows,{range:'day',days:[day],span:dayBounds(day,zone)},zone,now.toISOString());
    const parts=partitionWholeMinutes(Object.fromEntries(result.exactParts.map(p=>[p.id,p.minutes])),total);
    const amounts=new Map<string,number>();
    for (const part of parts) {
      const name=label(part.id);
      byName.set(name,(byName.get(name)??0)+part.minutes);
      amounts.set(name,(amounts.get(name)??0)+part.minutes);
    }
    return {date:day,total,amounts};
  });
  const series=[...byName].sort((a,b)=>b[1]-a[1]).map(([label,total])=>({label,total,colour:subjectColours(label).chart}));
  const days=data.map(({date,total,amounts})=>({date,total,parts:series.map(s=>amounts.get(s.label)??0)}));
  const title=week.displayMinutes ? formatDuration(week.displayMinutes)+(question.subject?' on '+question.subject:'')+' this week':'Nothing yet this week';
  return {kind:'studyTime',today:period.days[6],days,series,title,empty:!week.displayMinutes,
    description:'Counted are your timers and the time you wrote down, from '+weekday(period.days[0])+' to today.'};
}

export function grouped(answer:AnswerData,limit:number) {
  const {series,days}=answer;
  if (series.length<=limit) return {series,days};
  const rest=(parts:readonly number[])=>parts.slice(limit).reduce((a,b)=>a+b,0);
  return {series:[...series.slice(0,limit),{label:'Others',colour:'chart-stone',total:rest(series.map(s=>s.total))}],
    days:days.map(d=>({...d,parts:[...d.parts.slice(0,limit),rest(d.parts)]}))};
}

export function freeAnswer(question:Extract<Question,{kind:'freeTime'}>,input:PreviewInput,available:PlannerAvailability|null):AnswerData|null {
  const {from,through}=question;
  const today=dateOf(input.clock,input.zone);
  if (!available || available.timeZone!==input.zone || available.from>from || available.through<through) return null;
  const gaps=freeWindows({...available,from,through,now:new Date(input.clock).toISOString()});
  if (!gaps) return null;
  const days:AnswerDay[]=[];
  for (let date=from;date<=through;date=addDays(date,1)) {
    const total=gaps.filter(g=>dateOf(g.start,input.zone)===date)
      .reduce((sum,g)=>sum+Math.floor((Date.parse(g.end)-Date.parse(g.start))/60_000),0);
    days.push({date,total,parts:[total]});
  }
  const total=days.reduce((sum,d)=>sum+d.total,0);
  const hours={...DEFAULT_PLANNING,...available.planning};
  const day=through===today?'today':through===addDays(today,1)?'tomorrow':weekday(through);
  return {kind:'freeTime',today,days,series:[{label:'Free',colour:'chart-sea',total}],
    title:timeNumber(total)+' free '+(through!==from?'until ':'')+day,
    description:'Free is what lies between '+hours.window_start.replace(/^0/,'')+' and '+hours.window_end.replace(/^0/,'')+' and has nothing in your calendar.'};
}

export function spendingAnswer(question:Extract<Question,{kind:'spent'}>,input:PreviewInput):AnswerData|null {
  const {what}=question,{money}=input.known;
  if (!money?.enabled || money.locked) return null;
  const today=dateOf(input.clock,input.zone),from=today.slice(0,8)+'01';
  const title=' on '+what+' this month';
  const description='All you logged for '+what+' since the 1st, less what came back.';
  if (money.hidden) return {kind:'spent',today,series:[],days:[],title:hiddenAmount+title,description,hidden:true};
  const ledger=input.ledger;
  if (!ledger || ledger.mode==='live' && ledger.entries.length>=SNAPSHOT_ROW_LIMIT && !ledger.entries.some(e=>e.valueOn<from)) return null;
  const cancelled=new Set(ledger.entries.filter(e=>e.kind==='reversal' && e.status==='posted').map(e=>e.reversesEntryId));
  const daily=new Map<string,number>();
  for (const row of ledger.entries) {
    if (row.valueOn<from || row.valueOn>today || row.status!=='posted' || cancelled.has(row.id) ||
      (row.kind!=='expense' && row.kind!=='income') || fold(row.merchantText)!==fold(what)) continue;
    daily.set(row.valueOn,(daily.get(row.valueOn)??0)-row.amountMinor);
  }
  const days:AnswerDay[]=[];
  for (let date=from;date<=today;date=addDays(date,1)) {
    const total=daily.get(date)??0;
    days.push({date,total,parts:[total]});
  }
  const total=days.reduce((sum,d)=>sum+d.total,0);
  if (!Number.isSafeInteger(total)) return null;
  return {kind:'spent',today,series:[{label:what,colour:'chart-sea',total}],days,description,
    title:moneyText(total,{detail:total%100!==0})+title};
}
