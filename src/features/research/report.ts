import {authGeneration} from '../../data/authBoundary';
import type {CalendarBlockRecord,StudyApi} from '../../data/study/contract';
import {instantInZone} from '../calendar/block-sheet/blockTime';
import {validDayKey} from '../calendar/model';
import type {ResearchSourceRow} from './model';

const unescape = (value:string)=>value.replace(/\\([\\`*_{}[\]()<>#+\-.!|~&:@])/g,'$1');
export function sourceLink(source:ResearchSourceRow) {
  if (source.status!=='read') return null;
  try {
    const url = new URL(source.url);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
const monthNames='jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
function dateIn(text:string) {
  const iso=text.match(/\b\d{4}-\d\d-\d\d\b/)?.[0];
  if (iso) return validDayKey(iso)?iso:null;
  const match=text.match(/\b(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* (\d{4})\b/i);
  if (!match) return null;
  const day=match[3]+'-'+String(monthNames.indexOf(match[2].toLowerCase())+1).padStart(2,'0')+'-'+match[1].padStart(2,'0');
  return validDayKey(day)?day:null;
}

/** Read only the gateway's numbered evidence format. A link in a model's
 * prose is never a destination or the basis of a calendar proposal. */
export function reportView(markdown:string,sources:ResearchSourceRow[]) {
  const parts=markdown.split(/^## /m).slice(1);
  const section=(name:string)=>parts.find(block=>block.startsWith(name+'\n'))?.slice(name.length).trim()??'';
  const citations = new Map<number,ResearchSourceRow>();
  for (const line of section('Sources').split('\n')) {
    const fields=line.match(/^(\d+)\. \[.*\]\(<([^>]+)>\) \(accessed \d{4}-\d{2}-\d{2}\)$/);
    if (!fields) continue;
    const source=sources.find(row=>sourceLink(row)===fields[2]);
    if (source) citations.set(Number(fields[1]),source);
  }
  const parse=(line:string)=>{
    const refs:number[]=[];
    const text=unescape(line.replace(/^- /,'').replace(/\[\\\[(\d+)\\\]\]\(<[^>]+>\)/g,(_,n)=>{
      if (citations.has(Number(n)) && !refs.includes(Number(n))) refs.push(Number(n));
      return '';
    }).trim());
    return {text,refs};
  };
  const rows=section('Findings').split('\n').filter(Boolean).map(parse);
  const notes=['Disagreements','What could not be verified'].flatMap(name=>
    section(name).split('\n').filter(line=>line.startsWith('- ')).map(parse));
  const entries=rows.flatMap(({text,refs})=>{
    const date=dateIn(text);
    return refs.length && date ? [{date,title:text.slice(0,200)}] : [];
  });
  return {summary:unescape(section('Summary')) || markdown,rows,notes,citations,entries};
}

type Calendar = Pick<StudyApi,'createCalendarBlock'|'deleteCalendarBlock'>;
export type SavedEntry = Pick<CalendarBlockRecord,'id'|'version'>;
export async function putDates(api:Calendar,zone:string,entries:{date:string;title:string}[],
    save:(items:SavedEntry[])=>void) {
  const generation=authGeneration(), added:SavedEntry[]=[];
  for (const entry of entries) {
    const startsAt=instantInZone(entry.date+'T09:00',zone);
    if (!startsAt || generation!==authGeneration()) throw Error('Calendar unavailable');
    const endsAt=new Date(Date.parse(startsAt)+30*60000).toISOString();
    const {record}=await api.createCalendarBlock({kind:'busy',title:entry.title,startsAt,endsAt,timeZone:zone});
    added.push({id:record.id,version:record.version});
    save([...added]);
  }
}

export async function undoDates(api:Calendar,items:SavedEntry[],save:(items:SavedEntry[])=>void) {
  const generation=authGeneration();
  for (let i=items.length-1;i>=0;i--) {
    if (generation!==authGeneration()) throw Error('Calendar unavailable');
    await api.deleteCalendarBlock(items[i].id,items[i].version);
    save(items.slice(0,i));
  }
}
