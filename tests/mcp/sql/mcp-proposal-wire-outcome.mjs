import assert from 'node:assert/strict'
import {openReaderDb} from './fixtures/reader.mjs'
import './fixtures/mcp-edge-runtime.mjs';

const {fakeContext} = await import('../../unit/adaptive/fakedb.ts');
const {buildServer} = await import('../../../supabase/functions/mcp/server.ts');
const {createMcpHandler} = await import('../../../supabase/functions/mcp/deps.ts');
const {parseMcpReply} = await import('../../../supabase/functions/mcp/protocol.ts');

const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try{
 const {owner}=await f.student('wire')
 const headers=new Headers({'content-type':'application/json',accept:'application/json, text/event-stream'})
 let seq=0
 const tables={}
 for(const t of ['projects','settings','sources','checkpoints','notes'])tables[t]=(await f.q('select to_jsonb(q) row from '+t+' q where user_id=$1',[owner])).map(x=>x.row)
 const c={...fakeContext(tables,[],{project:true}),userId:owner}
 c.db.rpc=async(name,p)=>{
  if(name==='mcp_seen')return {data:null,error:null}
  if(name!=='mcp_commit')throw Error(name)
  return {data:await f.as(null,()=>f.value('select public.mcp_commit($1,$2,$3,$4,$5) value',[owner,p.p_tool,p.p_source,p.p_summary,JSON.stringify(p.p_commands)]),'service_role'),error:null}
 }
 const handler=createMcpHandler(()=>buildServer(c))
 const call=async(method,params)=>{
  const id=++seq
  const response=await handler.fetch(new Request('http://localhost/mcp',{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id,method,params})}))
  const session=response.headers.get('Mcp-Session-Id');if(session)headers.set('Mcp-Session-Id',session)
  return parseMcpReply(await response.text(),response.headers.get('content-type')??'',id)
 }
 for(const direct of [true,false]){
  const front=direct?'Immediately added card':'Draft only'
  const reply=await call('tools/call',{name:'propose_cards',arguments:{project:'wire',cards:[{front,back:'Fixture answer'}],direct}})
  const db=await f.q("select status,(select count(*)::int from notes where user_id=$1 and front=$2) notes from proposals where user_id=$1 and payload->>'front'=$2",[owner,front])
  console.log(JSON.stringify({direct,reply:reply.result?.content??reply,db}))
  assert.equal(db[0].status,direct?'approved':'pending')
  assert.equal(db[0].notes,direct?1:0)
  const text=reply.content[0].text
  if(direct)assert.doesNotMatch(text,/waits? for approval/i)
  else assert.match(text,/waits? for approval/i)
 }
}finally{await f.db.close()}
