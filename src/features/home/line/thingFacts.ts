import {getStudyApi} from '../../../data/study';
import type {TaskRecord} from '../../../data/tasks/contract';
import {dayBounds} from '../../../lib/effort';
import {deviceBusyBlocks} from '../../../platform/calendar';
import {dateOf} from '../../../ui/line/words';
import {shiftDay} from '../../calendar/model';
import {planTaskPlacements,type PlannerAvailability,type PlannerResult} from '../../planner/model';
import {dueDay} from '../../tasks/v7/tasksModel';
import type {DayItem} from './dayThings';
import type {Origin} from './origin';

export type Room={kind:'whole'|'split';preview:PlannerResult}|{kind:'none'|'unknown'|'length'};
export type ThingFacts={
  item:DayItem;
  zone:string;
  now:number;
  task?:TaskRecord;
  slug?:string;
  room?:Room;
  origin?:Origin;
  file?:{id:string;title:string;pages?:number|null};
  messageId?:string;
};

export function beforePhoneBusy(rows:readonly {startsAt:string;endsAt:string}[]|undefined,now:number){
  const first=rows?.filter(row=>Date.parse(row.endsAt)>now)
    .reduce((next,row)=>Math.min(next,Date.parse(row.startsAt)),Infinity);
  return first!=null&&Number.isFinite(first)?Math.min(90,Math.max(0,5*Math.floor((first-now)/300000))):undefined;
}

export function minutesLeft(task:TaskRecord):number|null{
  const total=task.estimateMinutes,parts=task.parts;
  if(!total||!parts?.length)return total;
  const remaining=parts.filter(p=>!p.done).length;
  return Math.ceil(total*remaining/(parts.length*5))*5;
}

export function findRoom(task:TaskRecord,input:PlannerAvailability|null):Room{
  const minutes=minutesLeft(task);
  if(!minutes)return {kind:'length'};
  if(!input)return {kind:'unknown'};
  const original={id:task.id,priority:task.priority,due:task.due,estimateMinutes:minutes};
  const preview=planTaskPlacements({...input,tasks:[original]});
  if(preview.placements.length===1)return {kind:'whole',preview};
  if(preview.days.some(d=>d.capacityMinutes===null))return {kind:'unknown'};
  if(minutes%2===0){
    const half=minutes/2;
    const divided=planTaskPlacements({...input,tasks:[1,2].map(part=>({
      ...original,id:task.id+'-'+part,estimateMinutes:half,
    }))});
    if(divided.placements.length===2)return {kind:'split',preview:{
      ...divided,placedTaskIds:[task.id],placements:divided.placements.map((p,i)=>({...p,taskId:task.id,part:i+1})),
    }};
  }
  return {kind:'none'};
}

/** Device blocks are calculation inputs only. They never enter the owner's commit snapshot. */
export async function readRoom(task:TaskRecord,now:number,zone:string,planning:PlannerAvailability['planning']){
  const from=dateOf(now,zone),through=shiftDay(from,30);
  const end=dueDay(task,zone);
  const last=end&&end>=from&&end<through?end:through;
  const range={start:dayBounds(from,zone).start,end:dayBounds(last,zone).end};
  const scan={start:shiftDay(from,-2)+'T00:00:00Z',end:shiftDay(last,2)+'T00:00:00Z'};
  const study=getStudyApi();
  const [blocks,entries,privateHours]=await Promise.all([
    study.listCalendarBlocks(scan),study.listStudyEntries(scan),deviceBusyBlocks(range.start,range.end,zone),
  ]);
  const room=findRoom(task,{from,through:last,timeZone:zone,planning,blocks:[...blocks,...privateHours],
    savedEntries:entries,now:new Date(now).toISOString()});
  return {room,snapshot:{from,through:last,zone,tasks:[task],blocks,entries}};
}
