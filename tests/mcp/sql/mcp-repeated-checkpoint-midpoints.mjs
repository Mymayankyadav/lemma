import {openReaderDb} from './fixtures/reader.mjs'
import assert from 'node:assert/strict'
import {edgeModules} from './fixtures/bug2140-edge.mjs'
const {edit, fakeContext} = await edgeModules()
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true})
try{
 const {owner,project}=await f.student('order')
 const path={id:project,slug:'order',title:'Order',status:'active'}
 const inspect=()=>f.q('select id,project_id,code,position from checkpoints where user_id=$1 and project_id=$2 order by position',[owner,project])
 for(let i=1;i<=4;i++)await f.q("insert into checkpoints(user_id,project_id,code,position,title,objective,criterion,steps) values ($1,$2,$3,$4,$3,'Check','Proved',jsonb_build_array('Solve'))",[owner,project,'CP'+i,i*10])
 for(let turn=0;turn<32;turn++){
  const target=turn%2===0?'CP4':'CP3';
  const c={...fakeContext({projects:[path],checkpoints:await inspect(),settings:[{}]},[],{project:true}),batch:[]};
  const reply=await edit(c,{project:'order',target,set:{after:'CP1'}});
  const ops=c.batch;
  const ack=await f.as(null,()=>f.value("select public.mcp_commit($1,'edit','claude',$2,$3::jsonb) value",[owner,reply,JSON.stringify(ops)]),'service_role')
  assert.ok(ack.action);
  const final=await inspect();
  assert.equal(new Set(final.map(x=>x.position)).size,4,'distinct stored ranks after accepted move '+(turn+1));
  assert.equal(final[1].code,target,'immediately after CP1 on move '+(turn+1));
 }
 console.log('PASS 32 alternating named moves, read back from PostgreSQL real after each');
}finally{await f.db.close()}
