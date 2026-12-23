import {deviceBusyBlocks} from '../../../platform/calendar';
import {getApi} from '../../../data';
import {readCapacityOverrides} from '../../../data/adaptive/capacity-override';
import {dayBounds} from '../../../lib/effort';
import {shiftDay} from '../../calendar/model';
import {planTaskPlacements} from '../../planner/model';
import {dueDay} from '../../tasks/v7/tasksModel';
import {getStudyApi} from '../../../data/study';
import type {CalendarBlockRecord} from '../../../data/study/contract';
import {getTaskApi} from '../../../data/tasks';
import {dateOf} from '../../../ui/line/words';
import {moveDueToDate} from '../../calendar/deadlines/moveDueToDate';
import {localClockInstant, localWallParts} from '../../time-log/local-time';
import {todayActionScope} from '../v7/todayNeedsYouActions';
import {daysApart, type DayFacts, type DayThings, type Thing} from './dayThings';
import type {DayRecords, Undo} from './actions';

export function canMove(item:Thing) {
  return item.state !== 'done' && (item.kind === 'task' ||
    (item.kind === 'block' && item.study && !item.tutor && !!item.id));
}

export function threeThatMatter(facts:DayFacts, projection:DayThings) {
  const today = dateOf(facts.now,facts.zone);
  const open = projection.things.filter(item=>item.state !== 'done');
  const toExam = facts.exam ? daysApart(today,facts.exam.date) : Infinity;
  const exam = toExam >= 0 && toExam <= 14;
  const remaining = Math.max(0,Math.min(facts.windowLeft ?? Infinity,
    (facts.capacity ?? Infinity) - (facts.logged ?? 0)));
  const estimate = open.reduce((sum,item)=>sum + (item.study || item.kind !== 'block' ? item.minutes ?? 0 : 0),0);
  const crowded = open.length > 15 || estimate > remaining || (exam && (facts.behind ?? 0)>0);
  const weight = (item:Thing) => {
    if (item.kind === 'exam' || (item.kind === 'task' && item.due === today && item.at)) return 0;
    if (exam && (item.key === facts.examStep || item.subject === facts.exam?.subject)) return 1;
    return 2;
  };
  const order = [...open].sort((a,b) => weight(a)-weight(b) ||
    (a.due ?? today).localeCompare(b.due ?? today) || (a.at ?? 'z').localeCompare(b.at ?? 'z'));
  const keep:Thing[]=[];
  let room = remaining;
  for (const item of order) {
    if (keep.length === 3) break;
    if ((item.minutes ?? 0) > room) continue;
    keep.push(item);
    room -= item.minutes ?? 0;
  }
  if (toExam===1 && facts.bedtime) {
    const sleep:Thing={key:'sleep',kind:'plan',title:'Sleep by ' + facts.bedtime,second:'tonight',
      tick:false,open:'/settings',state:'open'};
    keep.splice(2,1,sleep);
  }
  return {crowded, keep, move:open.filter(item=>canMove(item) && !keep.includes(item)), estimate, remaining};
}

export function destination(candidates:readonly {date:string; minutes:number}[], move:readonly Thing[]) {
  const need = Math.max(1,move.reduce((n,item)=>n + (item.minutes ?? 0),0));
  return candidates.find(day=>day.minutes>=need)?.date;
}

export function placeOn(block:CalendarBlockRecord, day:string, zone:string, occupied:readonly CalendarBlockRecord[]) {
  const from=localWallParts(block.startsAt,zone), to=localWallParts(block.endsAt,zone);
  const date=new Date(day);
  date.setUTCDate(date.getUTCDate()+daysApart(from.day,to.day));
  const startsAt=localClockInstant(day,from.clock,zone);
  const endsAt=localClockInstant(date.toISOString().slice(0,10),to.clock,zone);
  if (!startsAt || !endsAt || occupied.some(value=>value.status!=='cancelled' &&
    Date.parse(value.startsAt)<Date.parse(endsAt) && Date.parse(value.endsAt)>Date.parse(startsAt))) return;
  return {startsAt,endsAt};
}

export async function moveTogether(items:readonly Thing[], records:DayRecords, date:string, zone:string,
  busy:readonly CalendarBlockRecord[],assertCurrent?:()=>void) {
  const tasks=getTaskApi(), study=getStudyApi(), current=todayActionScope();
  const occupied=[...busy];
  const changes:Undo[]=[];
  const taskVersions=new Map<string,number>(), blockVersions=new Map<string,number>();
  function check(){
    assertCurrent?.();
    if(!current())throw Error('Reopen Today.');
  }
  async function preflight(){
    check();
    for(const [id,version] of taskVersions){
      const row=await tasks.getTask(id);
      check();
      if(row?.version!==version)throw Error('A task changed.');
    }
    if(blockVersions.size){
      const original=records.blocks.filter(b=>blockVersions.has(b.id));
      const range=dayBounds(date,zone);
      const fresh=await study.listCalendarBlocks({start:[range.start,...original.map(b=>b.startsAt)].sort()[0],end:range.end});
      check();
      for(const [id,version] of blockVersions){
        if(fresh.find(b=>b.id===id)?.version!==version)throw Error('A block changed.');
      }
    }
  }
  const undo=async()=>{
    while (changes.length) {
      check();
      await changes.at(-1)!();
      changes.pop();
    }
  };
  let moved=0;
  try {
    for(const item of items.filter(canMove)) {
      check();
      if(item.kind==='task') {
        const task=records.tasks.find(row=>row.id===item.id);
        if (!task || task.version !== item.version) throw Error('The task changed.');
        const receipt=await tasks.updateTask(task.id,task.version,{due:moveDueToDate(task.due,date,zone)});
        taskVersions.set(task.id,receipt.record.version);
        changes.push(async()=>{ await tasks.updateTask(task.id,receipt.record.version,{due:task.due}); });
      } else {
        const block=records.blocks.find(row=>row.id===item.id);
        if (!block || block.version !== item.version) throw Error('The block changed.');
        const time=placeOn(block,date,zone,occupied);
        if (!time) {
          const next=await tasks.createTask({title:block.title,estimateMinutes:item.minutes,
            subjectId:block.subjectId,projectId:block.projectId,due:{kind:'date',date}});
          taskVersions.set(next.record.id,next.record.version);
          changes.push(async()=>{await tasks.deleteTask(next.record.id,next.record.version);});
        }
        check();
        const next=await study.updateCalendarBlock(block.id,block.version,time ?? {status:'cancelled'});
        blockVersions.set(block.id,next.record.version);
        if(time) occupied.push(next.record);
        changes.push(async()=>{await study.updateCalendarBlock(block.id,next.record.version,
          time ? {startsAt:block.startsAt,endsAt:block.endsAt} : {status:block.status});});
      }
      moved++;
    }
    return {moved,preflight,undo:async()=>{await preflight();await undo();}};
  } catch (error) {await undo();throw error;}
}

/** Occupied blocks and work already due on the destination day consume room. */
export async function moveWithRoom(items:readonly Thing[],records:DayRecords,day:string,zone:string,
  assertCurrent?:()=>void,onlyTomorrow=false) {
  const current=todayActionScope();
  const from=shiftDay(day,1),through=onlyTomorrow?from:shiftDay(day,28);
  const span={start:dayBounds(from,zone).start,end:dayBounds(through,zone).end};
  const [calendar,overrides,settings,phone]=await Promise.all([
    getStudyApi().listCalendarBlocks(span),readCapacityOverrides(from,through),getApi().getSettings(),deviceBusyBlocks(span.start,span.end,zone),
  ]);
  const blocks=[...calendar,...phone];
  const plan=planTaskPlacements({from,through,timeZone:zone,planning:settings.planning,blocks,tasks:[]});
  const days=plan.days.map(({date,remainingMinutes})=>{
    const due=records.tasks.filter(t=>!t.completedAt&&t.status!=='cancelled'&&dueDay(t,zone)===date);
    const reserved=due.reduce((sum,t)=>sum+(t.estimateMinutes??0),0);
    return {date,minutes:Math.min(remainingMinutes??0,overrides[date]??Infinity)-reserved};
  });
  const date=onlyTomorrow?from:destination(days,items);
  if(!date)throw Error('No day has enough room.');
  assertCurrent?.();
  if(!current())throw Error('Reopen Today.');
  return {...await moveTogether(items,records,date,zone,blocks,assertCurrent),date};
}

export function notToday(storage:Pick<Storage,'getItem'>,key:string|null,day:string):Set<string>{
  if(!key)return new Set();
  try{
    const record=JSON.parse(storage.getItem(key)??'null');
    if(record?.date===day&&Array.isArray(record.ids))return new Set(record.ids.filter((id:unknown)=>typeof id==='string'));
  } catch { /* A missing cache should leave all tasks visible. */ }
  return new Set();
}
export function deferTask(storage:Pick<Storage,'getItem'|'setItem'>,key:string,day:string,id:string){
  const ids=notToday(storage,key,day);
  storage.setItem(key,JSON.stringify({date:day,ids:[...ids.add(id)]}));
  return ()=>{
    const fresh=notToday(storage,key,day);
    if(fresh.delete(id))storage.setItem(key,JSON.stringify({date:day,ids:[...fresh]}));
  };
}
