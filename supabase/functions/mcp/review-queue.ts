import {paged,type Context} from './db.ts';
import {reviewableProjects} from './v3.ts';
import {DAY,studyClock} from '../_shared/calendar.ts';

/** Current study-day budgets, sibling eligibility and learn-ahead policy shared by MCP consumers. */
export async function eligibleReviewQueue(c:Context,s:any,now:number,projectId?:string,includeNew=true){
 const clock=studyClock(s.rollover_hour,s.time_zone),studyIndex=clock.dayIndex(now),dayEnd=clock.dayStart(studyIndex+1);
 const ps=reviewableProjects(await paged(c,'projects'),c.selftestProjectIds);
 const notes=(await paged(c,'notes','*',q=>q.eq('status','active'))).filter(x=>x.status==='active'&&ps.some(project=>project.id===x.project_id)&&(!projectId||x.project_id===projectId));const nm=new Map(notes.map(x=>[x.id,x]));
 const ownerCards=await paged(c,'cards');
 const cards=ownerCards.filter(x=>nm.has(x.note_id)&&(x.state!==0?Date.parse(x.due)<dayEnd:includeNew&&Date.parse(x.due)<=now));
 // Treat the wall-clock cutoff as UTC and back up a day to cover every IANA
 // offset. Exact civil-day membership handles both gaps and folds.
 const lowerBound=new Date((studyIndex-1)*DAY+clock.rolloverHour*3_600_000).toISOString(),upperBound=new Date(now).toISOString();
 // The decimal cursor for a bigint review ID must survive JSON parsing exactly.
 const logs=(await paged(c,'reviews','id::text,reviewed_at,state_before,undone_at',q=>
  q.is('undone_at',null).gte('reviewed_at',lowerBound).lte('reviewed_at',upperBound)
 )).filter(x=>{
  const reviewed=Date.parse(x.reviewed_at);
  return !x.undone_at&&reviewed<=now&&clock.dayIndex(reviewed)===studyIndex;
 });
 const newLeft=Math.max(0,s.new_per_day-logs.filter(x=>x.state_before===0).length),left=Math.max(0,s.reviews_per_day-logs.length);
 const seenNotes=new Set<string>();const priority=(x:any)=>x.state===0?2:([1,3].includes(x.state)&&Date.parse(x.due)<=now?0:1);
 const eligible=cards.sort((a,b)=>priority(a)-priority(b)||Date.parse(a.due)-Date.parse(b.due)||nm.get(a.note_id).no-nm.get(b.note_id).no||a.ord-b.ord).filter(x=>seenNotes.has(x.note_id)?false:(seenNotes.add(x.note_id),true));
 const learning=eligible.filter(x=>[1,3].includes(x.state)),due=eligible.filter(x=>x.state===2),fresh=eligible.filter(x=>x.state===0).slice(0,newLeft);const queue:any[]=[];let since=0,last='',ratio=Math.max(1,Math.ceil(due.length/(fresh.length+1)));
 const key=(x:any)=>{const n=nm.get(x.note_id);return n.project_id+':'+(n.checkpoint_id||'');};
 const take=(list:any[])=>{let i=s.mix_decks?list.findIndex(x=>key(x)!==last):0;if(i<0)i=0;const [x]=list.splice(i,1);if(x){last=key(x);queue.push(x);}return x;};
 while(queue.length<left&&(learning.length||due.length||fresh.length)){
  if(learning.some(x=>Date.parse(x.due)<=now)){const ready=learning.findIndex(x=>Date.parse(x.due)<=now);const [x]=learning.splice(ready,1);queue.push(x);last=key(x);continue;}if(!due.length&&!fresh.length){const i=learning.findIndex(x=>Date.parse(x.due)<=now+s.learn_ahead_minutes*60000);if(i<0)break;queue.push(learning.splice(i,1)[0]);continue;}let pickNew=!!fresh.length&&(!due.length||since>=ratio);
  if(s.mix_decks&&last){const pref=pickNew?fresh:due,alt=pickNew?due:fresh;if(!pref.some(x=>key(x)!==last)&&alt.some(x=>key(x)!==last))pickNew=!pickNew;}
  take(pickNew?fresh:due);since=pickNew?0:since+1;
 }
 return {queue,notesById:nm};
}
