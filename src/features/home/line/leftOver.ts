import {getDayPlanApi} from '../../../data/day-plans';
import type {DayPlanRecord} from '../../../data/day-plans/contract';
import {getThoughtApi} from '../../../data/parked-thoughts';
import {getStudyApi} from '../../../data/study';
import type {CalendarBlockRecord} from '../../../data/study/contract';
import {getTaskApi} from '../../../data/tasks';
import {dateOf, initial, number} from '../../../ui/line/words';
import {blockTomorrow, closeDayRecord, nextDay, type LooseEnd} from '../../ritual/v7/closeModel';
import {todayActionScope} from '../v7/todayNeedsYouActions';
import type {Undo} from './actions';
import {itemTitle, type DayItem} from './dayThings';

export function leftWords(items: readonly DayItem[], day: string) {
  if (!items.length) return;
  const words = (n:number) => number(n,{in:'sentence'});
  const names = items.slice(0,2).map(item => item.kind === 'thought' ? 'a thought' : itemTitle(item));
  const rest = items.length - names.length;
  return {title: initial(words(items.length)) + (items.length === 1 ? ' thing is' : ' things are') + ' left from ' + day + '.',
    sub: names.join(names[0]?.includes(',') ? ', and ' : ' and ') + (rest ? ' and ' + words(rest) + ' more' : '')};
}

export async function sendThought(item: DayItem, tomorrow: boolean, now:number, zone:string): Promise<Undo> {
  const thoughts = getThoughtApi(), current = todayActionScope();
  if (!item.id || !item.version) throw Error('This thought changed.');
  const id = item.id;
  if (tomorrow) {
    const result = await thoughts.convertToTask(id,item.version,{
      title:Array.from(item.title).slice(0,120).join(''), body:item.title,
      due:{kind:'date',date:nextDay(dateOf(now,zone))},
    });
    const {task,thought} = result.record;
    return async () => {
      if (!current()) return;
      await getTaskApi().deleteTask(task.id,task.version);
      if (current()) await thoughts.reopenThought(id,thought.version);
    };
  }
  const dismissed = (await thoughts.dismissThought(id,item.version)).record;
  return async () => { if (current()) await thoughts.reopenThought(id,dismissed.version); };
}

export function newTime(block: CalendarBlockRecord, now: number, zone: string, occupied: readonly CalendarBlockRecord[]) {
  let time: ReturnType<typeof blockTomorrow>;
  try { time = blockTomorrow(block,zone); } catch { return; }
  if (Date.parse(time.startsAt) <= now || occupied.some(other => other.status !== 'cancelled' &&
    Date.parse(other.startsAt) < Date.parse(time.endsAt) && Date.parse(other.endsAt) > Date.parse(time.startsAt))) return;
  return time;
}

export async function finishYesterday(input: {date:string;zone:string;plan:DayPlanRecord|null; ends:LooseEnd[];
  blocks:readonly CalendarBlockRecord[];now:number}, bring: boolean): Promise<Undo> {
  const {date,zone,plan,ends,blocks,now} = input;
  if (!ends.length || plan?.status === 'closed') throw Error('There is nothing left.');
  const current = todayActionScope();
  const study = getStudyApi(), tasks = getTaskApi(), plans = getDayPlanApi();
  const reversals: Undo[] = [], occupied = [...blocks];
  const reverse = async () => {
    while (current() && reversals.length) {
      await reversals[reversals.length - 1]();
      reversals.pop();
    }
  };
  const today = {kind:'date' as const,date:nextDay(date)};
  try {
    for (const end of ends) {
      if (!current()) throw Error('Reopen Today.');
      if (end.kind === 'task') {
        const task = await tasks.updateTask(end.id,end.task.version,{due:bring ? today : {kind:'none'}});
        reversals.push(async () => { await tasks.updateTask(end.id,task.record.version,{due:end.task.due}); });
      } else if (end.kind === 'thought') {
        if (!bring) reversals.push(await sendThought({kind:'thought',key:end.id,id:end.id,title:end.title,
          version:end.thought.version},false,now,zone));
      } else {
        const {block} = end;
        const time = bring ? newTime(block,now,zone,occupied) : undefined;
        if (bring && !time) {
          const task = await tasks.createTask({title:block.title,due:today,
            estimateMinutes:Math.round((Date.parse(block.endsAt) - Date.parse(block.startsAt))/60000),subjectId:block.subjectId});
          reversals.push(async () => { await tasks.deleteTask(task.record.id,task.record.version); });
        }
        if (!current()) throw Error('Reopen Today.');
        const result = (await study.updateCalendarBlock(block.id,block.version,time ?? {status:'cancelled'})).record;
        if (time) occupied.push(result);
        reversals.push(async () => {
          await study.updateCalendarBlock(block.id,result.version,
            time ? {startsAt:block.startsAt,endsAt:block.endsAt} : {status:block.status});
        });
      }
    }
    if (!current()) throw Error('Reopen Today.');
    const closed = await closeDayRecord(plans,{plan,date,zone,aim:'',first:'',taskIds:[]});
    reversals.push(async () => { await plans.reopenPlan(closed.id,closed.version); });
    return reverse;
  } catch (error) {
    await reverse();
    throw error;
  }
}
