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
}finally{await f.db.close();}
