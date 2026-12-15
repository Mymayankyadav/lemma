import assert from 'node:assert/strict'
import {openReaderDb} from './fixtures/reader.mjs'
import './fixtures/mcp-edge-runtime.mjs';

const {fakeContext} = await import('../../unit/adaptive/fakedb.ts');
const {proposeCards} = await import('../../../supabase/functions/mcp/tools/write.ts');

const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try{
 const {owner}=await f.student('duplicates')
 const snapshot=async()=>{const x={};for(const t of ['projects','notes','settings','checkpoints','sources'])x[t]=(await f.q('select to_jsonb(q) row from '+t+' q where user_id=$1',[owner])).map(v=>v.row);return x}
 async function prepare(tables){
  const c={...fakeContext(tables,[],{project:true}),userId:owner,batch:[]}
  const message=await proposeCards(c,{project:'duplicates',cards:[{front:'What is 7 plus 8?',back:'15'}],direct:true})
  return {message,batch:c.batch}
 }
 const persist=async v=>v.batch.length?f.as(null,()=>f.value("select public.mcp_commit($1,'propose_cards','claude',$2,$3) value",[owner,v.message,JSON.stringify(v.batch)]),'service_role'):{action:null}
 const count=()=>f.value("select count(*)::int value from notes where user_id=$1 and status='active' and front='What is 7 plus 8?'",[owner])
 const firstRead=await snapshot()
 const left=await prepare(firstRead),right=await prepare(firstRead)
 const a=await persist(left),b=await persist(right),after=await count()
 console.log(JSON.stringify({afterTwoFreshOverlapping:{left:left.message,right:right.message,actions:[a.action,b.action],notes:after}}))
 const fresh=await prepare(await snapshot()),cr=await persist(fresh)
 console.log(JSON.stringify({freshHealthy:{message:fresh.message,action:cr.action,notes:await count()}}))
 assert.equal(cr.action,null,'a normally ordered fresh retry skips this note');
 assert.equal(after,1,'overlapping direct proposals should create one active copy of the same question');
 console.log('PASS concurrent direct proposals deduplicated during approval');
}finally{await f.db.close()}
