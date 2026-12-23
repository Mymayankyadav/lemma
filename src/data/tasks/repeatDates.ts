import {LemmaError} from '../api';

export interface TaskRepeatRule {
 freq: 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'custom';
 intervalN?: number;
 /** ISO weekdays 1–7 (Monday–Sunday). */
 byWeekday?: number[];
 byMonthday?: number | null;
 untilDate?: string | null;
}

export interface TaskSeriesRecord {
 id: string;
 version: number;
 status: 'active' | 'stopped';
 startDate: string;
 skippedDates: string[];
 rule: TaskRepeatRule;
}

const day = 86_400_000;
const iso = (at:number) => new Date(at).toISOString().slice(0,10);
const weekday = (date:Date) => date.getUTCDay() || 7;
const civil = (value:string) => typeof value === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && iso(Date.parse(value)) === value;

export function taskRepeatPatch(rule:TaskRepeatRule) {
  const invalid = () => new LemmaError('invalid','Invalid repeat rule');
  if (!rule || typeof rule !== 'object' || Object.keys(rule).some(key =>
    !['freq','intervalN','byWeekday','byMonthday','untilDate'].includes(key))) throw invalid();
  const {freq,intervalN:n=1,byWeekday:days=[],byMonthday:md=null,untilDate:until=null}=rule;
  if (!['daily','weekdays','weekly','monthly','custom'].includes(freq) ||
      !Number.isInteger(n) || n<1 || n>365 || (freq==='daily' || freq==='weekdays') && n!==1 ||
      !Array.isArray(days) || days.length>7 || days.length && freq!=='weekly' ||
      days.some(d => !Number.isInteger(d) || d<1 || d>7) || new Set(days).size!==days.length ||
      md!==null && (freq!=='monthly' || !Number.isInteger(md) || md<1 || md>31) ||
      until!==null && !civil(until)) throw invalid();
  return {freq,interval_n:n,by_weekday:[...days].sort(),by_monthday:md,until_date:until};
}

/** Civil-day mirror of task_series_dates, including the final short month.
 * UTC here numbers calendar days. Local clock changes never add or lose one. */
export function taskRepeatDates(rule:TaskRepeatRule, start:string, through:string, from=start):string[] {
  const {freq,interval_n:n,by_weekday:days,by_monthday:md,until_date:until}=taskRepeatPatch(rule);
  if (!civil(start) || !civil(through) || !civil(from) || until!==null && until<start) {
    throw new LemmaError('invalid','Invalid repeat dates');
  }
  const first = new Date(start);
  const firstDay=weekday(first);
  if (!days.length) days.push(firstDay);
  const lo=Date.parse(from>start?from:start);
  const hi=Math.min(Date.parse(until && until<through ? until : through),lo+800*day);
  const dates:string[]=[];
  for (let at=lo;at<=hi;at+=day) {
    const d=new Date(at);
    const elapsed=(at-first.getTime())/day;
    const wd=weekday(d);
    const months=(d.getUTCFullYear()-first.getUTCFullYear())*12+d.getUTCMonth()-first.getUTCMonth();
    const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
    if (freq==='daily' || freq==='weekdays' && wd<=5 || freq==='custom' && elapsed%n===0 ||
        freq==='weekly' && ((elapsed+firstDay-wd)/7)%n===0 && days.includes(wd) ||
        freq==='monthly' && months%n===0 && d.getUTCDate()===Math.min(md??first.getUTCDate(),last)) dates.push(iso(at));
  }
  return dates;
}
