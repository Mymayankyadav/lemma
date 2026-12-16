import assert from 'node:assert/strict';
import test from 'node:test';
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
  assert.ok(matchesInput(browserCatalog(true,true).browser_read,args));
  assert.equal(matchesInput(browserCatalog(true,false).browser_read,args),false);
  assert.equal(matchesInput(browserCatalog(false).browser_read,args),false);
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
  const request=()=>new Request(resource,{method:'POST',headers:{Authorization:'Bearer a.b.c',
    'Content-Type':'application/json','MCP-Protocol-Version':'2026-07-28','Mcp-Method':'tools/call','Mcp-Name':'browser_read'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'browser_read',arguments:args,
      _meta:{'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientCapabilities':{}}}})});
  for(const flags of [[true,true],[true,false],[false,true],[false,false]]) {
    [v3,drive]=flags;
    const result=await (await serveLife(request(),profile)).json();
    assert.equal(result.result.structuredContent.code, v3&&drive?undefined:'invalid_arguments',JSON.stringify(flags));
  }
  assert.deepEqual(calls,[{name:'browser_read',input:args}]);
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
