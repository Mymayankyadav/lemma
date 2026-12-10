import assert from 'node:assert/strict';
import {openReaderDb} from './fixtures/reader.mjs';
import {edgeModules} from './fixtures/bug2140-edge.mjs'
const {fakeContext, add, edit, createProject} = await edgeModules()
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true});
try{
 const fixture=await f.student('glyphs'),owner=fixture.owner;
 const [project]=await f.q('select * from projects where id=$1',[fixture.project]);
 const [subject]=await f.q('select * from subjects where id=$1',[project.subject_id]);
const common={projects:[project],subjects:[subject],settings:[{user_id:owner,default_style:'socratic'}],styles:[{user_id:owner,key:'socratic'}]}
const results=[]
for(const [tool,name,extra] of [
 ['add','𝔸 Algebra',{}],['add','𝔸 Algebra II',{glyph:'𝔸'}],['add','Δ Geometry',{}],
 ['create_project','📐 Geometry',{}],['create_project','🔭 Astronomy',{glyph:'🔭'}],
 ['edit','🧮 Arithmetic',{}]
]){
 const c={...fakeContext(common,[],{project:true}),userId:owner,batch:[]}
 const reply=tool==='add'?await add(c,{kind:'subject',fields:{name,...extra}}):tool==='create_project'?await createProject(c,{subject:name,...extra,title:'Introduction to '+name.slice(3),goal:'Understand the introductory theorems independently.'}):await edit(c,{target:project.slug,set:{subject:name}})
 let error;
 try{await f.as(null,()=>f.value('select public.mcp_commit($1,$2,$3,$4,$5) value',[owner,tool,'claude',reply,JSON.stringify(c.batch)]),'service_role');}
 catch(e){error=e.message;}
 const stored=await f.q('select glyph from subjects where user_id=$1 and name=$2',[owner,name]);
 results.push({tool,name,error,glyph:stored[0]?.glyph,expected:extra.glyph??Array.from(name)[0]});

}
assert.ok(results.every(x=>!x.error&&x.glyph===x.expected),JSON.stringify(results));
console.log('PASS inferred supplementary Unicode glyphs and explicit/BMP controls reached all three transaction paths');
} finally {await f.db.close();}
