// Node 22; no dependencies. Set MCP_URL in the environment; do not print it.
import assert from 'node:assert/strict';
import { selftestRequest } from './selftest-request.mjs';
import { formatSelftestHttpFailure } from './smoke-diagnostics.mjs';
const url=process.env.MCP_URL;
if(!url)throw Error('MCP_URL environment variable is required');
const names=['resume','get','read_pages','search','save_pages','start_session','save_progress','end_session','propose_cards','propose_card_edits','propose_plan','propose_plan_change','create_project','proposals','decide','set_prompt','history','undo','edit','add','delete','review','grade','study'];
const readTools=new Set(['resume','get','read_pages','search','proposals','history','review']);
let seq=0;
let sessionId;
const headers=()=>({
  'Content-Type':'application/json',
  'Accept':'application/json, text/event-stream',
  ...(sessionId?{'Mcp-Session-Id':sessionId}:{})
});
async function call(method,params={}){
  const id=++seq;
  const res=await fetch(url,{method:'POST',headers:headers(),body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
  assert.equal(res.ok,true,method+' returned HTTP '+res.status);
  sessionId ||= res.headers.get('Mcp-Session-Id')||undefined;
  const body=await res.text();
  const messages=res.headers.get('Content-Type')?.includes('text/event-stream')
    ?body.split(/\r?\n/).filter(line=>line.startsWith('data:'))
       .map(line=>JSON.parse(line.slice(5).trim()))
    :[JSON.parse(body)];
  const record=messages.find(x=>x.id===id);
  assert.ok(record,method+' response missing');
  assert.equal(record.error,undefined,method+' error: '+record.error?.message);
  return record.result;
}
// The self-test runs in four independent partitions. The Edge worker can
// terminate a long request before 150s, so keep each partition comfortably bounded.
for(const part of [1,2,3,4]){
  const started=Date.now();
  let res;
  try {
    res=await fetch(selftestRequest(url,part,AbortSignal.timeout(140_000),process.env.GITHUB_ACTIONS==='true'));
  } catch(error) {
    const kind=error instanceof Error&&error.name==='TimeoutError'?'timeout':'network error';
    console.error('FAIL selftest part '+part+' request ('+kind+') after '+(Date.now()-started)+'ms');
    throw new Error('MCP selftest request failed (endpoint redacted)');
  }
  // A gateway can return HTML/plain text or a generic 503 with no steps.
  // Keep diagnostic output strictly to status, MIME class and elapsed time:
  // the URL contains the connector secret and response bodies may contain data.
  const diagnostic=()=>formatSelftestHttpFailure({
    part,status:res.status,contentType:res.headers.get('Content-Type'),
    elapsedMs:Date.now()-started,
  });
  let self;
  try {
    self=await res.json();
  } catch {
    throw new Error(formatSelftestHttpFailure({
      part,status:res.status,contentType:res.headers.get('Content-Type'),
      elapsedMs:Date.now()-started,parseFailure:true,
    }));
  }
  console.log('Selftest part '+part+' in '+(Date.now()-started)+'ms; '+(self.steps?.length||0)+' steps');
  for(const step of self.steps||[])console.log((step.ok?'PASS':'FAIL')+' '+step.name+' ('+step.ms+'ms)'+(step.ok?'':' — '+step.detail));
  assert.equal(res.ok,true,diagnostic());
  assert.equal(self.ok,true,'selftest part '+part+' did not pass');
  assert.equal(self.steps?.length,self.expected,'selftest part '+part+' did not complete all checks and cleanup');
  if(part===1)assert.ok(self.steps.some(step=>step.name==='Reader MCP'&&step.ok),'reader MCP selftest missing');
}
console.log('PASS selftest and verified cleanup');
const options=await fetch(url,{method:'OPTIONS'});
assert.equal(options.status,204,'OPTIONS must return HTTP 204');
assert.equal(options.headers.get('Access-Control-Allow-Origin'),'*','CORS origin missing');
console.log('PASS CORS preflight');
const invalidUrl=url.replace(/[a-f0-9]$/i,c=>c.toLowerCase()==='a'?'b':'a');
assert.notEqual(invalidUrl,url,'MCP_URL must end with the path secret');
const denied=await fetch(invalidUrl,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:0,method:'tools/list',params:{}})});
assert.equal(denied.status,404,'an invalid connector secret must be rejected');
console.log('PASS invalid-secret rejection');
const init=await call('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'lemma-smoke',version:'1.0.0'}});
assert.ok(init.serverInfo,'initialize missing server info');
console.log('PASS initialize');
const notify=await fetch(url,{method:'POST',headers:headers(),
  body:JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})});
assert.equal(notify.ok,true,'initialized notification returned HTTP '+notify.status);
const tools=await call('tools/list');
assert.equal(tools.tools.length,24,'wrong tool count');
assert.deepEqual(tools.tools.map(t=>t.name).sort(),names.sort(),'tool names differ');
assert.ok(JSON.stringify(tools).length<=15000,'tools/list exceeds 15,000 characters');
for(const t of tools.tools){
  assert.equal(typeof t.description,'string',t.name+' lacks description');
  assert.ok(t.inputSchema,t.name+' lacks schema');
  assert.equal(t.annotations?.readOnlyHint,readTools.has(t.name),t.name+' read-only hint mismatch');
  if(!readTools.has(t.name)){
    assert.equal(t.annotations?.destructiveHint,false,t.name+' must be nondestructive');
    assert.equal(t.annotations?.openWorldHint,false,t.name+' must not be open-world');
  }
}
console.log('PASS tools/list: 24 tools, '+JSON.stringify(tools).length+' characters');
// N160: the deployed registry and reads must match this repository's manifest.
import {readFile} from 'node:fs/promises';
const manifestResources=JSON.parse(await readFile(new URL('../../docs/v6/capability-registry/lemma_command_resources.json',import.meta.url),'utf8')).resources.map(r=>r.resource).sort();
const listed=await call('tools/call',{name:'get',arguments:{what:'resources'}});
const discovery=JSON.parse((listed.content||[]).map(item=>item.text||'').join(''));
const deployedResources=discovery.resources.map(r=>r.resource).sort();
assert.deepEqual(deployedResources,manifestResources,'deployed registered resources differ from docs/v6/capability-registry/lemma_command_resources.json');
const readerBooks=await call('tools/call',{name:'get',arguments:{what:'reader_books',limit:1}});
if(discovery.reader){
  assert.deepEqual(discovery.reader.reads,['reader_books','reader_book','reader_section','reader_marks','reader_position','reader_next']);
  assert.deepEqual(discovery.reader.commands.reader_turns,['claim','renew','reply']);
  assert.notEqual(readerBooks.isError,true,'enabled reader_books failed');
  const reader=JSON.parse(readerBooks.content[0].text);
  assert.ok(Array.isArray(reader.books)&&reader.books.length<=1,'reader_books exceeded its requested limit');
}else{
  assert.equal(readerBooks.isError,true,'flag-off reader_books must be unavailable');
}
console.log('PASS reader discovery and bounded book read follow the reader flag');
for(const what of ['today','connection','devices']){
  const read=await call('tools/call',{name:'get',arguments:{what}});
  assert.notEqual(read.isError,true,'get '+what+' failed');
  assert.equal(JSON.parse((read.content||[]).map(item=>item.text||'').join('')).what,what,'get '+what+' returned the wrong report');
}
console.log('PASS registered resources match the manifest ('+manifestResources.length+') and the context reads answer');
const resumed=await call('tools/call',{name:'resume',arguments:{}});
const resumeText=(resumed.content||[]).map(item=>item.text||'').join('\n');
assert.doesNotMatch(resumeText,/zz-selftest/i,'self-test leaked into owner resume packet');
console.log('PASS self-test fixtures excluded from owner resume');
console.log('PASS all MCP smoke checks');
