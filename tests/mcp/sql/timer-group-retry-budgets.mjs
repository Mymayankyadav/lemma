import assert from 'node:assert/strict'
import {openReaderDb} from './fixtures/reader.mjs'
import {handlePush} from '../../../supabase/functions/push/handler.ts'
import {randomUUID} from 'node:crypto'
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try{
 const {owner}=await f.student('timer-recipients')
 const keys={A:'fixture-phone-A-token-0001',B:'fixture-phone-B-token-0002'}
 const name=token=>Object.keys(keys).find(k=>keys[k]===token)
 for(const [phone,token] of Object.entries(keys))await f.as(owner,()=>f.value('select public.register_push_token($1,$2,$3) value',['device-00'+phone,token,'fixture']))
 const service=task=>f.as(null,task,'service_role')
 const cmd=(operation,id,expectedVersion,patch={})=>f.as(owner,()=>f.value('select public.study_command($1::jsonb) value',[{schemaVersion:1,resource:'study_entries',operationId:randomUUID(),operation,...(id?{target:{id},expectedVersion}:{}),patch}]))
 const outbox=()=>f.q('select id,attempts,sent_at is not null sent,failed_at is not null failed,note from push_outbox where user_id=$1 order by id',[owner])
 const db={
  claim:limit=>service(()=>f.q('select * from push_claim($1)',[limit])),
  entry:async(o,id)=>(await f.q('select to_jsonb(s) data from study_entries s where user_id=$1 and id=$2',[o,id]))[0]?.data,
  intervals:async(o,id)=>(await f.q('select to_jsonb(s) data from study_intervals s where user_id=$1 and entry_id=$2 order by started_at',[o,id])).map(x=>x.data),
  context:async()=>({title:'Algebra',clock24h:true}),
  tokens:o=>f.q('select id,token from device_push_tokens where user_id=$1 order by device_key',[o]),
  deleteToken:id=>f.q('delete from device_push_tokens where id=$1',[id]),
  finish:(ids,result)=>result==='failed'?f.q('update push_outbox set failed_at=now() where id=any($1::bigint[])',[ids]):f.q('update push_outbox set sent_at=now(),note=$1 where id=any($2::bigint[])',[result,ids])
 }
 const displayed={A:null,B:null},events=[]
 let failPhone='none'
 const sender={send:async(token,data)=>{
  const phone=name(token)
  if(phone===failPhone){events.push({phone,op:data.op,result:'retry'});return 'retry'}
  displayed[phone]=data.op==='clear'?null:data.entryId
  events.push({phone,op:data.op,result:'sent'})
  return 'sent'
 }}
 const drain=async()=>{const response=await handlePush({method:'POST',secret:'s'.repeat(40)},{db,secret:'s'.repeat(40),sender,now:Date.now});return response.body}
 await f.as(owner,()=>f.value("select public.unregister_push_token('device-00A') value"))
 const begin=async(label)=>{
  const created=await cmd('create',null,null,{source:'manual',intent:label})
  return (await cmd('start',created.changed[0].id,created.changed[0].version)).changed[0]
 }
 const advanceClaimTime=()=>f.q("update push_outbox set claimed_at=now()-interval '3 min' where user_id=$1 and sent_at is null and failed_at is null",[owner])
 const grouped=await begin('Grouping retry budgets');await drain()
 const paused=(await cmd('pause',grouped.id,grouped.version)).changed[0]
 failPhone='B';events.length=0
 const firstRetry=await drain();await advanceClaimTime()
 const secondRetry=await drain();await advanceClaimTime()
 await cmd('discard',grouped.id,paused.version)
 const thirdRetry=await drain()
 const groupedRows=await f.q('select entry_version,attempts,failed_at is not null failed,sent_at is not null sent from push_outbox where entry_id=$1 order by id',[grouped.id])
 failPhone='none';await advanceClaimTime()
 const following=await drain()
 console.log(JSON.stringify({phase:'single phone, older and newer coalesced commands',firstRetry,secondRetry,thirdRetry,following,events:[...events],groupedRows,phoneStillShowsTimer:!!displayed.B}))
 const spent=groupedRows.find(row=>row.attempts===3)
 const fresh=groupedRows.at(-1)
 assert.equal(fresh.attempts,1)
 assert(spent?.failed,'an exhausted row finishes')
 assert.equal(fresh?.failed,false,'the newer clear keeps its own retry budget')
 assert.equal(displayed.B,null,'the still-eligible clear reaches the phone')
 assert(following.sent>0)
 const good=await begin('Single retry control');await drain()
 await cmd('discard',good.id,good.version)
 failPhone='B';const retryHold=await drain();await advanceClaimTime()
 failPhone='none';const recovered=await drain()
 console.log(JSON.stringify({phase:'single phone single row control',retryHold,recovered,phoneStillShowsTimer:!!displayed.B}))
}finally{await f.db.close()}
