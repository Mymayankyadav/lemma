import assert from 'node:assert/strict';
import test from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import {browserTools,browserCatalog} from '../../../supabase/functions/mcp/browser-tools.ts';
import {matchesInput} from '../../../supabase/functions/mcp/life-schema.ts';
import {phoneBrowserArgs} from '../../../supabase/functions/mcp/browser-wire.ts';
import {readBrowserWithSiteAccess} from '../../../supabase/functions/mcp/browser-relay.ts';
import {serveLife} from '../../../supabase/functions/mcp/life-profile.ts';
import {unsupportedStepMessage} from '../../../supabase/functions/mcp/browser-v3.ts';

const session=crypto.randomUUID(),key=crypto.randomUUID();
const caller={owner:crypto.randomUUID(),client:crypto.randomUUID(),session:crypto.randomUUID(),expiresAt:2_000_000_000};
const context={task_ref:'task_fixture_1',generation:3};
const args={op:'next',session,...context,waitSec:1};
const ack={value:{status:'done',session,untrusted:true,payload:{kind:'ack'}}};
const steps={kind:'steps',results:[{step_index:0,outcome:'applied'}]};

test('OS-L65 Design 8: current task next retains its binding through discovery and translation',()=>{
  assert.ok(matchesInput(browserTools.browser_read.inputSchema,args));
  // Discovery uses JSON Schema 2020-12 object closure, not the smaller
  // InputSchema admission parser. Check it with its actual schema validator.
  const ajv=new Ajv2020({strict:false}).addFormat('uuid',/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
    .addFormat('date-time',value=>Number.isFinite(Date.parse(value)));
  assert.ok(ajv.compile(browserCatalog(true,true).browser_read)(args));
  assert.equal(ajv.compile(browserCatalog(true,false).browser_read)(args),false);
  assert.equal(ajv.compile(browserCatalog(false).browser_read)(args),false);
  const inventory={op:'tabs',session,...context};
  assert.ok(ajv.compile(browserCatalog(true,true).browser_read)(inventory));
  assert.equal(ajv.compile(browserCatalog(true,false).browser_read)(inventory),false);
  assert.equal(ajv.compile(browserCatalog(false).browser_read)(inventory),false);
  assert.deepEqual(phoneBrowserArgs('next',args),{protocol_version:3,...context});
  assert.deepEqual(phoneBrowserArgs('next',{op:'next',session,waitSec:1}),{});
  for(const extra of [{task_ref:context.task_ref},{generation:3},{...context,opening:{source_kind:'standalone',opener_ref:null,opener_version:null}},
    {...context,profile:'private'},{...context,override_kind:'personal'}]) {
    assert.equal(phoneBrowserArgs('next',{op:'next',session,...extra}),null,JSON.stringify(extra));
  }
  assert.equal(phoneBrowserArgs('history',{op:'history',session,...context}),null);
});

test('OS-L65 Design 8: task next requires both default-off flags at the actual Life admission route',async()=>{
  const issuer='https://example.invalid/auth/v1',resource='https://example.invalid/mcp/life';
  let v3=true,drive=true;
  const calls=[];
  const profile={enabled:true,issuer,resource,
    verify:async()=>({sub:caller.owner,client_id:caller.client,session_id:caller.session,iss:issuer,
      role:'authenticated',aud:'authenticated',is_anonymous:false,exp:Math.floor(Date.now()/1000)+60}),
    registered:async()=>true,browserV3Enabled:async()=>v3,driveTasksEnabled:async()=>drive,
    admit:async(_caller,_key,_op,valid)=>valid?'allowed':'invalid_arguments',recordDenial:async()=>true,
    call:async(_caller,_key,name,input)=>{calls.push({name,input});return ack;}};
  const request=input=>new Request(resource,{method:'POST',headers:{Authorization:'Bearer a.b.c',
    'Content-Type':'application/json','MCP-Protocol-Version':'2026-07-28','Mcp-Method':'tools/call','Mcp-Name':'browser_read'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'browser_read',arguments:input,
      _meta:{'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientCapabilities':{}}}})});
  for(const flags of [[true,true],[true,false],[false,true],[false,false]]) {
    [v3,drive]=flags;
    for(const input of [args,{op:'tabs',session,...context}]) {
      const result=await (await serveLife(request(input),profile)).json();
      assert.equal(result.result.structuredContent.code, v3&&drive?undefined:'invalid_arguments',JSON.stringify({flags,input}));
    }
  }
  assert.deepEqual(calls,[{name:'browser_read',input:args},{name:'browser_read',input:{op:'tabs',session,...context}}]);
});

test('OS-L65 Design 8: task next returns only its bound continuation and never queues or drains ordinary owner messages',async()=>{
  const terminal={value:{status:'done',session,untrusted:true,payload:steps}};
  for(const receipt of [ack,terminal,{code:'waiting_for_owner'},{code:'expired'},
    {code:'refused',details:{session,untrusted:true,payload:{kind:'steps',results:[{step_index:0,outcome:'refused'}]}}}]) {
    const calls=[];
    const db={async rpc(name,input){calls.push({name,input});return {data:receipt};}};
    assert.deepEqual(await readBrowserWithSiteAccess(db,caller,key,args,new AbortController().signal),receipt);
    assert.deepEqual(calls,[{name:'drive_chat_browser_read',input:{p_owner:caller.owner,p_oauth_client:caller.client,
      p_auth_session:caller.session,p_expires_at:caller.expiresAt,p_request_key:key,p_session:session,
      p_op:'next',p_task:context.task_ref,p_generation:context.generation}}]);
  }
});

test('OS-L65 Design 8: task continuation rejects unrelated envelopes and preserves old-phone refusal',async()=>{
  for(const receipt of [
    {value:{...ack.value,session:crypto.randomUUID()}},
    {value:{...ack.value,untrusted:false}},
    {value:{...ack.value,payload:{kind:'owner_messages',messages:[]}}},
    {value:{...ack.value,payload:{kind:'steps',results:[{step_index:1,outcome:'applied'}]}}},
    {value:{...ack.value,payload:{kind:'snapshot',text:'Unrelated private page'}}},
  ]) {
    const db={async rpc(){return {data:receipt};}};
    assert.deepEqual(await readBrowserWithSiteAccess(db,caller,key,args,new AbortController().signal),{code:'refused'});
  }
  const db={async rpc(){return {data:{code:'unsupported_step'}};}};
  assert.deepEqual(await readBrowserWithSiteAccess(db,caller,key,args,new AbortController().signal),
    {code:'refused',details:{update_hint:unsupportedStepMessage}});
});

test('OS-L65 Design 9: a signed refusal before the first step preserves its code without a fabricated outcome',async()=>{
  for(const code of ['stale_ref','refused']) {
    const db={async rpc(){return {data:{code,details:{session,untrusted:true,payload:{kind:'steps',results:[]}}}};}};
    assert.deepEqual(await readBrowserWithSiteAccess(db,caller,key,args,new AbortController().signal),{code});
  }
  const db={async rpc(){return {data:{value:{status:'done',session,untrusted:true,payload:{kind:'steps',results:[]}}}};}};
  assert.deepEqual(await readBrowserWithSiteAccess(db,caller,key,args,new AbortController().signal),{code:'refused'});
});

test('OS-L65 Design 8: task tabs preserves the existing tab envelope and exact origin labels without a phone command',async()=>{
  const input={op:'tabs',session,...context};
  const tabs=[{tab_ref:'t1',title:'https://apply.example.org'},{tab_ref:'t2',title:'https://study.example.org'}];
  assert.ok(matchesInput(browserTools.browser_read.inputSchema,input));
  assert.deepEqual(phoneBrowserArgs('tabs',input),{protocol_version:3,...context});
  assert.deepEqual(phoneBrowserArgs('tabs',{op:'tabs',session}),{});
  assert.equal(phoneBrowserArgs('tabs',{...input,opening:{source_kind:'standalone',opener_ref:null,opener_version:null}}),null);
  const expected={value:{status:'done',session,untrusted:true,payload:{kind:'tabs',tabs}}};
  const calls=[];
  const db={async rpc(name,input){calls.push({name,input});return {data:expected};}};
  assert.deepEqual(await readBrowserWithSiteAccess(db,caller,key,input,new AbortController().signal),expected);
  assert.deepEqual(calls,[{name:'drive_chat_browser_read',input:{p_owner:caller.owner,p_oauth_client:caller.client,
    p_auth_session:caller.session,p_expires_at:caller.expiresAt,p_request_key:key,p_session:session,
    p_op:'tabs',p_task:context.task_ref,p_generation:context.generation}}]);
});

test('OS-L65 Design 8: task inventory refuses unrepresentable refs or origins and never leaks other observation fields',async()=>{
  const tab={tab_ref:'t1',title:'https://apply.example.org'};
  const valid={value:{status:'done',session,untrusted:true,payload:{kind:'tabs',tabs:[tab]}}};
  const positive={async rpc(){return {data:valid};}};
  assert.deepEqual(await readBrowserWithSiteAccess(positive,caller,key,{op:'tabs',session,...context},new AbortController().signal),valid);
  for(const tabs of [[{...tab,tab_ref:'tab:private'}],[{...tab,tab_ref:'x'.repeat(65)}],
    [{...tab,title:'https://'+'a'.repeat(60)+'.'+'b'.repeat(60)+'.example.org'}],
    [{...tab,title:'Private page title'}],[{...tab,field:'private_field'}],
    Array.from({length:21},(_,i)=>({...tab,tab_ref:'tab'+i}))]) {
    const db={async rpc(){return {data:{value:{status:'done',session,untrusted:true,payload:{kind:'tabs',tabs}}}};}};
    assert.deepEqual(await readBrowserWithSiteAccess(db,caller,key,{op:'tabs',session,...context},new AbortController().signal),
      {code:'refused'},JSON.stringify(tabs));
  }
});
