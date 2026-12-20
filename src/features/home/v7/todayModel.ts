import type {CalendarBlockRecord} from '../../../data/study/contract';

/** PLAN §6.2. Pure rules for Today, so each hero state and the briefing are testable from data. */
export function todayGreeting(now:Date,zone:string):string{
 const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',hourCycle:'h23'}).format(now));
 return hour>=17||hour<4?'Good evening':hour>=12?'Good afternoon':'Good morning';
}
const plural=(n:number,one:string,many=one+'s')=>n+' '+(n===1?one:many);
/** Short sentences (TD3): first what comes next — a running session or the next block — then the counts, in priority order
 *  (study blocks left, cards due, overdue items). "1 study block left" is left out when that block is the next one. */
export function todayBriefing(facts:{session:'Focus'|'Break'|'Paused'|null;nextIn:string|null;studyBlocksLeft:number;due:number;overdue:number}):string{
 const sentences:string[]=[];
 if(facts.session)sentences.push(facts.session==='Focus'?'Your focus session is running.':facts.session==='Break'?'You are on a break.':'Your focus session is paused.');
 else if(facts.nextIn)sentences.push('Next block '+facts.nextIn+'.');
 const counts:string[]=[];
 const blocksLeft=facts.nextIn?facts.studyBlocksLeft-1:facts.studyBlocksLeft;
 if(blocksLeft>0)counts.push(facts.nextIn?plural(blocksLeft,'more study block'):plural(blocksLeft,'study block')+' left');
 if(facts.due>0)counts.push(plural(facts.due,'card')+' due');
 if(facts.overdue>0)counts.push(plural(facts.overdue,'thing')+' overdue');
 const kept=counts.slice(0,sentences.length?2:3);
 if(kept.length){const text=kept.length===1?kept[0]:kept.slice(0,-1).join(', ')+' and '+kept[kept.length-1];sentences.push(text[0].toUpperCase()+text.slice(1)+'.');}
 if(!sentences.length)return 'Nothing scheduled. A good day to get ahead.';
 return sentences.join(' ');
}
export type HeroState='session'|'now'|'upcoming'|'closed'|'free'|'first';
export function heroState(input:{session:boolean;next:CalendarBlockRecord|null;now:number;closed:boolean;hasPaths:boolean}):HeroState{
 if(input.session)return 'session';
 if(!input.hasPaths)return 'first';
 if(input.closed)return 'closed';
 if(input.next)return Date.parse(input.next.startsAt)<=input.now?'now':'upcoming';
 return 'free';
}
/** "in 1 h 17 min", "in 5 min". */
export function startsIn(startsAt:string,now:number):string{
 const minutes=Math.max(1,Math.round((Date.parse(startsAt)-now)/60_000)),h=Math.floor(minutes/60),m=minutes%60;
 return 'in '+(h?h+' h'+(m?' '+m+' min':''):m+' min');
}
/** The next study block that has not ended, among planned blocks. */
export function nextStudyBlock(blocks:readonly CalendarBlockRecord[],now:number):CalendarBlockRecord|null{
 return [...blocks].filter(block=>block.kind==='study'&&block.status==='planned'&&Date.parse(block.endsAt)>now)
  .sort((a,b)=>Date.parse(a.startsAt)-Date.parse(b.startsAt))[0]??null;
}
/** PA10: the day strip covers the owner's planning window, widened to whole hours that fit the day's blocks and now
 *  (falls back to 06:00–24:00). Minutes since local midnight. */
export function stripWindow(input:{start?:string|null;end?:string|null;blocks:readonly [number,number][];now:number}):[number,number]{
 const parse=(value:string|null|undefined,fallback:number)=>{const m=/^(\d\d):(\d\d)/.exec(value??'');return m?Number(m[1])*60+Number(m[2]):fallback;};
 let from=parse(input.start,360),to=parse(input.end,1440);if(to<=from)to=1440;
 for(const [a,b] of input.blocks){from=Math.min(from,a);to=Math.max(to,b);}
 from=Math.min(from,input.now);to=Math.max(to,input.now+30);
 from=Math.max(0,Math.floor(from/60)*60);to=Math.min(1440,Math.ceil(to/60)*60);
 if(to-from<180)to=Math.min(1440,from+180);
 return [from,to];
}
/** V02 (v7 UX audit r3): the strip's hour labels, each placed at its own share of the window, so a label sits exactly
 *  over its hour. At most eight labels on a whole-hour step that divides the window when one does; the first label is
 *  the window's start and the last its end. `left` is a percentage of the strip's width. */
export function stripTicks([from,to]:[number,number]):{label:string;left:number}[]{
 const hours=Math.max(1,Math.round((to-from)/60)),first=Math.round(from/60),steps=[1,2,3,4,6];
 const step=steps.find(s=>hours%s===0&&hours/s<=7)??steps.find(s=>Math.ceil(hours/s)<=6)??6;
 const at:number[]=[];
 for(let h=0;h<hours;h+=step)at.push(h);
 // The end is always labelled; a regular label closer to it than half a step gives way.
 if(at.length>1&&hours-at[at.length-1]<step/2)at.pop();
 at.push(hours);
 return at.map(h=>({label:String(first+h).padStart(2,'0'),left:h/hours*100}));
}
/** The strip's hour labels, in order (see `stripTicks` for where each one sits). */
export function stripHours(window:[number,number]):string[]{
 return stripTicks(window).map(tick=>tick.label);
}
export function stripSegment(start:number,end:number,window:[number,number]=[360,1440]):{left:number;width:number}{
 const [lo,hi]=window,span=(hi-lo)/100,clip=(minutes:number)=>Math.min(hi,Math.max(lo,minutes)),from=clip(start),to=clip(end);
 return {left:(from-lo)/span,width:Math.max(0,to-from)/span};
}
export function localMinute(instant:string|Date,zone:string):number{
 const date=typeof instant==='string'?new Date(instant):instant;
 const parts=new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date);
 const value=(type:string)=>Number(parts.find(part=>part.type===type)?.value??0);
 return (value('hour')%24)*60+value('minute');
}
export function localDay(zone:string,now=new Date()):string{
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
 const pick=(type:string)=>parts.find(part=>part.type===type)?.value??'';
 return pick('year')+'-'+pick('month')+'-'+pick('day');
}
export function clockTime(instant:string,zone:string):string{
 return new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(instant));
}
export function minutesLabel(minutes:number):string{
 const m=Math.max(0,Math.round(minutes)),h=Math.floor(m/60),r=m%60;
 return h?h+' h'+(r?' '+r+' min':''):r+' min';
}

/** The screen waits for every required initial layout input, not just the day query. */
export function todayLayoutStatus(input:{hasHome:boolean;hasDay:boolean;settingsPending:boolean;focusPending:boolean;unavailable:boolean;reviewPending?:boolean;reviewFailed?:boolean}):'loading'|'ready'|'error'{
 if(input.reviewFailed)return 'error';
 if(!input.hasHome||!input.hasDay||input.settingsPending||input.focusPending||input.reviewPending)return input.unavailable?'error':'loading';
 return 'ready';
}
