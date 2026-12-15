import assert from 'node:assert/strict';
import test from 'node:test';
import commands from '../../../contracts/v1/device-command.fixtures.json' with {type:'json'};
import views from '../../../contracts/v2/browser-view-step.fixtures.json' with {type:'json'};
import media from '../../../contracts/v2/media-info.fixtures.json' with {type:'json'};
import siteAccess from '../../../contracts/v2/site-access-request.fixtures.json' with {type:'json'};
import catalog from './companion-tools-list.fixture.mjs';
import {serveLife,lifeInstructions} from '../../../supabase/functions/mcp/life-profile.ts';
import {readBrowserWithSiteAccess,relayBrowser} from '../../../supabase/functions/mcp/browser-relay.ts';
import {owner,client,authSession,session,jpegBase64} from './cobrowse-fixture.mjs';

const resource = 'https://example.invalid/functions/v1/mcp/life';
const issuer = 'https://example.invalid/auth/v1';
const legacy = '2025-11-25';
const modern = '2026-07-28';
const caller = {owner,client,session:authSession,expiresAt:2_000_000_000};
const key = '50000000-0000-4000-8000-000000000005';
const signal = new AbortController().signal;
const clock = {now:() => 0,wait:async () => assert.fail('The terminal receipt is ready')};
const profile = overrides => ({enabled:true,issuer,resource,
  verify:async () => ({sub:owner,client_id:client,session_id:authSession,exp:caller.expiresAt,
    aud:'authenticated',role:'authenticated',is_anonymous:false,iss:issuer}),
  registered:async () => true,
  admit:async (_caller,_key,_operation,valid) => valid ? 'allowed' : 'invalid_arguments',
  recordDenial:async () => true,call:async () => ({value:{untrusted:true}}),...overrides,
});
function request(method,params = {},version = modern) {
  return new Request(resource,{method:'POST',headers:{Authorization:'Bearer fixture.access.token',
    'Content-Type':'application/json','MCP-Protocol-Version':version,'Mcp-Method':method,
    ...(params.name ? {'Mcp-Name':params.name} : {}),
  },body:JSON.stringify({jsonrpc:'2.0',id:71,method,params:{...params,...(version === modern ? {
    _meta:{'io.modelcontextprotocol/protocolVersion':version,'io.modelcontextprotocol/clientCapabilities':{}},
  } : {})}})});
}

test('S-11 tools/list matches its snapshot for both protocols and carries the connector boundaries', async () => {
  for (const version of [modern,legacy]) {
    const response = await serveLife(request('tools/list',{},version),profile());
    const body = await response.text();
    assert.ok(body.length <= 8000,`${version}: ${body.length}`);
    assert.deepEqual(JSON.parse(body).result.tools,catalog);
    const discovery = version === modern
      ? request('server/discover',{},version)
      : request('initialize',{protocolVersion:legacy,capabilities:{},clientInfo:{name:'fixture',version:'1'}},version);
    const {result} = await (await serveLife(discovery,profile())).json();
    assert.equal(result.instructions,lifeInstructions);
    assert.match(result.instructions,/Never identify people by face; quote sources only; no personal profiles\./u);
    assert.match(result.instructions,/Never save streams or protected media; suggest legitimate options only\./u);
    assert.match(result.instructions,/Never advise ways around protection\./u);
  }
});

test('Part M discovery fits the existing response budget with Research enabled', async () => {
  for (const version of [modern,legacy]) {
    const response = await serveLife(request('tools/list',{},version),profile({researchEnabled:async () => true}));
    assert.equal(response.status,200);
    const body = await response.text();
    assert.ok(Buffer.byteLength(body) <= 8000);
    const tools = JSON.parse(body).result.tools;
    assert.equal(tools.some(tool => tool.name === 'research'),true);
    assert.deepEqual(tools.filter(tool => tool.name !== 'research'),catalog);
  }
});

test('compact discovery retains strict server variants, bounds and target semantics before dispatch', async () => {
  const dispatched = [];
  const rejected = [];
  const p = profile({admit:async (_actor,_key,operation,valid) => {
    if (!valid) rejected.push(operation);
    return valid ? 'allowed' : 'invalid_arguments';
  },call:async (_actor,_key,tool,args) => {
    dispatched.push({tool,args});return {value:{untrusted:true}};
  }});
  for (const step of views.valid) {
    const args = {session,steps:[step]};
    const reply = await (await serveLife(request('tools/call',{name:'browser_act',arguments:args}),p)).json();
    assert.equal(reply.result.isError,undefined);
  }
  assert.equal(dispatched.length,views.valid.length);
  const invalid = [
    ...views.invalid.map(step => ['browser_act',{session,steps:[step]}]),
    ...views.invalidSemantic.map(step => ['browser_act',{session,steps:[step]}]),
    ['browser_act',{session,steps:[views.valid[0],{click:'e1'}]}],
    ['browser_act',{session,steps:Array(6).fill(views.valid[0])}],
    ['browser_act',{session,steps:[{kind:'clear_marks',text:'unexpected'}]}],
    ['browser_read',{op:'capture'}],
    ['browser_read',{op:'capture',capture_id:session,code:'AAA-BBB'}],
    ['browser_read',{op:'media_info',tab:''}],
    ['browser_read',{op:'turn',code:'AAA-BBB',session}],
  ];
  for (const [name,args] of invalid) {
    const reply = await (await serveLife(request('tools/call',{name,arguments:args}),p)).json();
    assert.equal(reply.result.structuredContent.code,'invalid_arguments',JSON.stringify(args));
  }
  assert.equal(dispatched.length,views.valid.length);
  assert.equal(rejected.length,invalid.length);
});

test('media_info accepts its optional tab and resolves the caller’s sole attached session', async () => {
  for (const args of [{op:'media_info'},{op:'media_info',tab:'tab-1'},{op:'media_info',session,tab:'tab-1'}]) {
    const phoneArgs = args.tab ? {tab_ref:args.tab} : {};
    const command = {...commands.valid[0],kind:'media_info',protocol_version:2,session_id:session,
      correlation_id:key,args:phoneArgs};
    const payload = {kind:'media_info',...media.valid[0]};
    const signed = {protocol_version:2,command_id:command.command_id,completed_at:command.issued_at,outcome:'done',payload};
    const calls = [];
    const db = {async rpc(name,params) {
      calls.push(name);
      if (name === 'life_cobrowse_begin') {
        assert.equal(params.p_session,args.session ?? null);
        assert.deepEqual(params.p_args,phoneArgs);
        return {data:{command},error:null};
      }
      if (name === 'life_cobrowse_poll') return {data:{state:'result',result:signed},error:null};
      assert.equal(name,'life_cobrowse_release');
      assert.equal(params.p_valid,true);
      return {data:{value:{status:'done',session,payload}},error:null};
    }};
    const p = profile({call:async (_actor,_requestKey,tool,input) => {
      assert.deepEqual(input,args);
      return relayBrowser(db,caller,key,tool,input,signal,clock);
    }});
    const reply = await (await serveLife(request('tools/call',{name:'browser_read',arguments:args}),p)).json();
    assert.deepEqual(reply.result.structuredContent,{status:'done',session,payload,untrusted:true});
    assert.deepEqual(calls,['life_cobrowse_begin','life_cobrowse_poll','life_cobrowse_release']);
  }
});

test('an explicit-session media read leaves pending site-access answers for the next ordinary browser read', async () => {
  const command = {...commands.valid[0],kind:'media_info',protocol_version:2,session_id:session,
    correlation_id:key,args:{}};
  const payload = {kind:'media_info',...media.valid[0]};
  const signed = {protocol_version:2,command_id:command.command_id,completed_at:command.issued_at,outcome:'done',payload};
  let delivered = false;
  const calls = [];
  const db = {async rpc(name) {
    calls.push(name);
    if (name === 'life_cobrowse_begin') return {data:{command},error:null};
    if (name === 'life_cobrowse_poll') return {data:{state:'result',result:signed},error:null};
    if (name === 'life_cobrowse_release') return {data:{value:{status:'done',session,payload}},error:null};
    assert.equal(name,'life_site_access_answers');
    delivered = true;
    return {data:{answers:[siteAccess.validResults.find(result => result.status === 'granted')]},error:null};
  }};
  assert.deepEqual(await readBrowserWithSiteAccess(db,caller,key,{op:'media_info',session},signal,clock),
    {value:{status:'done',session,payload,untrusted:true}});
  assert.equal(delivered,false);
  assert.deepEqual(calls,['life_cobrowse_begin','life_cobrowse_poll','life_cobrowse_release']);
});

test('only capture can add a JPEG content item and malformed image results fail closed', async () => {
  const capture = {op:'capture',capture_id:session};
  const image = {mimeType:'image/jpeg',data:jpegBase64};
  for (const version of [modern,legacy]) {
    const good = await (await serveLife(request('tools/call',{name:'browser_read',arguments:capture},version),
      profile({call:async () => ({value:{untrusted:true},image})}))).json();
    assert.deepEqual(good.result.content[1],{type:'image',...image});
    assert.equal(Object.hasOwn(good.result.structuredContent,'image'),false);
  }
  for (const [name,args,badImage] of [
    ['life_context',{},image],
    ['browser_read',{op:'captures'},image],
    ['browser_read',capture,{...image,mimeType:'image/png'}],
    ['browser_read',capture,{...image,data:jpegBase64+'\n'}],
    ['browser_read',capture,{...image,data:'a'.repeat(1_398_108)}],
    ['browser_read',capture,{...image,data:btoa('not a JPEG')}],
  ]) {
    const reply = await (await serveLife(request('tools/call',{name,arguments:args}),
      profile({call:async () => ({value:{untrusted:true},image:badImage})}))).json();
    assert.equal(reply.error.code,-32603);
    assert.equal(reply.result,undefined);
  }
});

test('five full Unicode view answers fit the bounded MCP envelope', async () => {
  const steps = Array.from({length:5},() => ({kind:'say',text:'🧭'.repeat(4000)}));
  let calls = 0;
  const p = profile({call:async (_caller,_key,_tool,args) => {
    calls++;
    assert.deepEqual(args.steps,steps);
    return {value:{untrusted:true,status:'done'}};
  }});
  const response = await serveLife(request('tools/call',{name:'browser_act',arguments:{session,steps}}),p);
  assert.equal(response.status,200);
  assert.equal((await response.json()).result.structuredContent.status,'done');
  assert.equal(calls,1);
  const literal = request('tools/call',{name:'browser_act',arguments:{session,steps}});
  const escaped = (await literal.text()).replace(/[\u007f-\uffff]/g,unit => '\\u'+unit.charCodeAt(0).toString(16).padStart(4,'0'));
  assert.ok(Buffer.byteLength(escaped) > 128*1024);
  const escapedResponse = await serveLife(new Request(resource,{method:'POST',headers:literal.headers,body:escaped}),p);
  assert.equal(escapedResponse.status,200);
  assert.equal((await escapedResponse.json()).result.structuredContent.status,'done');
  assert.equal(calls,2);
  const oversized = new Request(resource,{method:'POST',headers:{Authorization:'Bearer fixture.access.token',
    'Content-Type':'application/json','MCP-Protocol-Version':legacy,
  },body:JSON.stringify({jsonrpc:'2.0',id:71,method:'tools/call',params:{name:'browser_act',
    arguments:{session,steps:[{kind:'say',text:'x'.repeat(256*1024)}]},
  }})});
  assert.equal((await serveLife(oversized,p)).status,413);
  assert.equal(calls,2);
});

test('view relay binds its queued command to the requested session, correlation and exact steps', async () => {
  const args = {session,steps:[views.valid[0]]};
  const command = {...commands.valid.find(command => command.kind === 'act'),session_id:session,correlation_id:key,args:{steps:args.steps}};
  for (const altered of [
    {...command,session_id:client},
    {...command,correlation_id:client},
    {...command,args:{steps:[{...views.valid[0],text:'Different answer'}]}},
    {...command,args:{steps:[{kind:'click',target_ref:'e1'}],snapshot_ref:'snapshot-other'}},
  ]) {
    const calls = [];
    const db = {async rpc(name,params) {
      calls.push(name);
      if (name === 'life_cobrowse_begin') return {data:{command:altered},error:null};
      assert.equal(name,'life_cobrowse_release');
      assert.equal(params.p_valid,false);
      return {data:{code:'refused'},error:null};
    }};
    assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',args,signal,clock),{code:'refused'});
    assert.deepEqual(calls,['life_cobrowse_begin','life_cobrowse_release']);
  }
});

test('view relay refuses a release whose audited payload differs from the signed receipt', async () => {
  const args = {session,steps:[views.valid[0]]};
  const command = {...commands.valid.find(command => command.kind === 'act'),session_id:session,correlation_id:key,args:{steps:args.steps}};
  const payload = {kind:'steps',results:[{step_index:0,outcome:'applied'}]};
  const reply = {protocol_version:1,command_id:command.command_id,completed_at:command.issued_at,outcome:'done',payload};
  for (const value of [
    {status:'done',session:client,payload},
    {status:'done',session,payload:{...payload,private_value:'fixture'}},
    {status:'done',session,payload:{kind:'steps',results:[{step_index:0,outcome:'refused'}]}},
    {status:'refused',session,payload},
  ]) {
    const db = {async rpc(name,params) {
      if (name === 'life_cobrowse_begin') return {data:{command},error:null};
      if (name === 'life_cobrowse_poll') return {data:{state:'result',result:reply},error:null};
      assert.equal(name,'life_cobrowse_release');
      assert.equal(params.p_valid,true);
      return {data:{value},error:null};
    }};
    assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',args,signal,clock),{code:'refused'});
  }
});

test('a paused view receipt preserves its signed applied prefix and interruption outcome', async () => {
  const args = {session,steps:[views.valid[0],views.valid[3],views.valid[2]]};
  const command = {...commands.valid[0],session_id:session,correlation_id:key,args:{steps:args.steps}};
  const payload = {kind:'steps',results:[{step_index:0,outcome:'applied'},{step_index:1,outcome:'paused'}]};
  const reply = {protocol_version:1,command_id:command.command_id,completed_at:command.issued_at,outcome:'paused',payload};
  const db = {async rpc(name,params) {
    if (name === 'life_cobrowse_begin') return {data:{command},error:null};
    if (name === 'life_cobrowse_poll') return {data:{state:'result',result:reply},error:null};
    assert.equal(name,'life_cobrowse_release');
    assert.equal(params.p_valid,true);
    assert.equal(params.p_completed_at,reply.completed_at);
    return {data:{code:'paused',details:{session,payload}},error:null};
  }};
  assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',args,signal,clock),
    {code:'paused',details:{session,payload,untrusted:true}});
});

test('a pending owner message reaches MCP before the phone wait and keeps site answers pending', async () => {
  const messages = [
    {id:key,seq:2,text:'Check the selected paragraph.',capture_ids:[session],created_at:'2026-12-08T10:00:00.123456+00:00'},
    {id:owner,seq:5,text:'Look at the next line, too.',capture_ids:[],created_at:'2026-12-08T10:00:01+00:00'},
  ];
  const value = {status:'done',session,payload:{kind:'owner_messages',messages},untrusted:true};
  const calls = [];
  const db = {async rpc(name,args) {
    calls.push(name);
    assert.equal(name,'life_browser_next');
    assert.deepEqual(args,{p_owner:owner,p_oauth_client:client,p_auth_session:authSession,p_expires_at:caller.expiresAt,
      p_request_key:key,p_session:session,p_wait_ms:25000});
    return {data:{value:{...value,internal:'private'}},error:null};
  }};
  const p = profile({call:async (_caller,_key,tool,args) => {
    assert.equal(tool,'browser_read');
    return readBrowserWithSiteAccess(db,caller,key,args,signal,clock);
  }});
  const response = await serveLife(request('tools/call',{name:'browser_read',arguments:{op:'next',session}}),p);
  const {result} = await response.json();
  assert.deepEqual(result.structuredContent,value);
  assert.deepEqual(result.content,[{type:'text',text:JSON.stringify(value)}]);
  assert.deepEqual(calls,['life_browser_next']);
});

test('owner messages require the exact audited session, a closed payload and strictly increasing sequences', async () => {
  const message = {id:key,seq:2,text:'A note',capture_ids:[],created_at:'2026-12-08T10:00:00Z'};
  const payload = {kind:'owner_messages',messages:[message]};
  const value = {status:'done',session,payload,untrusted:true};
  for (const data of [
    {code:'denied',details:value},
    {value:{...value,session:client}},
    {value:{...value,status:'paused'}},
    {value:{...value,untrusted:false}},
    {value:{...value,payload:{...payload,internal:'private'}}},
    ...[[],[{...message,text:''}],[{...message,text:'a'.repeat(2001)}],[{...message,capture_ids:Array(5).fill(key)}],
      [{...message,capture_ids:['no UUID']}],[{...message,created_at:'yesterday'}],[{...message,seq:0}],
      [{...message,extra:'private'}],[message,{...message,id:client,seq:1}],[message,{...message,seq:3}],
    ].map(messages => ({value:{...value,payload:{...payload,messages}}})),
  ]) {
    const db = {async rpc(name) {
      assert.equal(name,'life_browser_next');
      return {data,error:null};
    }};
    assert.deepEqual(await relayBrowser(db,caller,key,'browser_read',{op:'next',session},signal,clock),{code:'refused'});
  }
});

test('a standalone browser_act say reaches the co-browsing relay with the exact contracted phone step', async () => {
  const step = views.valid.find(view => view.kind === 'say');
  const payload = {kind:'steps',results:[{step_index:0,outcome:'applied'}]};
  const command = {...commands.valid.find(wire => wire.kind === 'act'),args:{steps:[step]},session_id:session,correlation_id:key};
  const result = {protocol_version:1,command_id:command.command_id,completed_at:command.issued_at,outcome:'done',payload};
  const calls = [];
  const db = {async rpc(name,args) {
    calls.push(name);
    switch (name) {
      case 'life_cobrowse_begin':
        assert.equal(args.p_op,'act');
        assert.equal(args.p_session,session);
        assert.deepEqual(args.p_args,command.args);
        return {data:{command},error:null};
      case 'life_cobrowse_poll':
        return {data:{state:'result',result},error:null};
      default:
        assert.equal(name,'life_cobrowse_release');
        assert.equal(args.p_valid,true);
        assert.equal(args.p_completed_at,result.completed_at);
        return {data:{value:{status:'done',session,payload}},error:null};
    }
  }};
  const p = profile({call:(_caller,_key,tool,args) => relayBrowser(db,caller,key,tool,args,signal,clock)});
  const response = await serveLife(request('tools/call',{name:'browser_act',arguments:{session,steps:[step]}}),p);
  const reply = await response.json();
  assert.deepEqual(reply.result.structuredContent,{status:'done',session,payload,untrusted:true});
  assert.deepEqual(calls,['life_cobrowse_begin','life_cobrowse_poll','life_cobrowse_release']);
});
