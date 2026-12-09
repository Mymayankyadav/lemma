import test from 'node:test';
import assert from 'node:assert/strict';
import {serveLife, lifeErrors, oauthCaller} from '../../../supabase/functions/mcp/life-profile.ts';
import {admitLife, callLife, recordLifeDenial, registeredLifeClient} from '../../../supabase/functions/mcp/life-gateway.ts';
import Ajv2020 from 'ajv/dist/2020.js';

const modern = '2026-07-28', legacy = '2025-11-25';
const issuer = 'http://127.0.0.1:54321/auth/v1';
const resource = 'http://127.0.0.1:54321/functions/v1/mcp/life';
const owner = '10000000-0000-4000-a000-000000000001';
const client = '20000000-0000-4000-a000-000000000002';
const session = '30000000-0000-4000-a000-000000000003';
const claims = () => ({sub: owner, client_id: client, session_id: session, aud: 'authenticated',
  role: 'authenticated', is_anonymous: false, iss: issuer, exp: Math.floor(Date.now() / 1000) + 30});
const profile = overrides => ({enabled: true, issuer, resource, verify: async token => token === 'a.b.c' ? claims() : null,
  registered: async () => true,
  admit: async (_caller, _key, _tool, validArguments) => validArguments ? 'allowed' : 'invalid_arguments',
  recordDenial: async () => true,
  call: async () => ({value: {stopped: true}}), ...overrides});

function request(method, params, {version = modern, headerOverrides, path = resource, notification = false, id = 71} = {}) {
  const headers = {'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream',
    'Authorization': 'Bearer a.b.c', 'Mcp-Method': method, ...(version ? {'MCP-Protocol-Version': version} : {}),
    ...(typeof (params?.name ?? params?.taskId) === 'string' ? {'Mcp-Name': params.name ?? params.taskId} : {}), ...headerOverrides};
  const metadata = version === legacy || !version ? {} : {
    _meta: {'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientCapabilities': {}},
  };
  return new Request(path, {method: 'POST', headers, body: JSON.stringify({
    jsonrpc: '2.0', ...(notification ? {} : {id}), method, params: {...metadata, ...params},
  })});
}
const call = (tool, args) => request('tools/call', {name: tool, arguments: args});

test('an existing Life draft can carry a payload above the Research operation limit',async () => {
  const args = {kind:'note',payload:{title:'Field notes',body:'📝'.repeat(8500)},reason:'Keep these notes'};
  const draft = call('propose',args);
  assert.ok(Buffer.byteLength(await draft.clone().text()) > 32 * 1024);
  let writes = 0;
  const response = await serveLife(draft,profile({
    researchEnabled:async () => assert.fail('Existing Life calls do not require a Research flag check'),
    call:async (_caller,_key,tool,received) => {
      assert.equal(tool,'propose');
      assert.deepEqual(received,args);
      writes++;
      return {value:{status:'drafted'}};
    },
  }));
  assert.equal(response.status,200);
  assert.equal((await response.json()).result.structuredContent.status,'drafted');
  assert.equal(writes,1);
});

function assertInvalidArguments(reply, label) {
  assert.equal(reply.error,undefined,label);
  assert.equal(reply.result?.isError,true,label);
  assert.equal(reply.result?.structuredContent?.code,'invalid_arguments',label);
  assert.deepEqual(JSON.parse(reply.result.content[0].text),reply.result.structuredContent,label);
}

test('memory search passes a server-generated vector to the same audited transaction and falls back to text', async () => {
  const calls = [];
  const db = {rpc(name, args) {
    calls.push({name,args});
    return Promise.resolve({data:{value:{items:[]}},error:null});
  }};
  const caller = {owner,client,session,expiresAt:claims().exp};
  const args = {query:'meridian thermos',kinds:['memory'],category:'Shared'};
  const vector = [1,...Array(383).fill(0)];
  const signal = new AbortController().signal;
  const value = await callLife(db,caller,session,'life_search',args,signal,async query => {
    assert.equal(query,args.query);
    return vector;
  });
  assert.deepEqual(value,{value:{items:[]}});
  await callLife(db,caller,session,'life_search',args,signal,async () => {throw new Error('Model unavailable');});
  assert.deepEqual(calls.map(({name}) => name),['life_mcp_call','life_mcp_call']);
  assert.deepEqual(calls[0].args.p_args,args);
  assert.equal(calls[0].args.p_embedding,vector);
  assert.equal(Object.hasOwn(calls[1].args,'p_embedding'),false);
});

test('collection reads return exact decimals in both MCP result representations', async () => {
  const handle = 'collection:' + owner;
  const amount = '12345678901.12345678901', reference = '9007199254740993';
  const rawRpc = `{"value":{"item":{"kind":"collection","handle":"${handle}","title":"Measurements","rows":[
    {"position":1,"title":null,"note":"","url":null,"data":{"amount":${amount},"reference":${reference},"width":12.5,
       "label":"Sample","available":false,"optional":null},"number_text":{"amount":"${amount}","reference":"${reference}","width":"12.5"}}
  ]},"untrusted":true}}`;
  const decoded = JSON.parse(rawRpc);
  assert.notEqual(String(decoded.value.item.rows[0].data.amount), amount);
  assert.notEqual(String(decoded.value.item.rows[0].data.reference), reference);
  let rpcCalls = 0;
  const db = {rpc: async (name, args) => {
    rpcCalls++;
    assert.equal(name,'life_mcp_call');
    assert.equal(args.p_tool,'life_get');
    assert.deepEqual(args.p_args,{handle,part:'body'});
    return {data: JSON.parse(rawRpc), error: null};
  }};
  const p = profile({call: (...args) => callLife(db, ...args)});
  for (const version of [modern, legacy]) {
    const response = await serveLife(request('tools/call',{name:'life_get',arguments:{handle,part:'body'}},{version}),p);
    const {result} = await response.json();
    const item = result.structuredContent.item;
    assert.equal(item.handle,handle);
    assert.equal(result.structuredContent.untrusted,true);
    assert.deepEqual(item.rows,[{...decoded.value.item.rows[0], data: {
      amount,reference,width:'12.5',label:'Sample',available:false,optional:null,
    }}]);
    assert.deepEqual(JSON.parse(result.content[0].text),result.structuredContent);
  }
  assert.equal(rpcCalls,2);
});

test('discovers stateless MCP and returns a private, sorted tool list within 8,000 characters', async () => {
  const response = await serveLife(request('server/discover'), profile());
  const {result} = await response.json();
  assert.deepEqual(result.supportedVersions, [modern, legacy]);
  assert.equal(result.resultType, 'complete');
  assert.equal(result._meta['io.modelcontextprotocol/serverInfo'].name, 'lemma-life');
  assert.equal(response.headers.get('Mcp-Session-Id'), null);
  const list = await serveLife(request('tools/list'), profile());
  const body = await list.text();
  assert.ok(body.length <= 8000, body.length);
  const {result: listed} = JSON.parse(body);
  const names = listed.tools.map(tool => tool.name);
  assert.deepEqual(names, names.toSorted());
  assert.deepEqual(names,['access','browser_act','browser_read','browser_request_site','life_context','life_get','life_search','lookup','propose']);
  const siteTool = listed.tools.find(tool => tool.name === 'browser_request_site');
  assert.match(siteTool.description,/only after a step was refused as "not on your site list"/);
  assert.match(siteTool.description,/reason in the user’s own words/);
  assert.equal(listed.cacheScope, 'private');
  assert.equal(listed.ttlMs, 86_400_000);
  assert.equal(listed.resultType, 'complete');
});

test('OS-L47 Research discovery keeps the privacy and quoting boundaries within 8,000 characters',async () => {
  let enabled = false;
  const p = profile({researchEnabled:async caller => {
    assert.equal(caller.owner,owner);
    return enabled;
  }});
  const disabled = await (await serveLife(request('tools/list'),p)).json();
  assert.equal(disabled.result.tools.some(tool => tool.name === 'research'),false);
  for (const discovery of [request('server/discover'),request('initialize',
    {protocolVersion:legacy,capabilities:{},clientInfo:{name:'fixture',version:'1'}},{version:legacy})]) {
    const {result} = await (await serveLife(discovery,p)).json();
    assert.match(result.instructions,/start\(question,depth,prefer\?,avoid\?,visible\?\)/);
    assert.match(result.instructions,/report\(summary,findings,disagreements,unverified\)/);
    assert.match(result.instructions,/\{text,citations:\[\{source_id,quote\}\]\}/);
  }
  enabled = true;
  for (const version of [modern,legacy]) for (const id of [session,'x'.repeat(64),'x'.repeat(300)]) {
    const response = await serveLife(request('tools/list',{}, {version,id}),p);
    const body = await response.text();
    assert.ok(body.length <= 8_000,body.length);
    assert.ok(Buffer.byteLength(body) <= 8_000,Buffer.byteLength(body));
    const tools = JSON.parse(body).result.tools;
    assert.equal(JSON.parse(body).id,id);
    const names = tools.map(tool => tool.name);
    assert.deepEqual(names,[...disabled.result.tools.map(tool => tool.name),'research']);
    const research = tools.find(tool => tool.name === 'research');
    assert.deepEqual(research.inputSchema.properties.op.enum,
      ['start','plan','status','add_source','note','report','finish','stop']);
    assert.equal(research.description.split('Data fields by op.')[0].trim(),
      'Read-only ai:public pages on approved sites. Lookup access. Propose for reports. Never identify people by face or compile personal details about a private person. Quote sources only.');
    const drive = tools.find(tool => tool.name === 'browser_act');
    for (const term of ['secure_fill','passkey_required','code_waiting','your_turn_payment','filled','declined','expired']) {
      assert.match(drive.description,new RegExp('(?:^|\\. )' + term + '\\b[^.]+\\.'));
    }
    const site = tools.find(tool => tool.name === 'browser_request_site');
    assert.match(site.description,/only after a step was refused as "not on your site list"/);
    assert.match(site.description,/reason in the user’s own words/);
  }
});

test('flag changes invalidate discovery immediately on the same connector authorization',async () => {
  let enabled = false;
  const p = profile({researchEnabled:async () => enabled});
  for (const next of [false,true,false]) {
    enabled = next;
    const {result} = await (await serveLife(request('tools/list',{}, {version:modern}),p)).json();
    assert.equal(result.cacheScope,'private');
    assert.equal(result.ttlMs,0,'the next chat must refetch a list filtered by mutable owner flags');
    assert.equal(result.tools.some(tool => tool.name === 'research'),enabled);
  }
});

test('discovery accepts IDs that fit its encoded response and preserves the exact accepted step shapes',async () => {
  for (const enabled of [false,true]) for (const version of [modern,legacy]) {
    const p = profile({researchEnabled:async () => enabled});
    const emptyId = await serveLife(request('tools/list',{}, {version,id:''}),p);
    assert.equal(emptyId.status,200);
    const available = 8_000 - Buffer.byteLength(await emptyId.text());
    for (const id of ['x'.repeat(318),'🙂'.repeat(79),'"'.repeat(159)]) {
      const response = await serveLife(request('tools/list',{}, {version,id}),p);
      assert.equal(response.status,200);
      const body = await response.text();
      assert.ok(Buffer.byteLength(body) <= 8000,Buffer.byteLength(body));
      assert.equal(JSON.parse(body).id,id);
      const act = JSON.parse(body).result.tools.find(tool => tool.name === 'browser_act').inputSchema;
      const validate = new Ajv2020({strict:true,validateFormats:false}).compile(act);
      const validStep = step => validate({session,steps:[step]});
      for (const value of [{click:'e1'},{navigate:'e1'},{type:'e1',text:'Hello'},{select:'e1',value:'choice-ref'}]) {
        assert.equal(validStep(value),true,JSON.stringify(value));
      }
      for (const value of [{click:'e1',navigate:'e2'},{type:'e1'},{click:'e1',headers:{Cookie:'fixture'}}]) {
        assert.equal(validStep(value),false,JSON.stringify(value));
      }
    }
    const fittingIds = ['x'.repeat(available),'🙂'.repeat(Math.floor(available / 4)),'"'.repeat(Math.floor(available / 2))];
    if (!enabled) fittingIds.push('x'.repeat(319),'x'.repeat(600));
    for (const id of fittingIds) {
      const response = await serveLife(request('tools/list',{}, {version,id}),p);
      assert.equal(response.status,200);
      const body = await response.text();
      assert.ok(Buffer.byteLength(body) <= 8_000);
      assert.equal(JSON.parse(body).id,id);
    }
    for (const id of ['x'.repeat(available + 1),'🙂'.repeat(Math.floor(available / 4) + 1),'"'.repeat(Math.floor(available / 2) + 1)]) {
      const response = await serveLife(request('tools/list',{}, {version,id}),p);
      assert.equal(response.status,413);
      assert.equal(await response.text(),'');
    }
  }
  const id = 'x'.repeat(600);
  const ping = await serveLife(request('ping',{}, {version:legacy,id}),profile());
  assert.equal((await ping.json()).id,id,'other RPC methods keep their existing identifier behavior');
});

test('only a task-capable modern client receives an MCP task and can poll it', async () => {
  const task = {taskId:session,status:'working',ttlMs:120000,pollIntervalMs:2000,
    createdAt:'2026-12-05T08:00:00Z',lastUpdatedAt:'2026-12-05T08:00:00Z'};
  let refused = false;
  const p = profile({
    call: async () => ({value:{status:'pending',handle:session,task}}),
    task: async (caller,key,op,id) => {
      assert.equal(caller.client,client);
      assert.notEqual(key,id);
      assert.equal(op,'get');
      assert.equal(id,session);
      if (refused) return {code:'refused',details:{task:{...task,status:'completed'}}};
      return {value:{status:'complete',untrusted:true,summary:'Example',task:{...task,status:'completed'}}};
    },
  });
  const args = {name:'lookup',arguments:{source:'example',action:'search'}};
  const ordinary = await (await serveLife(request('tools/call',args),p)).json();
  assert.equal(ordinary.result.resultType,'complete');
  assert.equal(ordinary.result.structuredContent.handle,session);
  const missing = await serveLife(request('tasks/get',{taskId:session}),p);
  assert.equal(missing.status,400);
  const {error} = await missing.json();
  assert.equal(error.code,-32021);
  assert.deepEqual(error.data,{requiredCapabilities:{extensions:{'io.modelcontextprotocol/tasks':{}}}});
  const _meta = {'io.modelcontextprotocol/protocolVersion': modern, 'io.modelcontextprotocol/clientCapabilities': {
    extensions:{'io.modelcontextprotocol/tasks':{}},
  }};
  const offered = await (await serveLife(request('tools/call',{...args,_meta}),p)).json();
  const {resultType,_meta:serverMeta,...offeredTask} = offered.result;
  assert.equal(resultType,'task');
  assert.equal(serverMeta['io.modelcontextprotocol/serverInfo'].name,'lemma-life');
  assert.deepEqual(offeredTask,task);
  const completed = await (await serveLife(request('tasks/get',{taskId:session,_meta}),p)).json();
  assert.equal(completed.result.status,'completed');
  assert.equal(completed.result.result.structuredContent.untrusted,true);
  refused = true;
  const declined = await (await serveLife(request('tasks/get',{taskId:session,_meta}),p)).json();
  assert.equal(declined.result.status,'completed');
  assert.equal(declined.result.result.isError,true);
  assert.equal(declined.result.result.structuredContent.code,'refused');
});

test('browser tools continue to reject unrepresented operations and fields',async () => {
  const seen = [];
  const p = profile({call:async (_caller,_key,tool,args) => {
    seen.push({tool,args});
    return {value:{status:'done'}};
  }});
  await serveLife(call('browser_act',{session,steps:[{navigate:'e1'},{select:'e2',value:'choice-ref'}]}),p);
  await serveLife(call('browser_read',{op:'history',session,limit:10}),p);
  assert.equal(seen.length,2);
  for (const [tool,args] of [
    ['browser_act',{session,steps:[{navigate:'https://test.invalid'}]}],
    ['browser_act',{session,steps:[{openTab:true}]}],
    ['browser_act',{session,steps:[{type:'e1',text:'text',submit:true}]}],
    ['browser_act',{session,steps:[{click:'e1'}],snapshotAfter:true}],
    ['browser_read',{op:'snapshot',session,screenshot:true}],
    ['browser_read',{op:'next',session,after:1}],
  ]) {
    const response = await serveLife(call(tool,args),p);
    assertInvalidArguments(await response.json(),tool);
  }
  assert.equal(seen.length,2);
});

test('browser act discovers the seven Drive safety terms and accepts only a field reference and fill kind', async () => {
  const seen = [];
  const p = profile({call:async (_caller,_key,tool,args) => {
    seen.push({tool,args});
    return {code:'waiting_for_owner',details:{payload:{kind:'steps',results:[{step_index:0,outcome:'passkey_required'}]}}};
  }});
  const list = await (await serveLife(request('tools/list'),p)).json();
  const description = list.result.tools.find(tool => tool.name === 'browser_act').description;
  for (const term of ['secure_fill','passkey_required','code_waiting','your_turn_payment','filled','declined','expired']) {
    assert.match(description,new RegExp(`(?:^|\\. )${term}\\b[^.]+\\.`));
  }
  assert.match(description,/supervised Drive/);
  const secure_fill = {ref:'e1',kind:'code'};
  const args = {session,steps:[{secure_fill}]};
  const accepted = await (await serveLife(call('browser_act',args),p)).json();
  assert.equal(accepted.result.structuredContent.payload.results[0].outcome,'passkey_required');
  assert.deepEqual(seen,[{tool:'browser_act',args}]);
  for (const step of [
    {secure_fill:{...secure_fill,value:'fixture-only'}},
    {secure_fill:{...secure_fill,kind:'pin'}},
    {secure_fill:{...secure_fill,ref:'https://example.invalid'}},
    {secure_fill,click:'e1'},
  ]) {
    const rejected = await (await serveLife(call('browser_act',{session,steps:[step]}),p)).json();
    assertInvalidArguments(rejected,'browser_act');
  }
  assert.equal(seen.length,1);
});

test('negotiates legacy initialization, acknowledges its notification, and accepts a later tool call', async () => {
  const params = {protocolVersion: legacy, capabilities: {}, clientInfo: {name: 'fixture', version: '1'}};
  for (const version of [null, legacy]) {
    const response = await serveLife(request('initialize', params, {version}), profile());
    assert.equal(response.status, 200);
    const {result} = await response.json();
    assert.equal(result.protocolVersion, legacy);
    assert.equal(result.resultType, undefined);
  }
  const initialized = request('notifications/initialized', {}, {version: legacy, notification: true});
  const acknowledged = await serveLife(initialized, profile());
  assert.equal(acknowledged.status, 202);
  assert.equal(await acknowledged.text(), '');
  const oldCall = request('tools/call', {name: 'access', arguments: {op: 'stop'}}, {version: legacy});
  assert.deepEqual((await (await serveLife(oldCall, profile())).json()).result.structuredContent, {stopped: true});
});

test('validates protocol headers before handling initialize', async () => {
  const p = profile({call: async () => assert.fail('initialize must not invoke a tool')});
  const params = {protocolVersion: legacy, capabilities: {}, clientInfo: {name: 'fixture', version: '1'}};
  const badVersion = {'MCP-Protocol-Version': 'broken'};
  const cases = [
    [request('initialize', params, {version: legacy, headerOverrides: badVersion}), 400, -32022],
    [request('initialize', params, {headerOverrides: badVersion}), 400, -32020],
    [request('initialize', params, {headerOverrides: {'Mcp-Method': 'ping'}}), 400, -32020],
    [request('initialize', {}), 404, -32601],
  ];
  for (const [req, status, code] of cases) {
    const response = await serveLife(req, p);
    assert.equal(response.status, status);
    const {id, error} = await response.json();
    assert.equal(id, 71);
    assert.equal(error?.code, code);
  }
});

test('returns version negotiation, method, and header errors without invoking a tool', async () => {
  const p = profile({call: async () => assert.fail('tool must not run')});
  const cases = [
    [request('ping', {}, {version: '1900-01-01'}), 400, -32022],
    [request('ping', {}, {headerOverrides: {'Mcp-Method': 'tools/call'}}), 400, -32020],
    [request('ping'), 404, -32601],
    [request('tools/call', {name: 'access'}, {headerOverrides: {'Mcp-Name': 'life_get'}}), 400, -32020],
    [request('unknown'), 404, -32601],
    [request('tools/call', {name: 'constructor'}), 200, -32602],
  ];
  for (const [req, status, code] of cases) {
    const res = await serveLife(req, p);
    assert.equal(res.status, status);
    assert.equal((await res.json()).error.code, code);
  }
  const legacyPing = await serveLife(request('ping', {}, {version:legacy}), p);
  assert.equal(legacyPing.status,200);
  assert.deepEqual(await legacyPing.json(),{jsonrpc:'2.0',id:71,result:{}});
});

test('malformed parameters retain the request ID on both MCP versions', async () => {
  let calls = 0;
  const p = profile({admit: async () => assert.fail('malformed wrappers cannot reach admission'), call: async () => {
    calls++;
    return {value: {}};
  }});
  for (const version of [modern, legacy]) {
    for (const [method, id] of [['tools/list', 71], ['tools/call', 0], ['tools/call', 'request-71']]) {
      const params = method === 'tools/call' ? {name: 'access', arguments: {op: 'status'}} : {};
      const template = request(method, params, {version});
      const req = new Request(template.url, {method: 'POST', headers: template.headers,
        body: JSON.stringify({jsonrpc: '2.0', id, method, params: []})});
      const response = await serveLife(req, p);
      assert.equal(response.status, 400);
      const {id: responseId, error} = await response.json();
      assert.equal(error?.code, -32602);
      assert.equal(responseId, id, `${version} ${method}`);
    }
    for (const args of [null, [], 'not an object']) {
      const response = await serveLife(request('tools/call', {name:'access', arguments:args}, {version}), p);
      const {id, error} = await response.json();
      assert.equal(id,71);
      assert.equal(error?.code,-32602);
    }
  }
  assert.equal(calls, 0);
});

test('invalid request envelopes retain a readable ID on both MCP versions', async () => {
  const p = profile({admit: async () => assert.fail('invalid request must not reach admission'),
    call: async () => assert.fail('invalid request must not dispatch')});
  for (const version of [modern, legacy]) {
    const template = request('tools/list', {}, {version});
    const valid = await template.json();
    for (const [body, expectedCode, expectedId] of [
      [JSON.stringify({...valid, method: false}), -32600, 71],
      [JSON.stringify({...valid, id: true}), -32600, null],
      [JSON.stringify(valid).replace('"id":71', '"id":71.0000000000000000001'), -32600, null],
      ['{', -32700, null],
    ]) {
      const req = new Request(template.url, {method: 'POST', headers: template.headers, body});
      const response = await serveLife(req, p);
      assert.equal(response.status, 400);
      const {id, error} = await response.json();
      assert.equal(error?.code, expectedCode);
      assert.equal(id, expectedId, version);
    }
  }
});

test('malformed notifications receive an empty HTTP 400 on both MCP versions', async () => {
  const p = profile({call: async () => assert.fail('notification must not dispatch')});
  for (const version of [modern, legacy]) {
    const template = request('notifications/initialized', {}, {version, notification: true});
    const body = JSON.stringify({...await template.json(), params: []});
    const req = new Request(template.url, {method: 'POST', headers: template.headers, body});
    const response = await serveLife(req, p);
    assert.equal(response.status, 400);
    assert.equal(await response.text(), '', version);
  }
});

test('a verified Life OAuth token must have the configured issuer, role, audience, and live claim bounds', async () => {
  assert.equal(oauthCaller(claims(), issuer)?.owner, owner);
  const replacements = [{iss: issuer + '-other'}, {exp: 1}, {nbf: Math.ceil(Date.now() / 1000) + 60},
    {role: 'service_role'}, {aud: 'other'}, {is_anonymous: true}, {client_id: undefined}, {session_id: null}];
  for (const replace of replacements) {
    const res = await serveLife(call('access', {op: 'status'}), profile({
      verify: async () => ({...claims(), ...replace}), call: async () => assert.fail('invalid token accepted'),
    }));
    assert.equal(res.status, 401);
    assert.match(res.headers.get('WWW-Authenticate'), /oauth-protected-resource/);
  }
  const resourceMetadata = await serveLife(new Request(resource + '/.well-known/oauth-protected-resource'), profile());
  assert.deepEqual((await resourceMetadata.json()).authorization_servers, [issuer]);
  assert.equal((await serveLife(call('access', {op: 'status'}), profile({enabled: false}))).status, 404);
  assert.equal((await serveLife(request('ping', {}, {headerOverrides: {Origin: 'https://example.invalid'}}), profile())).status, 403);
});

test('all baseline tool schemas reject absent, invalid, or extra fields', async () => {
  const p = profile({call: async () => assert.fail('invalid tool input reached the transaction')});
  const cases = [
    ['access', {op: 'status', client: owner}],
    ['life_context', {date: '0000-01-01'}],
    ['life_context', {date: '1900-02-29'}],
    ['life_context', {date: '2026-02-30'}],
    ['life_context', {sections: ['today', 'today']}],
    ['life_search', {query: 'x', limit: 21}],
    ['life_search', {query: 'x', since: 'then'}],
    ['life_search', {query: 'x', since: '0000-01-01T00:00:00Z'}],
    ['life_search', {query: 'x', since: '2026-12-06T17:00:00+16:00'}],
    ['life_search', {query: 'x', until: '2026-12-06T17:00:00-16:00'}],
    ['life_search', {query: 'x', since: '2026-12-06T17:00:00+15:60'}],
    ['life_search', {query: 'x', since: '2026-12-06T17:00:00.1234567Z'}],
    ['life_search', {query: 'x', since: '2026-12-06T24:00:00Z'}],
    ['life_search', {query: 'x', user_id: owner}],
    ['life_get', {}],
    ['life_get', {handle: 'mail:short'}],
    ['propose', {kind: 'note', reason: 'Review', payload: {}, evidence: [{handle: 'abc', owner}]}],
    ['propose', {kind: 'note', reason: 'Review', payload: {title: 'x'}, approve: true}],
  ];
  for (const version of [modern, legacy]) {
    for (const [tool, args] of cases) {
      const response = await serveLife(request('tools/call',{name:tool,arguments:args},{version}), p);
      assert.equal(response.status,200);
      const reply = await response.json();
      assert.equal(reply.id,71);
      assertInvalidArguments(reply,`${version} ${tool}`);
      assert.equal(reply.result.resultType,version === modern ? 'complete' : undefined);
    }
  }
});

test('Life accepts calendar dates and forwards exact search timestamp filters', async () => {
  const seen = [];
  const p = profile({call: async (_caller, _key, tool, args) => {
    seen.push({tool,args});
    return {value: {accepted: true}};
  }});
  const cases = [
    {tool: 'life_context', args: {date: '0001-01-01'}},
    {tool: 'life_context', args: {date: '2000-02-29'}},
    {tool: 'life_context', args: {date: '9999-12-31'}},
    {tool: 'life_search', args: {query: 'x', since: '2024-02-29T10:11:12.123456+15:59',
      until: '2024-02-29T13:14:15.123456000-15:59'}},
  ];
  for (const {tool,args} of cases) {
    const {result} = await (await serveLife(call(tool, args), p)).json();
    assert.deepEqual(result?.structuredContent, {accepted: true}, tool);
  }
  assert.deepEqual(seen, cases);
});

test('only access status accepts a lookup handle', async () => {
  const seen = [];
  const p = profile({call: async (_caller, _key, tool, args) => {
    seen.push({tool,args});
    return {value: {accepted: true}};
  }});
  const stopWithHandle = await serveLife(call('access', {op: 'stop', handle: session}), p);
  assertInvalidArguments(await stopWithHandle.json(),'stop handle');
  const status = await serveLife(call('access', {op: 'status', handle: session}), p);
  assert.deepEqual((await status.json()).result.structuredContent, {accepted: true});
  const stop = await serveLife(call('access', {op: 'stop'}), p);
  assert.deepEqual((await stop.json()).result.structuredContent, {accepted: true});
  assert.deepEqual(seen, [
    {tool: 'access', args: {op: 'status', handle: session}},
    {tool: 'access', args: {op: 'stop'}},
  ]);
});

test('open proposal payloads reject PostgreSQL-incompatible text before dispatch', async () => {
  const seen = [];
  const p = profile({call: async (_caller, _key, tool, args) => {
    seen.push({tool,args});
    return {value: {accepted: true}};
  }});
  for (const payload of [
    {nested: {body: 'text\0after'}}, {nested: ['\ud800']}, {nested: {body: '\udfff'}},
    {'bad\0key': 'value'}, {nested: {'\ud800': 'value'}},
  ]) {
    const result = await serveLife(call('propose', {kind: 'memory', payload, reason: 'Remember this'}), p);
    assertInvalidArguments(await result.json(),'invalid PostgreSQL text');
  }
  assert.deepEqual(seen, []);
  const valid = {kind: 'memory', payload: {nested: ['A valid pair: \ud83d\udcd6', null, 1]}, reason: 'Remember this'};
  const result = await serveLife(call('propose', valid), p);
  assert.deepEqual((await result.json()).result.structuredContent, {accepted: true});
  assert.deepEqual(seen, [{tool: 'propose', args: valid}]);
});

test('proposal nesting is bounded before RPC serialization', async () => {
  let rpcCalls = 0;
  let sent;
  const db = {rpc(name, args) {
    rpcCalls++;
    sent = {name, args: JSON.parse(JSON.stringify(args))};
    return Promise.resolve({data: {value: {status: 'pending'}}, error: null});
  }};
  const p = profile({call: (...args) => callLife(db, ...args)});
  const template = call('propose', {kind: 'note', payload: {nested: '__nested__'}, reason: 'Review'});
  const body = await template.text();
  async function submit(nested) {
    const req = new Request(template.url, {method: 'POST', headers: template.headers,
      body: body.replace('"__nested__"', () => nested)});
    return (await serveLife(req, p)).json();
  }
  const nest = (open, close, count) => open.repeat(count) + '"preserved"' + close.repeat(count);
  // The tool arguments and proposal payload objects are the first two levels.
  for (const nested of [nest('[', ']', 9_000), nest('[', ']', 63), nest('{"child":', '}', 63)]) {
    const response = await submit(nested);
    assert.equal(response.id, 71);
    assertInvalidArguments(response,'proposal nesting');
    assert.equal(rpcCalls, 0);
  }

  for (const nested of ['{"field from client":[false,null,{"score":1.25}]}',
    nest('[', ']', 62), nest('{"child":', '}', 62)]) {
    const response = await submit(nested);
    assert.deepEqual(response.result?.structuredContent, {status: 'pending'});
    assert.equal(sent.name, 'life_mcp_call');
    assert.equal(sent.args.p_tool, 'propose');
    assert.deepEqual(sent.args.p_args, {kind: 'note', payload: {nested: JSON.parse(nested)}, reason: 'Review'});
  }
  assert.equal(rpcCalls, 3);
});

test('lossy proposal numbers reach only the admission audit and preserve the request ID', async () => {
  const seen = [];
  const db = {rpc(name, args) {
    seen.push({name, args});
    if (name === 'life_mcp_admit') return Promise.resolve({data: {
      outcome: args.p_valid_arguments ? 'allowed' : 'invalid_arguments',
    }, error:null});
    return Promise.resolve({data: {value: {status: 'pending'}}, error: null});
  }};
  const p = profile({admit: (...args) => admitLife(db, ...args), call: (...args) => callLife(db, ...args)});
  async function rawProposal(token) {
    const template = call('propose', {kind: 'note', payload: {nested: [{value: '__number__'}]}, reason: 'Review'});
    const body = (await template.text()).replace('"__number__"', token);
    return new Request(template.url, {method: 'POST', headers: template.headers, body});
  }
  for (const token of ['9007199254740993', '12.1234567890123456789', '0.10000000000000001', '1e-400', '1e309']) {
    const response = await (await serveLife(await rawProposal(token), p)).json();
    assert.equal(response.id, 71);
    assertInvalidArguments(response,token);
    assert.match(response.result.structuredContent.message, /strings/);
  }
  assert.equal(seen.length,5);
  for (const {name,args} of seen) {
    assert.equal(name,'life_mcp_admit');
    assert.equal(args.p_valid_arguments,false);
    assert.equal(Object.hasOwn(args,'p_args'),false);
  }
  for (const [token, expected] of [
    ['123', 123], ['1.2300e2', 123], ['0.1', 0.1], ['1e20', 1e20],
    ['"9007199254740993"', '9007199254740993'],
    ['"12.1234567890123456789"', '12.1234567890123456789'],
    ['"quoted \\\"9007199254740993\\\""', 'quoted "9007199254740993"'],
  ]) {
    const response = await (await serveLife(await rawProposal(token), p)).json();
    assert.equal(response.result.structuredContent.status, 'pending', token);
    assert.equal(seen.at(-2).name,'life_mcp_admit');
    assert.equal(seen.at(-1).name,'life_mcp_call');
    assert.equal(seen.at(-1).args.p_args.payload.nested[0].value, expected);
  }
});

test('tool rate denial is audited before dispatch and leaves valid Stop available', async () => {
  const seen = [];
  const db = {rpc(name,args) {
    seen.push({name,args});
    if (name === 'life_mcp_admit') return Promise.resolve({data:{outcome:args.p_stop ? 'allowed' : 'rate_limited'},error:null});
    assert.equal(name,'life_mcp_call');
    assert.deepEqual(args.p_args,{op:'stop'});
    return Promise.resolve({data:{value:{stopped:true}},error:null});
  }};
  const p = profile({admit: (...args) => admitLife(db,...args),call:(...args) => callLife(db,...args)});
  const limited = await (await serveLife(call('life_search',{query:'ledger'}),p)).json();
  assert.equal(limited.result.isError,true);
  assert.equal(limited.result.structuredContent.code,'budget_exceeded');
  assert.equal(limited.result.structuredContent.retryAfterSec,60);
  assert.deepEqual(seen.map(entry=>entry.name),['life_mcp_admit']);
  const stop = await (await serveLife(call('access',{op:'stop'}),p)).json();
  assert.deepEqual(stop.result.structuredContent,{stopped:true});
  assert.deepEqual(seen.map(entry=>entry.name),['life_mcp_admit','life_mcp_admit','life_mcp_call']);
  assert.equal(seen[0].args.p_stop,false);
  assert.equal(seen[1].args.p_stop,true);
  assert.equal(seen[1].args.p_operation,'stop');
  assert.equal(seen[1].args.p_request_key,seen[2].args.p_request_key);
});

test('a memory search denied after admission waits for its terminal receipt', async () => {
  const inferred = Promise.withResolvers(), inference = Promise.withResolvers();
  const auditing = Promise.withResolvers(), receipt = Promise.withResolvers();
  const req = call('life_search', {query:'ledger',kinds:['memory']});
  const seen = [];
  const db = {rpc(name,args) {
    seen.push({name,args});
    if (name === 'life_mcp_admit') return Promise.resolve({data:{outcome:'allowed'},error:null});
    if (name === 'life_mcp_call') return Promise.resolve({data:{code:'denied'},error:null});
    assert.equal(name,'life_mcp_record_denial');
    return Object.assign(receipt.promise,{abortSignal(signal) {
      assert.equal(signal,req.signal);
      auditing.resolve();
      return receipt.promise;
    }});
  }};
  const p = profile({admit:(...args) => admitLife(db,...args),recordDenial:(...args) => recordLifeDenial(db,...args),
    call:(...args) => callLife(db,...args,async () => {
      inferred.resolve();
      return inference.promise;
    })});
  let released = false;
  const response = serveLife(req,p).then(result => { released = true; return result; });
  await inferred.promise;
  assert.deepEqual(seen.map(({name}) => name),['life_mcp_admit']);
  inference.resolve([0.1]);
  await auditing.promise;
  assert.equal(released,false);
  assert.deepEqual(seen.map(({name}) => name),['life_mcp_admit','life_mcp_call','life_mcp_record_denial']);
  const key = seen[0].args.p_request_key;
  assert.equal(seen[1].args.p_request_key,key);
  assert.deepEqual(seen[2].args,{p_owner:owner,p_oauth_client:client,p_request_key:key,p_tool:'life_search',
    p_operation:null,p_lookup_status:false,p_outcome:'denied'});
  receipt.resolve({data:{recorded:true},error:null});
  const {result} = await (await response).json();
  assert.equal(result.isError,true);
  assert.deepEqual(result.structuredContent,{code:'denied',message:lifeErrors.denied});
});

test('admission and task denials keep operation provenance and their existing responses', async () => {
  const admitted = [], audited = [], tasks = [];
  const p = profile({
    admit: async (_caller,key,operation) => { admitted.push({key,operation}); return 'denied'; },
    recordDenial: async (caller,key,operation,outcome) => {
      assert.equal(caller.owner,owner);
      assert.equal(caller.client,client);
      audited.push({key,operation,outcome});
      return true;
    },
    call: async () => assert.fail('a denied admission cannot dispatch the tool'),
    task: async (_caller,key,operation,taskId) => {
      assert.equal(taskId,session);
      tasks.push({key,operation});
      return {code:'expired'};
    },
  });
  const probe = await (await serveLife(call('access',{op:'status',handle:session}),p)).json();
  assert.deepEqual(probe.result.structuredContent,{code:'denied',message:lifeErrors.denied});
  assert.deepEqual(admitted[0].operation,{tool:'access',operation:'status',lookupStatus:true});
  assert.deepEqual(audited.shift(),{...admitted[0],outcome:'denied'});

  const _meta = {'io.modelcontextprotocol/protocolVersion':modern,'io.modelcontextprotocol/clientCapabilities':{
    extensions:{'io.modelcontextprotocol/tasks':{}},
  }};
  for (const operation of ['get','update','cancel']) {
    const reply = await (await serveLife(request(`tasks/${operation}`,{taskId:session,_meta,
      ...(operation === 'update' ? {inputResponses:{}} : {})}),p)).json();
    assert.deepEqual(reply.error,{code:-32602,message:'Task is unavailable'});
    assert.equal(reply.result,undefined);
    const task = tasks.shift();
    assert.equal(task.operation,operation);
    assert.deepEqual(audited.shift(),{key:task.key,operation:{tool:'lookup',operation:`task_${operation}`},outcome:'expired'});
  }
  assert.equal(admitted.length,1);
  assert.deepEqual(audited,[]);
});

test('registration precedes dispatch and a missing denial receipt is an internal error', async () => {
  let registered = false;
  const seen = [];
  const db = {rpc(name,args) {
    seen.push(name);
    if (name === 'life_mcp_registered') {
      assert.deepEqual(args,{p_owner:owner,p_oauth_client:client});
      return Promise.resolve({data:{registered},error:null});
    }
    if (name === 'life_mcp_admit') return Promise.resolve({data:{outcome:'denied'},error:null});
    assert.equal(name,'life_mcp_record_denial');
    return Promise.resolve({data:{recorded:false},error:null});
  }};
  const p = profile({registered:(...args) => registeredLifeClient(db,...args),admit:(...args) => admitLife(db,...args),
    recordDenial:(...args) => recordLifeDenial(db,...args),call:async () => assert.fail('denied call cannot dispatch'),
    task:async () => ({code:'expired'})});
  const unregistered = await serveLife(call('life_search',{query:'ledger'}),p);
  assert.equal(unregistered.status,401);
  assert.match(unregistered.headers.get('WWW-Authenticate'),/^Bearer /);
  assert.deepEqual(seen.splice(0),['life_mcp_registered']);

  registered = true;
  const denial = await (await serveLife(call('life_search',{query:'ledger'}),p)).json();
  assert.equal(denial.error.code,-32603);
  assert.equal(denial.result,undefined);
  assert.deepEqual(seen.splice(0),['life_mcp_registered','life_mcp_admit','life_mcp_record_denial']);

  const task = await (await serveLife(request('tasks/get',{taskId:session,_meta:{
    'io.modelcontextprotocol/protocolVersion':modern,'io.modelcontextprotocol/clientCapabilities':{
      extensions:{'io.modelcontextprotocol/tasks':{}},
    },
  }}),p)).json();
  assert.equal(task.error.code,-32603);
  assert.equal(task.result,undefined);
  assert.deepEqual(seen,['life_mcp_registered','life_mcp_record_denial']);
});

test('each documented Life error is structured and carries the same code in the legacy text block', async () => {
  assert.deepEqual(Object.keys(lifeErrors).sort(), [
    'budget_exceeded', 'denied', 'expired', 'handed_over', 'needs_phone', 'needs_you', 'paused',
    'refused', 'stale_ref', 'waiting_for_owner',
  ]);
  for (const [code, message] of Object.entries(lifeErrors)) {
    const res = await serveLife(call('access', {op: 'status'}), profile({call: async () => ({code})}));
    const {result} = await res.json();
    assert.equal(result.isError, true);
    assert.deepEqual(result.structuredContent, {code, message});
    assert.deepEqual(JSON.parse(result.content[0].text), {code, message});
  }
});

test('the only operation precedes release and is bound to the validated identity and signal', async () => {
  const started = Promise.withResolvers(), transaction = Promise.withResolvers();
  const req = call('life_search', {query: 'ledger'});
  const db = {rpc(name, args) {
    assert.equal(name, 'life_mcp_call');
    assert.equal(args.p_owner, owner);
    assert.equal(args.p_oauth_client, client);
    assert.equal(args.p_auth_session, session);
    assert.match(args.p_request_key, /^[0-9a-f-]{36}$/);
    assert.equal(args.p_tool, 'life_search');
    assert.deepEqual(args.p_args, {query: 'ledger'});
    return Object.assign(transaction.promise, {abortSignal(signal) {
      assert.equal(signal, req.signal);
      started.resolve();
      return transaction.promise;
    }});
  }};
  let released = false;
  const response = serveLife(req, profile({call: (...args) => callLife(db, ...args)})).then(value => {
    released = true;
    return value;
  });
  await started.promise;
  assert.equal(released, false);
  transaction.resolve({data: {value: {items: [{title: 'Ledger'}], untrusted: true}}, error: null});
  assert.equal((await (await response).json()).result.structuredContent.items[0].title, 'Ledger');

  const unavailable = {rpc: async () => ({error: 'audit failed', data: {value: {private: true}}})};
  const denied = await serveLife(call('life_search', {query: 'x'}), profile({call: (...args) => callLife(unavailable, ...args)}));
  const json = await denied.json();
  assert.equal(json.error.code, -32603);
  assert.equal(json.result, undefined);
});
