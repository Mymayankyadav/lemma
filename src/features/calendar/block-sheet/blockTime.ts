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

/** Today starts at the next half-hour boundary. Other dates start at 09:00. */
export function suggestedBlockStart(date:string,zone:string,now:Date=new Date()):string{
 if(date!==dayKey(now,zone))return date+'T09:00';
 const wall=zonedInput(now.toISOString(),zone);
 const [day,hour,minute]=[wall.slice(0,10),Number(wall.slice(11,13)),Number(wall.slice(14,16))];
 const next=Math.floor((hour*60+minute)/30+1)*30;
 if(next<1440)return day+'T'+String(Math.floor(next/60)).padStart(2,'0')+':'+String(next%60).padStart(2,'0');
 const following=new Date(Date.parse(day+'T12:00:00Z')+86400000).toISOString().slice(0,10);
 return following+'T00:00';
}
