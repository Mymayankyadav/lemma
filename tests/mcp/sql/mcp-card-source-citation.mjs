import {openReaderDb} from './fixtures/reader.mjs'
import assert from 'node:assert/strict'
import './fixtures/mcp-edge-runtime.mjs';

const {fakeContext} = await import('../../unit/adaptive/fakedb.ts');
const {proposeCards} = await import('../../../supabase/functions/mcp/tools/write.ts');
const {get} = await import('../../../supabase/functions/mcp/tools/read.ts');

const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try{
 const {owner,project,book:first}=await f.student('citations')
 await f.q("update sources set title='Preface',short='preface',page_count=3,created_at=now()-interval '1 day' where id=$1",[first])
 const second=await f.source(owner,project,'algebra')
 const cp=async(code,source)=>f.value("insert into checkpoints(user_id,project_id,code,title,objective,criterion,steps,position,source_id,pages) values($1,$2,$3,'Read and prove','Learn algebra','Apply it','[\"Read\"]',1,$4,'7') returning id value",[owner,project,code,source])
 const cp1=await cp('CP1',second),cp2=await cp('CP2',first)
 await f.q("insert into checkpoint_sources(user_id,checkpoint_id,source_id,pages) values($1,$2,$3,'7'),($1,$4,$5,'1-3') on conflict(checkpoint_id,source_id) do update set pages=excluded.pages",[owner,cp1,second,cp2,first])
 async function run(checkpoint,front,direct,source){
  const tables={}
  for(const t of ['projects','notes','settings','checkpoints','sources','checkpoint_sources','sessions','concepts','checkpoint_prereqs','checkpoint_concepts','session_events'])tables[t]=(await f.q('select to_jsonb(t) row from '+t+' t where user_id=$1',[owner])).map(r=>r.row)
  const make=()=>({...fakeContext(tables,[],{project:true}),userId:owner,batch:[]})
  const target=checkpoint?await get(make(),{what:'checkpoint',project:'citations',id:checkpoint}):''
  const c=make(),result=await proposeCards(c,{project:'citations',direct,cards:[{checkpoint,front,back:'Seven',page:'7',source}]})
  const v={result,batch:c.batch,target:target.split('\n').find(line=>line.startsWith('PAGES'))}
  const commit=()=>f.as(null,()=>f.value("select public.mcp_commit($1,'propose_cards','claude',$2,$3) value",[owner,v.result,JSON.stringify(v.batch)]),'service_role')
  let committed,err
  try{committed=await commit()}catch(e){err=[e.code,e.message]}
  const p=(await f.q("select id,status,payload from proposals where user_id=$1 and payload->>'front'=$2",[owner,front]))[0]
  let approve
  if(p?.status==='pending')try{approve=await f.as(owner,()=>f.value('select public.approve_proposal($1) value',[p.id]))}catch(e){approve=[e.code,e.message]}
  const n=(await f.q('select c.code,s.short,s.page_count,n.page_label from notes n left join checkpoints c on c.id=n.checkpoint_id join sources s on n.source_id=s.id where n.user_id=$1 and n.front=$2',[owner,front]))[0]
  assert.equal(err,undefined,front+' direct commit')
  assert(p,front+' proposal exists')
  if(!direct)assert(approve&&!Array.isArray(approve),'accepted proposal must be approvable: '+JSON.stringify(approve))
  assert(n,'approved note exists')
  return {note:n,sourceEvidence:v.target}
 }
 for(const direct of [true,false]){
   const {note,sourceEvidence}=await run('CP1','Checkpoint citation '+direct,direct)
   assert.equal(sourceEvidence,'PAGES algebra 7');assert.equal(note.short,'algebra')
   assert.equal(note.page_label,'7');assert(note.page_count>=7)
 }
 await f.q("insert into checkpoint_sources(user_id,checkpoint_id,source_id,pages) values($1,$2,$3,'1-3')",[owner,cp1,first])
 await assert.rejects(()=>run('CP1','Ambiguous cited page',false),/source|book/i)
 const named=await run('CP1','Selected cited page',true,'algebra');assert.equal(named.note.short,'algebra')
 await assert.rejects(()=>run(undefined,'Ambiguous path page',false),/source|book/i)
 await f.q('delete from sources where id=$1',[first])
 const singleton=await run(undefined,'One source in path',true);assert.equal(singleton.note.short,'algebra')
 console.log('PASS unique checkpoint citation, explicit multiple-source selection, and singleton fallback')
}finally{await f.db.close()}
