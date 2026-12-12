import assert from 'node:assert/strict'
import {openReaderDb} from './fixtures/reader.mjs'
import {noticePlan} from '../../../supabase/functions/push/notice.ts'
import {decideNotifications} from '../../../supabase/functions/notify/rules.ts'
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true})
try{
 const {owner}=await f.student('not-today')
 for(const explicit of [true,false]){
  const prefs={enabled:true,kinds:{deadline:true},...(explicit?{studyTime:'09:00'}:{})}
  await f.q('update settings set notify=$1::jsonb,time_zone=$2,rollover_hour=0 where user_id=$3',[JSON.stringify(prefs),'UTC',owner])
  const notice=await f.value("insert into notifications(user_id,kind,key,title,body,url,due_at,status,sent_at) values($1,'deadline',$2,'Deadline','One checkpoint','#/calendar',now(),'sent',now()) returning id value",[owner,'deadline:sample:'+explicit])
  const ack=await f.as(null,()=>f.value("select public.notify_act($1,$2,'not_today') value",[owner,notice]),'service_role')
  const hold=await f.value("select until value from notify_holds where user_id=$1 and scope='deadline'",[owner])
  const nextDay=new Date(hold).toISOString().slice(0,10)
  const expectedTime=Date.parse(nextDay+'T09:01:00Z')
  const candidates=noticePlan({today:nextDay,tz:'UTC',tomorrow:[{slug:'bio',project:'Biology',title:'Speciation',code:'CP2'}],holds:{deadline:new Date(hold).toISOString()}},prefs,expectedTime)
  const decision=decideNotifications(candidates.candidates,candidates.context).find(x=>x.candidate.kind==='deadline')
  assert.equal(ack.status,'done');
  assert.equal(new Date(hold).toISOString().slice(11,16),'09:00');
  assert.equal(decision?.status,'send');
  console.log('PASS tomorrow at 09:01 releases reminders for studyTime '+(explicit?'09:00':'omitted'));
 }
}finally{await f.db.close()}
