import assert from 'node:assert/strict'
import {openReaderDb} from './fixtures/reader.mjs'
import {tsImport} from 'tsx/esm/api'

const {handleLifeSync} = await tsImport('../../../supabase/functions/life-sync/handler.ts', import.meta.url)

const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try {
 const {owner}=await f.student('mail-continuation')
 const source=await f.value("insert into life_sources(user_id,kind,label,enabled) values($1,'gmail','Synthetic inbox',true) returning id value",[owner])
 await f.q("insert into lemma_life.sync_connections(user_id,provider,source_id,status) values($1,'gmail',$2,'ready')",[owner,source])
 const service=fn=>f.as(null,fn,'service_role'),secret='x'.repeat(40),visits=[],outcomes=[]
 let fault='quota',injected=false
 const deps={
  cronSecret:secret,now:()=>new Date(),sleep:async()=>{},key:async()=>'synthetic-test',
  claim:async()=>(await service(()=>f.q('select value from public.life_sync_claim() value'))).map(row=>({...row.value,refresh:'synthetic'})),
  active:job=>service(()=>f.value('select public.life_sync_job_active($1,$2,$3) value',[job.owner,job.provider,job.job])),
  finish:async(job,result)=>{outcomes.push(result.status);return service(()=>f.value('select public.life_sync_finish($1,$2,$3,$4) value',[job.owner,job.provider,job.job,result]))},
  fetch:async input=>{
   const u=new URL(input)
   if(u.hostname==='oauth2.googleapis.com')return Response.json({access_token:'local-token'})
   assert.equal(u.hostname,'gmail.googleapis.com')
   if(u.pathname.endsWith('/messages')){
    const token=u.searchParams.get('pageToken');visits.push(token)
    if(token==='second'&&!injected){injected=true
      if(fault==='network')throw new TypeError('Synthetic temporary connection failure')
      return Response.json({error:fault},{status:fault==='quota'?429:fault==='server'?503:400})
    }
    return Response.json(token==='second'?{messages:[{id:'message2'}]}:{messages:[{id:'message1'}],nextPageToken:'second'})
   }
   const id=u.pathname.split('/').at(-1);assert.match(id,/^message[12]$/)
   return Response.json({id,internalDate:String(Date.now()),labelIds:['INBOX'],snippet:'Normal syllabus update',
    payload:{headers:[{name:'subject',value:'Synthetic syllabus '+id},{name:'from',value:'Teacher <teacher@example.invalid>'}]}})
  },
 }
 const tick=async()=>{
  const res=await handleLifeSync(new Request('http://localhost/life-sync',{method:'POST',headers:{'X-Lemma-Life-Sync':secret},body:JSON.stringify({action:'sync'})}),deps)
  assert.deepEqual(await res.json(),{processed:1})
 }
 for(fault of ['quota','server','network','invalid']){
  injected=false;visits.length=0;outcomes.length=0
  await f.q("update lemma_life.sync_connections set page_token=null,next_sync_at=now(),status='ready' where user_id=$1 and provider='gmail'",[owner])
  await tick();await tick()
  assert.deepEqual(outcomes,['ready',fault==='quota'?'quota':'error'])
  const saved=await f.value("select page_token value from lemma_life.sync_connections where user_id=$1 and provider='gmail'",[owner])
  await f.q("update lemma_life.sync_connections set next_sync_at=now() where user_id=$1 and provider='gmail'",[owner])
  await tick()
  const mails=await f.q('select subject from life_mail_messages where user_id=$1 order by subject',[owner])
  console.log(JSON.stringify({fault,continuation:saved,visits,outcomes,mail:mails.map(x=>x.subject)}))
  assert.equal(saved,fault==='invalid'?null:'second',fault+' continuation after backoff')
  assert.deepEqual(visits,[null,'second',fault==='invalid'?null:'second'])
  if(fault!=='invalid'){
   assert.equal(mails.length,2,'the outstanding second page is indexed after the first retry')
   assert.equal(await f.value("select page_token value from lemma_life.sync_connections where user_id=$1 and provider='gmail'",[owner]),null,'successful terminal page clears continuation')
  }
 }
 console.log('PASS continued page survives 429, HTTP 503 and network errors; invalid token restarts and successful terminal page clears')
}finally{await f.db.close()}

