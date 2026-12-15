import assert from 'node:assert/strict'
import {openReaderDb} from './fixtures/reader.mjs'
import {edgeModules} from './fixtures/bug2140-edge.mjs'
const {fakeContext, edit, commitBatch} = await edgeModules()
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try{
 for(const unrelated of [999,1000]){
  const {owner,project}=await f.student('edge-cap')
  await f.q("insert into checkpoints(user_id,project_id,code,position,title,objective,criterion,steps) select $1,$2,'CP'||n,n,'CP'||n,'Practice','Explain','[\"Solve\"]'::jsonb from generate_series(1,65) n",[owner,project])
  await f.q("insert into checkpoint_prereqs(user_id,checkpoint_id,prereq_id) select $1,b.id,a.id from checkpoints a join checkpoints b on a.project_id=b.project_id and b.position between 33 and 64 where b.project_id=$2 and a.position<=32 order by b.position,a.position limit $3",[owner,project,unrelated])
  const target=await f.value("select id value from checkpoints where project_id=$1 and code='CP65'",[project])
  await f.q("insert into checkpoint_prereqs(user_id,checkpoint_id,prereq_id) select $1,$2,id from checkpoints where project_id=$3 and code='CP1'",[owner,target,project])
  const c={...fakeContext(Object.fromEntries(await Promise.all(['settings','projects','checkpoints'].map(async t=>[t,(await f.q('select to_jsonb(r) v from '+t+' r where user_id=$1',[owner])).map(x=>x.v)]))),[],{project:true}),userId:owner,batch:[]}
  const base=c.db.from;const querySizes=[]
  c.db.from=t=>{if(t!=='checkpoint_prereqs')return base(t);const q={select:()=>q,eq:()=>q,limit:async n=>{const data=await f.q('select * from checkpoint_prereqs where user_id=$1 limit $2',[owner,n]);querySizes.push([data.length,data.some(x=>x.checkpoint_id===target)]);return {data,error:null}}};return q}
  c.db.rpc=async(n,args)=>({data:await f.as(null,()=>f.value('select public.mcp_commit($1,$2,$3,$4,$5) value',[owner,args.p_tool,args.p_source,args.p_summary,JSON.stringify(args.p_commands)]),'service_role'),error:null})
  const args={project:'edge-cap',target:'CP65',set:{prereqs:[]}}
  const reply=await edit(c,args);const receipt=await commitBatch(c,'edit',args,reply)
  const remains=await f.value('select count(*)::int value from checkpoint_prereqs where checkpoint_id=$1',[target])
  assert.equal(remains,0,'clear skipped target edge after '+unrelated+' unrelated prerequisites');
  assert.ok(receipt.action,'the absolute replacement is journalled');
 }
 console.log('PASS clear reaches the requested checkpoint beyond 1,000 unrelated links');
}finally{await f.db.close()}
