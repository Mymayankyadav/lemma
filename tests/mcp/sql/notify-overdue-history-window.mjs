import assert from 'node:assert/strict';
import {openReaderDb} from './fixtures/reader.mjs';
import {noticePlan} from '../../../supabase/functions/push/notice.ts';
import {decideNotifications} from '../../../supabase/functions/notify/rules.ts';
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL);
const now=Date.parse('2026-12-10T12:00:00Z'),day=86400000;
const at=n=>new Date(now-n*day).toISOString(),date=n=>at(n).slice(0,10);
try{
 const {owner,project}=await f.student('long-history');
 const prefs={enabled:true,dailyCap:5,kinds:{behind:true,rhythm:false,due:false,deadline:false,digest:false}};
 await f.q("update public.settings set time_zone='UTC',rollover_hour=0,notify=$2 where user_id=$1",[owner,prefs]);
 await f.q("insert into public.checkpoints(user_id,project_id,code,position,title,objective,criterion,due_on,steps) values($1,$2,'CP1',1,'Review limits','Understand','Prove',$3,'[\"Practice\"]')",[owner,project,date(65)]);
 const base='behind:long-history:CP1';
 async function prior(kind,key,ts,action=null){
  await f.q("insert into public.notifications(user_id,kind,key,title,body,url,status,due_at,sent_at,action,action_at) values($1,$2,$3,'Title','Body','#/','sent',$4,$4,$5,case when $5::text is null then null else $4::timestamptz end)",[owner,kind,key,ts,action]);
 }
 for(const n of [29,20,12])await prior('behind',base+':'+date(n),at(n),'dismiss');
 async function observed(){
  const facts=await f.as(null,()=>f.value('select public.money_notice_facts($1,$2) value',[owner,new Date(now).toISOString()]),'service_role');
  const p=noticePlan(facts,prefs,now);
  const [r]=decideNotifications(p.candidates,p.context).filter(x=>x.candidate.kind==='behind');
  assert(r);assert.equal(r.candidate.dismissals,3);
  return {outcome:r.status,reason:r.reason,last:r.candidate.lastSentAt,historyCount:Object.keys(facts.history.lastByKey).length};
 }
 for(let i=0;i<50;i++){
  if(i===49){const a=await observed();assert.equal(a.outcome,'suppressed');assert.equal(a.last,Date.parse(at(12)));console.log('49 unrelated later keys:',a);}
  const pastDays=10-Math.floor(i/5),hour=8+(i%5)*2;
  await prior('deadline','deadline:separate:CP'+(i+1)+':'+date(pastDays),date(pastDays)+'T'+String(hour).padStart(2,'0')+':00:00Z');
 }
 const b=await observed();assert.equal(b.outcome,'suppressed','12 days is shorter than the dismissal-adjusted 14-day cooldown');
 assert.equal(b.last,Date.parse(at(12)));
 console.log('PASS 50 unrelated sends cannot erase the active checkpoint cooldown');

 // A terminally failed repeat must not occupy every future week's key. Exercise
 // facts, planning and the real unique queue together, while pending work stays stable.
 const recovery=await f.student('weekly-recovery');
 await f.q("update public.settings set time_zone='UTC',rollover_hour=0,notify=$2 where user_id=$1",[recovery.owner,prefs]);
 await f.q("insert into public.checkpoints(user_id,project_id,code,position,title,objective,criterion,due_on,steps) values($1,$2,'CP1',1,'Review rings','Understand','Prove','2026-11-20','[\"Practice\"]')",[recovery.owner,recovery.project]);
 const scope='behind:weekly-recovery:CP1';
 await f.q("insert into public.notifications(user_id,kind,key,title,body,url,status,due_at,sent_at,created_at) values($1,'behind',$2,'Title','Body','#/','sent','2026-11-26T12:00:00Z','2026-11-26T12:00:00Z','2026-11-26T12:00:00Z')",[recovery.owner,scope]);
 const service=task=>f.as(null,task,'service_role');
 const recoveryAt=async iso=>{
  const facts=await service(()=>f.value('select public.money_notice_facts($1,$2) value',[recovery.owner,iso]));
  const plan=noticePlan(facts,prefs,Date.parse(iso));
  const decision=decideNotifications(plan.candidates,plan.context).find(item=>item.candidate.kind==='behind');
  assert(decision);return {facts,decision};
 };
 const enqueue=key=>service(()=>f.value('select public.notify_queue($1,$2) value',[recovery.owner,JSON.stringify([
  {kind:'behind',key,title:'Review rings',body:'A checkpoint is overdue',url:'#/p/weekly-recovery',facts:{scope}},
 ])]));
 const first=(await recoveryAt('2026-12-03T12:00:00Z')).decision;
 assert.equal(first.status,'send');
 assert.equal(await enqueue(first.candidate.key),1);
 await f.q("update public.notifications set created_at='2026-12-03T12:00:00Z',due_at='2026-12-03T12:00:00Z' where user_id=$1 and key=$2",[recovery.owner,first.candidate.key]);
 const firstId=await f.value('select id::text value from public.notifications where user_id=$1 and key=$2',[recovery.owner,first.candidate.key]);
 for(const iso of ['2026-12-04T12:00:00Z','2026-12-17T12:00:00Z']){
  const pending=await recoveryAt(iso);
  assert.equal(pending.facts.history.behindOccurrences[scope].status,'queued');
  assert.equal(pending.decision.candidate.key,first.candidate.key,'a pending occurrence survives midnight and later weeks');
  assert.equal(await enqueue(pending.decision.candidate.key),0);
 }
 await f.q("update public.notifications set status='failed',reason='push_error',delivery_attempts=8,delivery_claimed_at=null where user_id=$1 and key=$2",[recovery.owner,first.candidate.key]);
 assert.equal((await recoveryAt('2026-12-03T12:01:00Z')).decision.status,'defer','exhaustion does not immediately reset its attempt budget');
 assert.equal((await recoveryAt('2026-12-10T11:59:59Z')).decision.status,'defer');
 const next=await recoveryAt('2026-12-10T12:00:00Z');
 assert.equal(next.facts.history.behindOccurrences[scope].id,firstId,'the DB preserves the bigint as text');
 assert.equal(next.decision.status,'send');
 assert.notEqual(next.decision.candidate.key,first.candidate.key);
 assert.equal(await enqueue(next.decision.candidate.key),1,'a new week can be durably queued after terminal failure');
 assert.equal(await enqueue(next.decision.candidate.key),0);
 await f.q("update public.notifications set status='sent',created_at='2026-12-10T12:00:00Z',sent_at='2026-12-10T12:00:00Z' where user_id=$1 and key=$2",[recovery.owner,next.decision.candidate.key]);
 const delivered=await recoveryAt('2026-12-10T12:01:00Z');
 assert.equal(delivered.facts.history.behindOccurrences[scope],undefined,'a later success retires the failed occurrence');
 const following=(await recoveryAt('2026-12-17T12:00:00Z')).decision;
 assert.equal(following.status,'send');
 assert.notEqual(following.candidate.key,next.decision.candidate.key);
 assert.equal(await enqueue(following.candidate.key),1,'ordinary weekly recurrence continues after recovery');
 console.log('PASS pending, failed, recovered and following weekly occurrences have correct durable identities');
}finally{await f.db.close();}
