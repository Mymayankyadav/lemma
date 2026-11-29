import assert from 'node:assert/strict';
import { serveMoney, serveMoneyAppEvaluation } from '../../supabase/functions/mcp/money-profile.ts';

const token = '9'.repeat(64);
const expectedHash = Array.from(new Uint8Array(await crypto.subtle.digest(
  'SHA-256', new TextEncoder().encode(token),
)), value => value.toString(16).padStart(2, '0')).join('');
const owner = crypto.randomUUID();
const validate = async () => ({ userId: owner, clientId: null });

function rpcRequest(method, params = {}, auth = token) {
  return new Request('https://local.test/mcp/money', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      Authorization: 'Bearer ' + auth },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
}

async function message(response) {
  assert.equal(response.status, 200);
  const body = await response.text();
  return JSON.parse(body.startsWith('{') ? body : body.split('\n').find(line => line.startsWith('data:')).slice(5));
}

Deno.test('Money SDK profile advertises seven bounded tools and rechecks its narrow grant', async () => {
  const calls = [];
  let active = true;
  const database = {
    from() { throw new Error('Money MCP must not read tables directly'); },
    async rpc(name, args) {
      assert.equal(args.p_token_hash, expectedHash);
      assert.equal(args.p_oauth_owner, null);
      calls.push({ name, args });
      if (name === 'money_mcp_grant_active') return { data: active, error: null };
      assert.equal(name, 'money_mcp_call');
      return { data: { schemaVersion: 1, purpose: 'purchase',
        facts: { available: { value: 45000, grade: 'estimated' } }, untrusted: [] }, error: null };
    },
  };
  const get = (method, params) => serveMoney(rpcRequest(method, params), database, validate);
  const list = await message(await get('tools/list'));
  assert.deepEqual(list.result.tools.map(item => item.name).sort(),
    ['money_context', 'money_decide', 'money_evaluate', 'money_propose', 'money_query', 'money_record', 'money_status']);
  assert.ok(JSON.stringify(list.result).length <= 6000, `Tool schema was ${JSON.stringify(list.result).length} characters`);
  const context = await message(await get('tools/call', { name: 'money_context', arguments: { purpose: 'purchase' } }));
  assert.equal(context.result.structuredContent.facts.available.grade, 'estimated');
  const disallowed = await message(await get('tools/call', { name: 'money_execute', arguments: { amountMinor: 1 } }));
  assert.ok(disallowed.error || disallowed.result?.isError);
  assert.equal(calls.filter(call => call.name === 'money_mcp_call').length, 1);
  assert.equal((await serveMoney(rpcRequest('tools/list', {}, 'a'.repeat(48)), database, validate)).status, 401);
  active = false;
  assert.equal((await get('tools/list')).status, 401);
});

Deno.test('Money browser proofs refuse OAuth sessions, duplicate option keys and oversized inputs', async () => {
  const database = { from() { throw new Error('Unexpected read'); }, rpc() { throw new Error('Unexpected RPC'); } };
  const request = body => new Request('https://local.test/mcp/money-app-evaluate', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body,
  });
  assert.equal((await serveMoneyAppEvaluation(request('{}'), database, async () => ({ userId: owner, clientId: 'external' }))).status, 403);
  assert.equal((await serveMoneyAppEvaluation(request(' '.repeat(18001)), database, validate)).status, 413);
  const option = { key: 'buy', label: 'Buy', amountMinor: 12000 };
  const duplicate = JSON.stringify({ kind: 'purchase', title: 'Book', amountMinor: 12000, options: [option, option] });
  assert.equal((await serveMoneyAppEvaluation(request(duplicate), database, validate)).status, 400);
});
