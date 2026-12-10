import type {StudyEntryRecord} from '../../data/study/contract';
import {dayBounds,loggedMinutes} from '../../lib/effort';

/** Clip display spans to the owner day, retaining the complete record for edits. */
export function entriesForDay(entries:StudyEntryRecord[],day:string,zone:string){
 const range=dayBounds(day,zone),from=Date.parse(range.start),to=Date.parse(range.end);
 const rows=entries.flatMap(entry=>{
  const intervals=entry.intervals.flatMap(interval=>{
   if(!interval.end)return [];
   const start=Math.max(from,Date.parse(interval.start)),end=Math.min(to,Date.parse(interval.end));
   return end>start?[{...interval,start:new Date(start).toISOString(),end:new Date(end).toISOString()}]:[];
  }).sort((a,b)=>a.start.localeCompare(b.start));
  if(!intervals.length)return [];
  const effort={...entry,intervals};
  // A voided entry still shows its historical duration beside its Restore action.
  const minutes=loggedMinutes([{...effort,status:'saved'}],range,zone,range.end).minutes;
  const end=intervals.reduce((latest,span)=>span.end>latest?span.end:latest,intervals[0].end);
  return [{entry,effort,minutes,start:intervals[0].start,end}];
 });
 const counted=rows.filter(row=>!row.entry.voidedAt).map(row=>row.effort);
 return {rows,minutes:loggedMinutes(counted,range,zone,range.end).minutes};
}
