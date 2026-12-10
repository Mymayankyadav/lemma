import type {DeadlineDue} from '../../../data/deadlines/contract';
import type {TaskDue} from '../../../data/tasks/contract';
import {localClockInstant,localWallParts} from '../../time-log/local-time';

/** Change the civil date while retaining the owner's clock, including seconds and milliseconds. */
export function moveDueToDate(due:TaskDue,date:string,zone:string):DeadlineDue{
 if(due.kind!=='instant')return {kind:'date',date};
 const {day,clock}=localWallParts(due.at,zone);
 if(day===date)return due;
 const at=localClockInstant(date,clock,zone);
 if(!at)throw new Error('That due time does not exist on the selected day. Choose another date.');
 return {kind:'instant',at};
}
