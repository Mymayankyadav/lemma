import assert from 'node:assert/strict';
import {openReaderDb} from './fixtures/reader.mjs';
import {edgeModules} from './fixtures/bug2140-edge.mjs'
const {fakeContext, edit} = await edgeModules()
// openReaderDb validates the loopback-only disposable PostgreSQL service used by CI.
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL);
try{
 const {owner,project}=await f.student('compound-arrangement');
 const [p]=await f.q('select * from projects where id=$1',[project]);
 for(let i=1;i<=4;i++)await f.q("insert into checkpoints(user_id,project_id,code,position,title,objective,criterion,steps) values($1,$2,$3,$4,$3,'Review','Demonstrate',jsonb_build_array('Practice'))",[owner,project,'CP'+i,10*i]);
 const prep=async set=>{
  const tables={projects:[p],settings:await f.q('select * from settings where user_id=$1',[owner]),checkpoints:await f.q('select * from checkpoints where project_id=$1',[project]),checkpoint_prereqs:await f.q('select * from checkpoint_prereqs where user_id=$1',[owner])};
  const c={...fakeContext(tables,[],{project:true}),userId:owner,batch:[]};
  const reply=await edit(c,{project:'compound-arrangement',target:'CP3',set});
  return {reply,commands:c.batch};
 };
 const commit=async r=>{
  try{await f.as(null,()=>f.value("select public.mcp_commit($1,'edit','claude',$2,$3) value",[owner,r.reply,JSON.stringify(r.commands)]),'service_role');return {status:'saved',operations:r.commands.map(x=>x.op+':'+(x.table??x.fn))};}
  catch(e){return {status:'rejected',message:e.message,operations:r.commands.map(x=>x.op+':'+(x.table??x.fn))};}
 };
 const state=async()=>({order:(await f.q('select code from checkpoints where project_id=$1 order by position,code',[project])).map(x=>x.code),prereqs:(await f.q("select cp.code from checkpoint_prereqs l join checkpoints cp on cp.id=l.prereq_id where l.checkpoint_id=(select id from checkpoints where project_id=$1 and code='CP3') order by cp.code",[project])).map(x=>x.code)});
 const combined=await commit(await prep({after:'CP1',prereqs:['CP4']}));
 console.log('combined named move and replace prerequisite',combined,await state());
 assert.equal(combined.status,'saved','one edit can move the checkpoint and replace its prerequisites');
 assert.deepEqual(await state(),{order:['CP1','CP3','CP2','CP4'],prereqs:['CP4']});
 // Two compound edits planned from an empty set must each replace the whole set,
 // or the stale edit must roll back both its rank and relationship writes.
 assert.equal((await commit(await prep({prereqs:[]}))).status,'saved');
 const first=await prep({after:'CP4',prereqs:['CP1']});
 const second=await prep({after:'CP1',prereqs:['CP2']});
 assert.equal((await commit(first)).status,'saved');
 const next=await commit(second);
 if(next.status==='rejected'){
  assert.match(next.message,/changed|conflict|retry/i);
  assert.deepEqual(await state(),{order:['CP1','CP2','CP4','CP3'],prereqs:['CP1']});
 }else{
  assert.deepEqual(await state(),{order:['CP1','CP3','CP2','CP4'],prereqs:['CP2']});
 }
 console.log('PASS compound move and relationship replacement committed together');
}finally{await f.db.close();}
