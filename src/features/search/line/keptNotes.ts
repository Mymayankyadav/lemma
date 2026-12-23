import type {ParkedThought} from '../../../data/parked-thoughts/contract';
import type {QuickCapture} from '../../../data/quick-captures/contract';
import type {LineIconName} from '../../../ui/line/Icon';
import {newestNoteFirst} from '../../../data/notePaging';

export type KeptNote={id:string;sourceId:string;kind:'thought'|'note'|'capture';title:string;text:string;createdAt:string;
  detail:string;sign:LineIconName;version:number;thought?:ParkedThought;capture?:QuickCapture};
const capitalize=(words:string)=>words?words[0].toUpperCase()+words.slice(1):words;
/** The list names a note by its first words. Its complete text is kept for the reading view. */
export const noteTitle=(text:string)=>text.trim().split('\n')[0].split(/\s+/).slice(0,12).join(' ');
function calendarDay(at:Date,zone:string){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(at);
  const value=(name:string)=>Number(parts.find(part=>part.type===name)?.value);
  return Date.UTC(value('year'),value('month')-1,value('day'));
}
export function noteAge(createdAt:string,now:Date,zone:string):string{
  const at=new Date(createdAt),days=(calendarDay(now,zone)-calendarDay(at,zone))/86_400_000;
  if(days===0)return 'today';
  if(days===1)return 'yesterday';
  return new Intl.DateTimeFormat('en',{timeZone:zone,...(days>=2&&days<7?{weekday:'long' as const}:
    {day:'numeric' as const,month:'long' as const})}).format(at);
}
export function thoughtNote(thought:ParkedThought,now:Date,zone:string):KeptNote{
  return {id:'thought:'+thought.id,sourceId:thought.id,kind:'thought',title:noteTitle(thought.text),
    text:thought.text,createdAt:thought.createdAt,version:thought.version,sign:'spark',thought,
    detail:(thought.studyEntryId?'Parked during focus, ':'Parked, ')+noteAge(thought.createdAt,now,zone)};
}
export function captureNote(capture:QuickCapture,now:Date,zone:string):KeptNote{
  const photo=capture.attachments.some(file=>file.mime.startsWith('image/'));
  const file=capture.attachments.length>0;
  return {id:'capture:'+capture.id,sourceId:capture.id,kind:file?'capture':'note',
    title:noteTitle(capture.body)||capture.attachments[0]?.name||'A note',text:capture.body,
    createdAt:capture.createdAt,version:capture.version,sign:photo?'cam':file?'clip':'spark',capture,
    detail:(photo?'A photo. ':file?'A file. ':'A note. ')+capitalize(noteAge(capture.createdAt,now,zone))};
}
/** Repeated source pages and equal timestamps do not duplicate or reshuffle the notebook. */
export function mergeKeptNotes(...pages:readonly (readonly KeptNote[])[]):KeptNote[]{
  const rows=new Map<string,KeptNote>();
  for(const page of pages)for(const row of page)rows.set(row.id,row);
  return [...rows.values()].sort(newestNoteFirst);
}
