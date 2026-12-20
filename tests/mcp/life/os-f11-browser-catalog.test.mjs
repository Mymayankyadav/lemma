import assert from 'node:assert/strict';
import test from 'node:test';
import {serveLife} from '../../../supabase/functions/mcp/life-profile.ts';
import views from '../../../contracts/v2/browser-view-step.fixtures.json' with {type:'json'};
import {session} from './cobrowse-fixture.mjs';

test('AI Inbox and Companion stay available across Life v3 catalogue pages and flag changes', async () => {
  const issuer = 'https://example.invalid/auth/v1';
  const resource = 'https://example.invalid/mcp/life';
  let intake = true;
  let v3 = true;
  const calls = [];
  const profile = {
    enabled:true,issuer,resource,
    verify:async () => ({sub:session,client_id:session,session_id:session,iss:issuer,
      role:'authenticated',aud:'authenticated',is_anonymous:false,exp:Math.floor(Date.now()/1000)+60}),
    registered:async () => true, researchEnabled:async () => true,
    aiIntakeEnabled:async () => intake, browserV3Enabled:async () => v3,
    admit:async (_caller,_key,_operation,valid) => valid ? 'allowed' : 'invalid_arguments',
    call:async (_caller,_key,name,args) => { calls.push({name,args}); return {value:{}}; },
  };
  async function request(method,params) {
    const version = '2026-07-28';
    const response = await serveLife(new Request(resource,{method:'POST',headers:{
      Authorization:'Bearer fixture.example.token','Content-Type':'application/json','MCP-Protocol-Version':version,
      'Mcp-Method':method,'Mcp-Name':params.name ?? '',
    },body:JSON.stringify({jsonrpc:'2.0',id:session,method,params:{...params,_meta:{
      'io.modelcontextprotocol/protocolVersion':version,'io.modelcontextprotocol/clientCapabilities':{},
    }}})}),profile);
    const text = await response.text();
    assert.equal(response.status,200,text);
    const {result} = JSON.parse(text);
    if (method === 'tools/list') {
      assert.ok(Buffer.byteLength(text) <= 8000);
      assert.equal(result.ttlMs,0);
    }
    return result;
  }
  const first = await request('tools/list',{});
  assert.ok(first.nextCursor);
  const second = await request('tools/list',{cursor:first.nextCursor});
  assert.equal(second.nextCursor,undefined);
  const tools = [...first.tools,...second.tools];
  const names = tools.map(tool => tool.name);
  assert.equal(new Set(names).size,names.length);
  assert.ok(names.includes('ai_intake') && names.includes('research'));
  const schema = name => JSON.stringify(tools.find(tool => tool.name === name).inputSchema);
  assert.match(schema('browser_read'),/screenshot/);
  assert.match(schema('browser_act'),/ask_owner/);
  assert.match(schema('browser_act'),/links/);

  const question = views.valid.find(step => step.kind === 'ask_owner');
  const act = steps => request('tools/call',{name:'browser_act',arguments:{session,steps}});
  await act([question]);
  const invalid = await act([question,{wait:20}]);
  assert.equal(invalid.structuredContent.code,'invalid_arguments');
  assert.deepEqual(calls,[{name:'browser_act',args:{session,steps:[question]}}]);

  intake = false;
  assert.ok(!(await request('tools/list',{})).tools.some(tool => tool.name === 'ai_intake'));
  v3 = false;
  const older = await request('tools/list',{});
  assert.equal(older.nextCursor,undefined);
  assert.doesNotMatch(JSON.stringify(older.tools),/screenshot/);
  assert.match(JSON.stringify(older.tools),/ask_owner/);
});
