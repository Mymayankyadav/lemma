import {civilTimeParts,DAY} from '../calendar';
import {effectiveFocusSpans} from '../studyTime';
import type { ActiveEffort, Occupied, Range, StudyEntry } from './types';
export type { ActiveEffort, Occupied, Range, StudyEntry } from './types';

const ms = (s: string) => new Date(s).getTime();
const minutes = (n: number) => n / 60000;
type Span = [number, number];
const valid = ([a,b]: Span) => Number.isFinite(a) && Number.isFinite(b) && b > a;
function union(spans: Span[]): Span[] {
  const sorted = spans.filter(valid).sort((a,b) => a[0]-b[0]);
  const out: Span[] = [];
  for (const [a,b] of sorted) {
    const last = out[out.length-1];
    if (last && a <= last[1]) last[1] = Math.max(last[1],b);
    else out.push([a,b]);
  }
  return out;
}
const duration = (spans: Span[]) => minutes(union(spans).reduce((n,[a,b]) => n+b-a,0));
function subtract(source: Span[], excluded: Span[]): Span[] {
  let remaining = union(source);
  for (const [a,b] of union(excluded)) {
    remaining = remaining.flatMap(([s,e]): Span[] => {
      if (e <= a || s >= b) return [[s,e]];
      const fragments: Span[] = [[s,Math.min(e,a)],[Math.max(s,b),e]];
      return fragments.filter(valid);
    });
  }
  return remaining;
}
function clip(spans: Span[], a: number, b: number): Span[] {
  return spans.map(([s,e]): Span => [Math.max(s,a),Math.min(e,b)]).filter(valid);
}
function entrySpans(entries: StudyEntry[], range: Range, now: string) {
  const seen = new Set<string>(), focus: Span[] = [], breaks: Span[] = [], future: Span[] = [];
  for (const e of entries) {
    if (seen.has(e.id) || e.status !== 'saved') continue;
    seen.add(e.id);
    breaks.push(...e.intervals.filter(i=>i.kind==='break').map(i=>[ms(i.start),ms(i.end)] as Span));
    const spans=effectiveFocusSpans(e,ms(now));focus.push(...spans);future.push(...spans);
  }
  const a=ms(range.start), b=ms(range.end), t=ms(now);
  return { past: subtract(clip(focus,a,Math.min(b,t)),breaks), future: subtract(clip(future,Math.max(a,t),b),breaks) };
}
export function loggedMinutes(entries: StudyEntry[], range: Range, zone: string, now: string) {
  void zone;
  const {past,future}=entrySpans(entries,range,now);
  return { minutes: duration(past), futureMinutes: duration(future) };
}
export function inProgressMinutes(active: ActiveEffort | null, now: string): number {
  if (!active) return 0;
  // A paused or breaking timer stops advancing, but earlier focus still counts.
  // Without interval history there is no duration to reconstruct in those phases.
  if (!active.intervals && (active.phase === 'break' || active.phase === 'paused')) return 0;
  const cap = Math.max(0,active.focusMinutes);
  const spans: Span[] = active.intervals
    ? subtract(
        active.intervals.filter(i=>i.kind !== 'break').map(i=>[ms(i.start),Math.min(ms(i.end),ms(now))] as Span),
        active.intervals.filter(i=>i.kind === 'break').map(i=>[ms(i.start),Math.min(ms(i.end),ms(now))] as Span)
      )
    : [[ms(active.startedAt),ms(now)]];
  return Math.min(cap,duration(spans));
}
export function capacityStack(logged: Occupied[], busy: Occupied[], planned: Occupied[], day: Range) {
  const bounds: Span = [ms(day.start),ms(day.end)];
  const toSpans=(xs:Occupied[])=>clip(xs.map(x=>[ms(x.start),ms(x.end)] as Span),bounds[0],bounds[1]);
  const l=union(toSpans(logged)), b=subtract(toSpans(busy),l), p=subtract(toSpans(planned),[...l,...b]);
  return { logged:duration(l),busy:duration(b),planned:duration(p),free:Math.max(0,minutes(bounds[1]-bounds[0])-duration([...l,...b,...p])) };
}
export function subjectPartition(entries: StudyEntry[], range: Range, zone: string, now: string = range.end) {
  void zone;
  const result: Record<string,number> = {};
  const assigned: Span[] = [], seen = new Set<string>();
  const saved = entries.filter(entry => {
    if (entry.status !== 'saved' || seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  });
  const breaks: Span[] = saved.flatMap(entry =>
    entry.intervals.filter(i => i.kind === 'break').map(i => [ms(i.start), ms(i.end)] as Span)
  );
  for (const entry of saved) {
    const focus=effectiveFocusSpans(entry,ms(now));
    const spans=subtract(subtract(clip(focus,ms(range.start),Math.min(ms(range.end),ms(now))),breaks),assigned);
    const key=entry.subjectId || 'unassigned';
    result[key]=(result[key]||0)+duration(spans);
    assigned.push(...spans);
  }
  return result;
}
// A six-month chart uses adjacent civil days repeatedly. Cache only their UTC boundaries.
const midnightCache=new Map<string,string>();
function midnight(date:string,zone:string):string {
  const key=zone+'|'+date;
  const saved=midnightCache.get(key);
  if(saved!==undefined)return saved;
  const [y,m,d]=date.split('-').map(Number);
  const target=Date.UTC(y,m-1,d);
  const civilDate=(instant:number)=>{
    const parts=civilTimeParts(instant,zone);
    return Date.UTC(parts.year,parts.month-1,parts.day);
  };
  const offsetAt=(instant:number)=>{
    const p=civilTimeParts(instant,zone);
    return Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second)-instant;
  };
  const offset=offsetAt(target-DAY);
  let first=target-offset;
  // A constant offset across both sides of the date gives midnight directly.
  // Retain the original boundary search around offset changes, including changes
  // just after midnight which briefly return to the previous civil date.
  if(offset!==offsetAt(target+DAY)){
    let before=target-2*DAY,after=target+2*DAY;
    while(after-before>1){
      const mid=before+Math.floor((after-before)/2);
      if(civilDate(mid)>=target)after=mid;
      else before=mid;
    }
    first=after;
  }
  const value=new Date(first).toISOString();
  if(midnightCache.size>=512)midnightCache.delete(midnightCache.keys().next().value!);
  midnightCache.set(key,value);
  return value;
}
export function dayBounds(date:string,zone:string): Range {
  const [y,m,d]=date.split('-').map(Number);
  const next=new Date(Date.UTC(y,m-1,d+1)).toISOString().split('T')[0];
  return {start:midnight(date,zone),end:midnight(next,zone)};
}
