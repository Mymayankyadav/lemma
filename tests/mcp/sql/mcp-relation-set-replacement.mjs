import {openReaderDb} from './fixtures/reader.mjs'
import assert from 'node:assert/strict';
import {edgeModules} from './fixtures/bug2140-edge.mjs'
const {fakeContext, edit} = await edgeModules()
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try{
 const {owner,project}=await f.student('relations')
 const [p]=await f.q('select * from projects where id=$1',[project])
 for(let i=1;i<=3;i++)await f.q("insert into checkpoints(user_id,project_id,code,position,title,objective,criterion,steps) values ($1,$2,$3,$4,$3,'Learn proof','Explain it',jsonb_build_array('Solve'))",[owner,project,'CP'+i,10*i])
 for(const name of ['Continuity','Limits','Functions'])await f.q('insert into concepts(user_id,subject_id,name,slug) values($1,$2,$3,$4)',[owner,p.subject_id,name,name.toLowerCase()])
 await f.q("update concepts set blurb='Now with a corrected definition' where user_id=$1 and name='Continuity'",[owner])
 const snap=async()=>({projects:[p],settings:await f.q('select * from settings where user_id=$1',[owner]),checkpoints:await f.q('select * from checkpoints where user_id=$1',[owner]),concepts:await f.q('select * from concepts where user_id=$1',[owner]),concept_links:await f.q('select * from concept_links where user_id=$1',[owner]),checkpoint_concepts:await f.q('select * from checkpoint_concepts where user_id=$1',[owner]),checkpoint_prereqs:await f.q('select * from checkpoint_prereqs where user_id=$1',[owner])})
 const stage=async(requests)=>{
   const tables=await snap();
   const prepared=[];
   for(const args of requests){
     const context={...fakeContext(tables,[],{project:true}),userId:owner,batch:[]};
     prepared.push({reply:await edit(context,args),commands:context.batch});
   }
   return prepared;
 };
 const commit=async(row)=>f.as(null,()=>f.value("select public.mcp_commit($1,'edit','claude',$2,$3) value",[owner,row.reply,JSON.stringify(row.commands)]),'service_role');
 const cases=[
  ['CP3','prereqs','CP1','CP2','select prior.code as v from checkpoint_prereqs l join checkpoints prior on prior.id=l.prereq_id where l.user_id=$1 order by prior.code'],
  ['CP3','ideas','Continuity','Limits','select c.name as v from checkpoint_concepts l join concepts c on c.id=l.concept_id where l.user_id=$1 order by c.name'],
  ['idea:Functions','related','Continuity','Limits',"select c.name as v from concept_links l join concepts c on c.id=l.from_id join concepts t on t.id=l.to_id where l.user_id=$1 and t.name='Functions' and l.kind='related' order by c.name"],
 ];
 const observed=[];
 for(const [target,field,first,second,sql] of cases){
   const a={project:'relations',target,set:{[field]:[first]}};
   const b={project:'relations',target,set:{[field]:[second]}};
   const [older,newer]=await stage([a,b]);
   await commit(older);
   let accepted=true;
   try {await commit(newer);}catch(error){accepted=false;assert.match(error.message,/changed|conflict|retry/i);}
   const stored=(await f.q(sql,[owner])).map(x=>x.v);
   observed.push({field,stored,expected:accepted?[second]:[first]});
   const [fresh]=await stage([b]);
   await commit(fresh);
   assert.deepEqual((await f.q(sql,[owner])).map(x=>x.v),[second],field+' fresh replacement');
 }
 for(const row of observed)assert.deepEqual(row.stored,row.expected,row.field+' must apply the complete set or reject the stale write');
 console.log('PASS parallel preparations never merged checkpoint prerequisite, idea or related-idea replacements');
}finally{await f.db.close();}
