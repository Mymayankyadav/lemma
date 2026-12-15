import assert from 'node:assert/strict';
import {openReaderDb} from './fixtures/reader.mjs';

import './fixtures/mcp-edge-runtime.mjs';

const {fakeContext} = await import('../../unit/adaptive/fakedb.ts');
const {add} = await import('../../../supabase/functions/mcp/tools/control.ts');
const {createProject} = await import('../../../supabase/functions/mcp/tools/write.ts');

const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true});
try{
 const {owner,project}=await f.student('identifiers');
 const [p]=await f.q('select * from projects where id=$1',[project]);
 const [subject]=await f.q('select * from subjects where id=$1',[p.subject_id]);
 const projectTitle='Introduction to Advanced Linear Algebra and Applications';
 const cases=[['project',projectTitle],['project',projectTitle],['idea','微分方程'],['idea','积分方程'],['idea','Differential equations'],['idea','C#'],['idea','C++']];
 const outcome=[];
 for(const [kind,title] of cases){
  const common={projects:await f.q('select * from public.projects where user_id=$1',[owner]),subjects:[subject],
    concepts:await f.q('select * from public.concepts where user_id=$1',[owner]),
    settings:[{user_id:owner,default_style:'socratic'}],styles:[{user_id:owner,key:'socratic'}]};
  const c={...fakeContext(common,[],{project:true}),userId:owner,batch:[]};
  const tool=kind==='project'?'create_project':'add';
  try{
   const message=kind==='project'?await createProject(c,{title,subject:'Algebra',goal:'Understand the main theorems and prove them independently.'}):
     await add(c,{kind:'idea',fields:{name:title,subject:'Algebra'}});
   await f.as(null,()=>f.value('select public.mcp_commit($1,$2,$3,$4,$5) value',[owner,tool,'claude',message,JSON.stringify(c.batch)]),'service_role');
   outcome.push({title,slug:c.batch.at(-1).values.slug});
  }catch(error){outcome.push({title,error:error.message});}
 }
 assert.ok(outcome.every(x=>!x.error),JSON.stringify(outcome));
 assert.equal(new Set(outcome.map(x=>x.slug)).size,cases.length);
 assert.ok(outcome.every(x=>/^[a-z0-9]+(-[a-z0-9]+)*$/.test(x.slug)));
 assert.equal((await f.q('select name from concepts where user_id=$1 order by name',[owner])).length,5);
 console.log('PASS all titles and both distinct CJK concepts committed with valid internal identifiers');
}finally{await f.db.close();}
