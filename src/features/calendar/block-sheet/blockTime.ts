import {civilTimeParts} from '../../../lib/calendar';
import {dayKey} from '../model';

/** Convert an instant to wall-clock input in the owner's IANA zone, not device UTC. */
export function zonedInput(instant:string,zone:string):string{
 const parts=new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',
  day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(instant));
 const field=(key:string)=>parts.find(p=>p.type===key)?.value??'';
 return `${field('year')}-${field('month')}-${field('day')}T${field('hour')}:${field('minute')}`;
}

/** Reject invalid wall times and DST gaps. Use the first occurrence in a fall-back overlap. */
export function instantInZone(input:string,zone:string):string|null{
 if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(input))return null;
 const [y,m,d,h,min]=input.split(/[-T:]/).map(Number);
 const naive=Date.UTC(y,m-1,d,h,min);
 if(!Number.isFinite(naive)||new Date(naive).toISOString().slice(0,16)!==input)return null;
 try{
  const offsets=new Set<number>();
  for(const delta of [-36,-12,0,12,36]){
   const probe=naive+delta*3600000;
   const parts=zonedInput(new Date(probe).toISOString(),zone);
   const [py,pm,pd,ph,pmin]=parts.split(/[-T:]/).map(Number);
   offsets.add(Date.UTC(py,pm-1,pd,ph,pmin)-probe);
  }
  const matches=[...offsets].map(offset=>naive-offset)
   .filter(time=>zonedInput(new Date(time).toISOString(),zone)===input)
   .sort((a,b)=>a-b);
  return matches.length?new Date(matches[0]).toISOString():null;
 }catch{return null;}
}

/** Keep tapped slots exact and choose today's next real half-hour across clock changes. */
export function blockStartInstant(date:string,zone:string,requested?:string|null,now:Date=new Date()):string{
 if(requested&&Number.isFinite(Date.parse(requested))&&/Z$|[+-]\d\d:\d\d$/.test(requested))return new Date(requested).toISOString();
 if(date!==dayKey(now,zone))return instantInZone(date+'T09:00',zone)??now.toISOString();
 // Advance along actual minutes, so both occurrences of a fold remain distinct.
 let at=Math.floor(now.getTime()/60_000)*60_000;
 do{at+=60_000;}while(civilTimeParts(at,zone).minute%30!==0);
 return new Date(at).toISOString();
}

export function suggestedBlockStart(date:string,zone:string,now:Date=new Date()):string{
 return zonedInput(blockStartInstant(date,zone,null,now),zone);
}

/** An unchanged wall field retains its saved or selected occurrence and precision. */
export function resolveBlockTime(wall:string,zone:string,original?:string):string|null{
 return original&&zonedInput(original,zone)===wall?original:instantInZone(wall,zone);
}
