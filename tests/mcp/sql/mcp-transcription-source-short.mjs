import assert from 'node:assert/strict'
import {openReaderDb} from './fixtures/reader.mjs'
import './fixtures/mcp-edge-runtime.mjs';

const {buildServer} = await import('../../../supabase/functions/mcp/server.ts');
const {createMcpHandler} = await import('../../../supabase/functions/mcp/deps.ts');
const {parseMcpReply} = await import('../../../supabase/functions/mcp/protocol.ts');
const {savePages} = await import('../../../supabase/functions/mcp/tools/transcribe.ts');
const {add} = await import('../../../supabase/functions/mcp/tools/control.ts');

const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try {
 const {owner,project,book}=await f.student('notebook');
 const db={from:t=>{
  assert(['projects','sources','settings'].includes(t));let fields='*',constraints=[],values=[],limit,single=false;
  const param=v=>{values.push(v);return '$'+values.length};
  const valid=k=>{assert(['id','user_id','project_id','status','short'].includes(k));return k};
  const api={select:s=>{fields=s==='*'?'*':valid(s);return api},eq:(k,v)=>{constraints.push(valid(k)+'='+param(v));return api},neq:(k,v)=>{constraints.push(valid(k)+'<>'+param(v));return api},order:()=>api,limit:n=>{limit=n;return api},range:(lo,hi)=>{assert.equal(lo,0);limit=hi+1;return api},maybeSingle:()=>{single=true;return api},then:(ok,err)=>f.q('select '+fields+' from '+t+' where '+constraints.join(' and ')+(limit?' limit '+param(limit):''),values).then(data=>ok({data:single?data[0]:data,error:null}),err)};
  return api;
 }};
 const make=async text=>{const c={userId:owner,db,batch:[]};const receipt=await savePages(c,{client:'claude',project:'notebook',title:'Weekly lecture',pages:[{page:1,text}]});return [receipt,c.batch]};
 const persist=async (batch,tool='save_pages')=>{try{const receipt=await f.as(null,()=>f.value("select mcp_commit($1,$3,'claude','Save notes',$2::jsonb) value",[owner,JSON.stringify(batch),tool]),'service_role');return {action:receipt.action}}catch(e){return {code:e.code,error:e.message}}};
 const inputs=[await make('Monday notes'),await make('Thursday notes')];
 for(const [_,batch] of inputs)assert.ok((await persist(batch)).action,'both staged source inserts must commit');
 const stored=await f.q("select s.short,p.body from sources s join source_pages p on p.source_id=s.id where s.user_id=$1 and s.title='Weekly lecture' order by s.short",[owner]);
 assert.deepEqual(stored,[{short:'weekly-lecture',body:'Monday notes'},{short:'weekly-lecture-2',body:'Thursday notes'}]);
 await f.q("update sources set title='Original',short='original' where id=$1",[book]);
 await f.q("insert into sources(user_id,project_id,title,short) select $1,$2,'Other '||i,'other-'||i from generate_series(1,1000) i",[owner,project]);
 await f.q("insert into sources(user_id,project_id,title,short) values($1,$2,'Final transcript','cap-title')",[owner,project]);
 for(let i=0;i<2;i++){
  const c={userId:owner,db,batch:[]}; const result=await savePages(c,{client:'claude',project:'notebook',title:'Cap title',pages:[{page:1,text:'Late title source'}]});
  assert.ok((await persist(c.batch)).action,'an existing source beyond the first 1,000 must receive a distinct short');

 }
 const keys=(await f.q("select short from sources where project_id=$1 and title='Cap title' order by short",[project])).map(x=>x.short)
 assert.deepEqual(keys,['cap-title-2','cap-title-3']);
 for(const [title,short] of [['Course C#',undefined],['Course C++',undefined],['Custom alias','requested-alias']]){
  const c={userId:owner,db,batch:[]};const args={kind:'book',project:'notebook',fields:{title,...(short?{short}:{})}};
  await add(c,args);assert.ok((await persist(c.batch,'add')).action,title);
 }
 assert.deepEqual((await f.q("select short from sources where project_id=$1 and title like 'Course C%' order by short",[project])).map(x=>x.short),['course-c','course-c-2']);
 assert.equal(await f.value("select short value from sources where project_id=$1 and title='Custom alias'",[project]),'requested-alias');
 const headers=new Headers({'content-type':'application/json',accept:'application/json, text/event-stream'});let seq=0;
 db.rpc=async(name,p)=>{
  if(name==='mcp_seen')return {data:null,error:null};
  assert.equal(name,'mcp_commit');return {data:await f.as(null,()=>f.value('select public.mcp_commit($1,$2,$3,$4,$5) value',[owner,p.p_tool,p.p_source,p.p_summary,JSON.stringify(p.p_commands)]),'service_role'),error:null};
 };
 const c={userId:owner,db};
 const handler=createMcpHandler(()=>buildServer(c))
 const call=async(method,params)=>{
  const id=++seq
  const response=await handler.fetch(new Request('http://localhost/mcp',{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id,method,params})}))
  const session=response.headers.get('Mcp-Session-Id');if(session)headers.set('Mcp-Session-Id',session)
  return parseMcpReply(await response.text(),response.headers.get('content-type')??'',id)
 }

 const wire=await call('tools/call',{name:'save_pages',arguments:{client:'claude',project:'notebook',title:'Weekly lecture',pages:[{page:1,text:'New lesson'}]}});
 assert.match(wire.content.map(x=>x.text).join(' '),/Source: weekly-lecture-3[.]/,'MCP receipt exposes the committed source short');
 console.log('PASS independent same-title plans and preexisting short beyond 1,000 sources allocate distinct persisted names');
}finally{await f.db.close()}
