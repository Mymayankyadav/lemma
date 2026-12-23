import {taskRepeatDates, type TaskRepeatRule} from '../data/tasks/repeatDates';
import {parsedAction, type ReadContext, type ReadInput} from './types';
import {addDays, first, readDay, readTime, wall} from './words';

export interface TaskEveryValues {
  title:string;
  freq:TaskRepeatRule['freq'];
  interval:number;
  weekdays:number[];
  month_day:number|null;
  until:string|null;
  at:string|null;
  start:string;
}

const names=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const hindi=['somvar','mangalvar','budhvar','guruvar','shukravar','shanivar','ravivar'];
const weekdays=[...names.map(s=>s.toLowerCase()),...hindi];
const weekday='(?:'+weekdays.join('|')+')';
const week=new RegExp('\\b(?:every|each|har) (other )?('+weekday+'(?:(?:,\\s*| and | aur )'+weekday+')*)\\b','i');
const month=/\b(?:the |every |on the )?(first|second|third|last|\d{1,2}(?:st|nd|rd|th)?) of (?:each|every|the) month\b/i;
const daily=/\b(?:(?:every|each) (day|weekday)|daily|har (?:roz|din))\b/i;

function rule(v:TaskEveryValues):TaskRepeatRule {
  return {freq:v.freq,intervalN:v.interval,byWeekday:v.weekdays,byMonthday:v.month_day,untilDate:v.until};
}
function firstDate(v:TaskEveryValues, today:string, clock:string) {
  const from=v.at && v.at<=clock ? addDays(today,1) : today;
  return taskRepeatDates({...rule(v),intervalN:1,untilDate:null},from,addDays(from,31))[0];
}

function parse(line:string,c:ReadContext) {
  const weekly=week.exec(line),monthly=month.exec(line),each=daily.exec(line);
  const match=weekly ?? monthly ?? each;
  if(!match) return null;
  const days=weekly?weekly[2].toLowerCase().split(/,\s*| and | aur /).map(s=>weekdays.indexOf(s)%7+1):[];
  const md=monthly?.[1].toLowerCase();
  const monthDay=md ? md==='last'?31:['first','second','third'].indexOf(md)+1 || parseInt(md,10) : null;
  if(monthDay!==null && !(monthDay>=1 && monthDay<=31)) return null;
  const freq=weekly?'weekly':monthly?'monthly':each?.[1]?.toLowerCase()==='weekday'?'weekdays':'daily';
  const marks=[{field:'freq',start:match.index,end:match.index+match[0].length}];
  let text=line;
  function blank(start:number,end:number) {text=text.slice(0,start)+' '.repeat(end-start)+text.slice(end);}
  blank(match.index,match.index+match[0].length);
  const limit=/\b(?:until|through)\s+/i.exec(text);
  let until:string|null=null;
  if(limit) {
    const from=limit.index+limit[0].length;
    const date=readDay(text.slice(from),c);
    if(!date || date.start!==0) return null;
    until=date.value;
    marks.push({field:'until',start:limit.index,end:from+date.end});
    blank(limit.index,from+date.end);
  }
  const time=readTime(text,c.clock);
  if(time) {
    marks.push({field:'at',start:time.start,end:time.end});
    blank(time.start,time.end);
  }
  const title=first(text.replace(/^[\s,]+|[\s,]+$/g,'').replace(/\s+/g,' '));
  const v:TaskEveryValues={title,freq,weekdays:[...new Set(days)].sort(),interval:weekly?.[1]?2:1,
    month_day:monthDay,at:time?.value ?? null,until,start:''};
  v.start=firstDate(v,c.today,c.clock);
  return {values:v,marks,asks:title?[]:['title']};
}

function ordinal(d:number) {
  return d+((d>=11 && d<=13)?'th':({1:'st',2:'nd',3:'rd'} as Record<number,string>)[d%10] ?? 'th');
}
function recurrence(v:Partial<TaskEveryValues>) {
  if(v.freq==='weekly') return 'every '+(v.interval===2?'other ':'')+(v.weekdays ?? []).map(n=>names[n-1]).join(' and ');
  if(v.freq==='monthly') return 'the '+ordinal(v.month_day ?? 1)+' of the month';
  return v.freq==='weekdays'?'every weekday':'every day';
}
function dateLabel(date:string,now:ReadInput['clock'],zone:string) {
  const year=date.slice(0,4)===wall(now,zone).date.slice(0,4)?undefined:'numeric';
  return new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'long',year,timeZone:'UTC'}).format(new Date(date));
}
export function taskEveryWords(v:Partial<TaskEveryValues>,input:ReadInput) {
  const title=v.freq==='weekdays'?'Weekdays':v.freq==='weekly' && v.interval===1
    ? (v.weekdays ?? []).map(n=>names[n-1]+'s').join(' and '):first(recurrence(v));
  const date=(d:string)=>dateLabel(d,input.clock,input.zone);
  const detail=(v.title ?? '')+(v.at?' at '+v.at:'')+(v.start?', from '+date(v.start):'')+(v.until?' until '+date(v.until):'');
  return v.at ? {title,detail:detail+'. Leave out the time for a repeating task.',button:'Check time'} : {title,detail,button:'Add task'};
}
function refused(v:TaskEveryValues, now:Date, zone:string) {
  if(!v.title?.trim() || v.title.length>200) return 'Give the task a title of up to 200 letters.';
  if(v.at) return 'Repeating tasks can only have a day. Leave out the time.';
  const {date,time}=wall(now,zone);
  if(v.start!==firstDate(v,date,time)) return 'The first day changed. Read the line again.';
  if(v.until && v.until<v.start) return 'Choose an end on or after the first day.';
  return null;
}

export const taskEvery=parsedAction<TaskEveryValues>({
  name:'Add a repeating task',area:'tasks',says:['every Sunday, call home','every other friday, laundry'],
  class:'one-yes',undo:'tested',leaves:'account',offline:'needs',parse,
  needs:[{field:'title',slot:'text',ask:'What is there to do?'}],
  button:()=> 'Add task',tells:v=>v.title+', '+recurrence(v),touches:()=>null,
  async check(v,c) {
    const says=refused(v,c.now?.() ?? new Date(),c.zone);
    return says ? {ok:false,why:'not-allowed',says} : {ok:true};
  },
  async run(v,c) {
    const {createTaskSeries}=await import('../data/tasks/seriesStart');
    c.assertCurrent();
    const now=c.now?.() ?? new Date();
    const says=refused(v,now,c.zone);
    if(says) throw Error(says);
    const done=await createTaskSeries(v.title.trim(),rule(v),v.start,wall(now,c.zone).date,c.operationId,c.assertCurrent);
    const refresh=()=>{c.assertCurrent();c.invalidate?.(['tasks','home','calendar']);};
    refresh();
    return {...done,message:v.title+', '+recurrence(v),undo:async()=>{await done.undo();refresh();}};
  },
});
