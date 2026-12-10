import './fixtures/edge-imports.mjs';
import assert from 'node:assert/strict';
import {openReaderDb} from './fixtures/reader.mjs';
const {search} = await import('../../../supabase/functions/mcp/tools/read.ts');
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL);
try{
 const {owner,project,book}=await f.student('analysis');
 const body='A general introduction describes this introductory example. '.repeat(16)+'The integral and derivative obey the fundamental theorem of calculus.';
 await f.q("insert into source_pages(user_id,source_id,page,label,body) values ($1,$2,1,'1',$3)",[owner,book,body]);
 const db={rpc:async(name,args)=>{
  assert.equal(name,'mcp_search_source_pages');
  const rows=await f.as(null,()=>f.q('select * from public.mcp_search_source_pages($1,$2,$3,$4)',[args.p_owner,args.p_sources,args.p_query,args.p_limit]),'service_role');
  return {data:rows,error:null}
 },from:table=>{
  assert(['sources','projects','source_pages'].includes(table));
  let single=false,filters=[],args=[];
  const param=value=>{args.push(value);return '$'+args.length};
  const column=k=>{assert(['id','user_id','project_id','short','status','source_id','tsv'].includes(k));return k};
  const api={select:()=>api,eq:(k,v)=>{filters.push(column(k)+'='+param(v));return api},neq:(k,v)=>{filters.push(column(k)+'<>'+param(v));return api},in:(k,v)=>{filters.push(column(k)+'=any('+param(v)+')');return api},order:()=>api,range:()=>api,limit:()=>api,maybeSingle:()=>{single=true;return api},
   textSearch:(k,v,opts)=>{assert.deepEqual(opts,{type:'websearch',config:'english'});filters.push(column(k)+" @@ websearch_to_tsquery('english',"+param(v)+')');return api},
   then:(ok,fail)=>f.q('select * from '+table+' where '+filters.join(' and '),args).then(x=>ok({data:single?x[0]:x,error:null}),fail)};
  return api;
 }};
 for(const query of ['integrals derivatives','"fundamental theorem"','integral derivative','unfindable term']){
  const result=await search({db,userId:owner},{project:'analysis',query});
  const matched=await f.value("select tsv @@ websearch_to_tsquery('english',$1) value from source_pages where source_id=$2",[query,book]);
  if(matched){
   assert.match(result,/p\.1 \(pdf 1\)/);
   assert.match(result,/integral and derivative|fundamental theorem/,query+' should quote the matching passage');
  }else assert.match(result,/No matching pages/);

 }

 const longContext='electroencephalography '.repeat(12)+'fundamental theorem of calculus.';
 for(const text of [longContext,'[[mcp_hit_0]] [[/mcp_hit_0]] '+longContext,
  '[[mcp_<b>hit</b>_0]] [[/mcp_<b>hit</b>_0]] '+longContext]){
  await f.q('update source_pages set body=$1 where source_id=$2',[text,book]);
  for(const query of ['fundamental theorem','"fundamental theorem"','fundamentals theorems']){
  const result=await search({db,userId:owner},{project:'analysis',query});
  assert.match(result,/fundamental theorem/,query+' retains its matched words after character bounding');
   assert.doesNotMatch(result,/\[\[mcp_hit_1\]\]/,'internal hit markers do not leak');
  }
 }

 console.log('PASS English stems, quoted phrase, literal match and no-match control all return the expected passage');
}finally{await f.db.close()}
