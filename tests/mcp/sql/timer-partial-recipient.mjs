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
 const created=await cmd('create',null,null,{source:'manual',intent:'Study algebra'})
 const {id,version}=created.changed[0]
 const started=await cmd('start',id,version)
 console.log(JSON.stringify({phase:'start',drain:await drain(),events:[...events],bothShowing:Object.values(displayed).every(v=>v===id)}))
 events.length=0;failPhone='B'
 const stopped=await cmd('discard',id,started.changed[0].version)
 if(stopped.status!=='ok')throw Error(JSON.stringify(stopped))
 console.log(JSON.stringify({phase:'stop',drain:await drain(),events:[...events],showingA:!!displayed.A,showingB:!!displayed.B,outbox:await outbox()}))
 failPhone='none';events.length=0
 await f.q("update push_outbox set claimed_at=now()-interval '3 min' where user_id=$1",[owner])
 console.log(JSON.stringify({phase:'retry opportunity',drain:await drain(),events:[...events],showingA:!!displayed.A,showingB:!!displayed.B,outbox:await outbox()}))
 assert.equal(displayed.A,null)
 assert.equal(displayed.B,null,'the second phone must receive clear after its transient error')
 assert((await outbox()).every(row=>row.sent))
}finally{await f.db.close()}
