import type {LineWaiting} from '../../../data/outbox';
import type {TaskDue,TaskRecord} from '../../../data/tasks/contract';
import {clock,dateOf,day} from '../../../ui/line/words';
import {instantInZone} from '../../calendar/block-sheet/blockTime';
import type {DayConflict} from './night';

type Loaded=Pick<TaskRecord,'id'|'version'|'status'|'due'>;
type Decision={kind:'matched'|'replay'|'review'|'unavailable'}|
  {kind:'choose';expectedVersion:number;due:TaskDue;conflict:Omit<DayConflict,'retry'>};

function dueWords(due:TaskDue,now:number,zone:string){
  if(due.kind==='none')return 'No date';
  if(due.kind==='date')return day(due.date,now,zone);
  return day(due.at,now,zone)+' at '+clock(due.at,{zone});
}

/** A newer receipt never authorizes overwriting a remote edit. The new version is for an explicit choice only. */
export function waitingTask(owner:string|null,job:LineWaiting,current:Loaded|null,now:number):Decision{
  if(!owner||job.owner!==owner)return {kind:'unavailable'};
  const {part,zone}=job;
  if(part.action!=='taskMove'&&part.action!=='taskDone')return {kind:'unavailable'};
  const known=part.values.task;
  if(!known||!current||known.id!==current.id||current.status==='cancelled'||
      !Number.isSafeInteger(known.version)||known.version<1||current.version<known.version)return {kind:'review'};
  if(part.action==='taskDone'){
    if(current.status==='completed')return {kind:'matched'};
    return {kind:current.version===known.version?'replay':'review'};
  }
  if(current.status==='completed')return {kind:'review'};
  const {date,time}=part.values;
  if(!date||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||
      new Date(date).toISOString().slice(0,10)!==date)return {kind:'review'};
  const at=time?instantInZone(date+'T'+time,zone):null;
  if(time&&!at)return {kind:'review'};
  const due:TaskDue=at?{kind:'instant',at}:{kind:'date',date};
  const before=current.due;
  if((due.kind==='date'&&before.kind==='date'&&date===before.date)||
    (due.kind==='instant'&&before.kind==='instant'&&Date.parse(due.at)===Date.parse(before.at)))return {kind:'matched'};
  if(current.version===known.version)return {kind:'replay'};
  const key='task:'+current.id;
  const conflict:Omit<DayConflict,'retry'>=due.kind==='instant'&&before.kind==='instant'&&
    dateOf(before.at,zone)===dateOf(due.at,zone)?
    {key,field:'clock',here:due.at,there:before.at}:
    {key,field:'due',here:dueWords(due,now,zone),there:dueWords(before,now,zone)};
  return {kind:'choose',expectedVersion:current.version,due,conflict};
}
