import assert from 'node:assert/strict'
import {openReaderDb} from './fixtures/reader.mjs'
import {edgeModules} from './fixtures/bug2140-edge.mjs'
const {fakeContext, edit, commitBatch} = await edgeModules()
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try{
 const {owner,project}=await f.student('math-project')
 for(const [name,title,pad] of [['normal astral title','𝔸lgebra',0],['192 leading spaces then astral','𝔸lgebra',192],['192 spaces then BMP','Δlgebra',192]]){
  await f.q("update projects set title=$2,goal='Starting goal' where id=$1",[project,title])
  const tables={}
  for(const t of ['projects','settings'])tables[t]=(await f.q('select to_jsonb(t) row from '+t+' t where user_id=$1',[owner])).map(r=>r.row)
  const c={...fakeContext(tables,[],{project:true}),userId:owner,batch:[]}
  let pgErr
  c.db.rpc=async(fn,args)=>{
   if(fn!=='mcp_commit')throw Error(fn)
   try{return {data:await f.as(null,()=>f.value('select public.mcp_commit(p_user,p_tool,p_source,p_summary,p_commands) value from jsonb_to_record($1::jsonb) args(p_user uuid,p_tool text,p_source text,p_summary text,p_commands jsonb)',[JSON.stringify(args)]),'service_role'),error:null}}
   catch(e){pgErr=e.code;return {data:null,error:{code:e.code,message:e.message}}}
  }
  const args={target:' '.repeat(pad)+title,set:{goal:'Revised learning goal'}}
  const summary=await edit(c,args)
  let result
  try{result=await commitBatch(c,'edit',args,summary)}catch(e){result=e.message}
  assert(result?.action,name+': '+String(result))
  assert.equal(await f.value('select goal value from projects where id=$1',[project]),'Revised learning goal')
  assert.equal(pgErr,undefined)

 }
 console.log('PASS ordinary, supplementary, and BMP boundary summaries all commit')
}finally{await f.db.close()}
