import type {ClosedStudyIntervalInput} from '../../data/study/contract';
import {localClockInstant,localWallParts} from './local-time';

export interface LocalIntervalRow {
  kind:'focus'|'break';
  startDay:string;
  startTime:string;
  endDay:string;
  endTime:string;
  originalStart?:string;
  originalEnd?:string;
}

/** Wall fields alone identify the first occurrence of a repeated clock time. */
function needsOriginal(instant:string,wall:{day:string;clock:string},zone:string){
  const resolved=localClockInstant(wall.day,wall.clock,zone);
  return resolved===null||Date.parse(resolved)!==Date.parse(instant);
}

function resolveEndpoint(day:string,time:string,zone:string,original?:string):string|null{
  if(original){
    const wall=localWallParts(original,zone);
    if(wall.day===day&&wall.clock===time)return original;
  }
  return localClockInstant(day,time,zone,original);
}

/** Convert persisted instants into editable owner-local wall-clock rows. */
export function intervalRows(
  intervals:ClosedStudyIntervalInput[],zone:string,
):LocalIntervalRow[]{
  return intervals.map(interval=>{
    const start=localWallParts(interval.start,zone);
    const end=localWallParts(interval.end,zone);
    const row:LocalIntervalRow={kind:interval.kind,startDay:start.day,startTime:start.clock,endDay:end.day,endTime:end.clock};
    if(needsOriginal(interval.start,start,zone))row.originalStart=interval.start;
    if(needsOriginal(interval.end,end,zone))row.originalEnd=interval.end;
    return row;
  });
}

/** Validate rows independently so the UI can attach an error to its row. */
export function intervalsFromRows(
  rows:LocalIntervalRow[],zone:string,
):{intervals:ClosedStudyIntervalInput[];errors:(string|null)[]}{
  const errors:(string|null)[]=rows.map(()=>null);
  const intervals:ClosedStudyIntervalInput[]=[];
  rows.forEach((row,index)=>{
    const start=resolveEndpoint(row.startDay,row.startTime,zone,row.originalStart);
    const end=resolveEndpoint(row.endDay,row.endTime,zone,row.originalEnd);
    if(!start||!end){errors[index]='Choose valid local start and end times.';return;}
    if(Date.parse(end)<=Date.parse(start)){
      errors[index]='End must follow start.';return;
    }
    intervals.push({kind:row.kind,start,end});
  });
  if(rows.length===0)return {intervals,errors:['Add at least one interval']};
  if(errors.some(Boolean))return {intervals:[],errors};
  return {intervals,errors};
}
