import './fixtures/edge-imports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict'
const {fakeContext} = await import('../../unit/adaptive/fakedb.ts');
const {readPages} = await import('../../../supabase/functions/mcp/tools/read.ts');
test('all five requested page numbers have priority over another copy from a different book', async()=>{
const p={id:'project',title:'Books',slug:'books',status:'active',system:false}
for(const labelStyle of ['plain','padded']){
 const sources=Array.from({length:45},(_,i)=>({id:'source'+i,project_id:p.id,short:'Book'+i,title:'Book '+i,page_count:5,has_text:true}))
 const source_pages=sources.flatMap(book=>Array.from({length:5},(_,i)=>({source_id:book.id,page:i+1,label:String(i+1).padStart(labelStyle==='padded'?3:1,'0'),body:'Chapter '+(i+1)})))
 for(const [what,fields] of [['physical all',{pdf:true}],['printed all',{}],['physical selected',{pdf:true,source:'Book0'}]]){
  const c=fakeContext({projects:[p],sources,source_pages},[],{project:true})
  const base=c.db.from;c.db.from=t=>{let q=base(t);q.or=()=>q;return q}
  const from=what==='printed all'&&labelStyle==='padded'?'001':'1',to=what==='printed all'&&labelStyle==='padded'?'005':'5'
  const read=await readPages(c,{project:'books',from,to,...fields})
  assert.deepEqual([...read.matchAll(/\(pdf (\d+)\)/g)].map(x=>Number(x[1])),[1,2,3,4,5],labelStyle+' '+what)
 }
}
});
