import test from 'node:test';
import assert from 'node:assert/strict';
import fixtures from '../../../contracts/v1/lookup.fixtures.json' with {type:'json'};
import deviceFixtures from '../../../contracts/v2/device-lookup-command.fixtures.json' with {type:'json'};
import {lookup,lookupStatus,lookupCancel,validLookupInput,validLookupResult,accessWithSources} from '../../../supabase/functions/mcp/lookup.ts';

const caller = {owner:'90000000-0000-4000-8000-000000000001',client:'90000000-0000-4000-8000-000000000002',
  session:'90000000-0000-4000-8000-000000000003',expiresAt:2_000_000_000};
const handle = '90000000-0000-4000-8000-000000000004';
const key = '90000000-0000-4000-8000-000000000005';
const signal = new AbortController().signal;
const args = {source:'sample-shop', action:'search', args:{q:'paper',exact:true},page:2};
const wire = {outcome:'done',summary:'Fixture page asks the reader to open a different site.'};
const meta = {taskId:handle,status:'working',createdAt:'2026-12-05T07:00:00Z',
  lastUpdatedAt:'2026-12-05T07:00:00Z',ttlMs:120000,pollIntervalMs:2000};

test('Lookup uses the frozen v1 scalar projections', () => {
  assert.equal(validLookupInput({recipe_id:'fixture',inputs:[{name:'query',value:{type:'text',value:'paper'}}]}),true);
  assert.equal(validLookupInput({recipe_id:'fixture',inputs:[{name:'query',value:{type:'text',value:{code:'data'}}}]}),false);
  assert.equal(validLookupResult(wire),true);
  assert.equal(validLookupResult({...wire,unvetted:true}),false);
  assert.ok(fixtures.valid.length > 0);
});

test('approval timeout, unknown recipe and per-window budget are reported without a phone command', async () => {
  const errors = [{code:'expired'}, {code:'refused',details:{reason:'unknown_recipe'}},{code:'budget_exceeded'}];
  for (const outcome of errors) {
    const db = {async rpc(name,input) {
      assert.equal(name,'life_lookup_begin');
      assert.deepEqual(input.p_inputs,[{name:'q',value:{type:'text',value:'paper'}},
        {name:'exact',value:{type:'boolean',value:true}},{name:'page',value:{type:'integer',value:2}}]);
      assert.equal(input.p_request_key,key);
      return {data:outcome,error:null};
    }};
    assert.deepEqual(await lookup(db,caller,key,args,signal),outcome);
  }
});

test('automatic Lookup retries a failed wake of the same committed request and confirms success', async () => {
  const controller = new AbortController();
  const leases = [true, false, true, false];
  const rpcCalls = [];
  const notifications = [];
  const db = {async rpc(name,params) {
    rpcCalls.push(name);
    if (name === 'life_lookup_begin') return {data:{code:'waiting_for_owner',details:{requestId:handle,
      retryAfterSec:20,notify:leases.shift()}},error:null};
    assert.equal(name,'life_lookup_notice_delivered');
    assert.deepEqual(params,{p_owner:caller.owner,p_request:handle});
    return {data:{recorded:true},error:null};
  }};
  async function notify(owner,requestId,observation) {
    notifications.push([owner,requestId]);
    if (notifications.length === 1) {
      assert.equal(observation,controller.signal);
      controller.abort();
      throw observation.reason;
    }
    return true;
  }
  for (const observation of [controller.signal,signal,signal,signal]) {
    const result = await lookup(db,caller,crypto.randomUUID(),args,observation,undefined,notify);
    assert.deepEqual(result,{code:'waiting_for_owner',details:{requestId:handle,retryAfterSec:20}});
  }
  assert.deepEqual(notifications,[[caller.owner,handle],[caller.owner,handle]]);
  assert.deepEqual(rpcCalls,['life_lookup_begin','life_lookup_begin','life_lookup_begin',
    'life_lookup_notice_delivered','life_lookup_begin']);
});

test('slow lookups keep a task handle and completed website content is enveloped as untrusted', async () => {
  let clock = 0;
  let done = false;
  const rpcCalls = [];
  const db = {async rpc(name,input) {
    rpcCalls.push(name);
    if (name === 'life_mcp_status') return {data:{value:{sources:[{source:'sample-shop',actions:['search']}]}},error:null};
    if (name === 'life_lookup_begin') return {data:{taskId:handle},error:null};
    assert.equal(input.p_task,handle);
    if (name === 'life_lookup_poll') return {data:done ? {state:'result',result:wire} : {state:'pending'},error:null};
    assert.equal(name,'life_lookup_release');
    assert.deepEqual(input.p_observed,done ? wire : null);
    assert.equal(input.p_result_valid,true);
    return {data:done ? {value:{status:'complete',source:'sample-shop',wire,task:{...meta,status:'completed'}}} :
      {value:{status:'pending',handle,task:meta}},error:null};
  }};
  assert.equal((await accessWithSources(db,caller,key,signal)).value.sources[0].source,'sample-shop');
  const first = await lookup(db,caller,key,args,signal,{now:()=>clock,wait:async ms=>{clock+=ms;}});
  assert.equal(clock,2_000);
  assert.equal(first.value.handle,handle);
  assert.equal(rpcCalls.at(-1),'life_lookup_release');
  done = true;
  const result = await lookupStatus(db,caller,key,handle,signal);
  assert.equal(result.value.status,'complete');
  assert.equal(result.value.summary,wire.summary);
  assert.equal(result.value.untrusted,true);
  assert.equal(result.value.wire,undefined);
});

test('a disconnect during lookup release cancels the durable task with the original audit key', async () => {
  const controller = new AbortController();
  let cancelled = false;
  const db = {rpc(name,input) {
    if (name === 'life_lookup_begin') return Promise.resolve({data:{taskId:key},error:null});
    if (name === 'life_lookup_poll') return Promise.resolve({data:{state:'result',result:wire},error:null});
    if (name === 'life_lookup_release') {
      controller.abort();
      return Promise.reject(controller.signal.reason);
    }
    assert.equal(name,'life_lookup_cancel');
    assert.equal(input.p_request_key,key);
    assert.equal(input.p_task,key);
    assert.equal(input.p_task_cancel,false);
    return {abortSignal(signal) {
      assert.equal(signal.aborted,false);
      cancelled = true;
      return Promise.resolve({data:{value:{}},error:null});
    }};
  }};
  await assert.rejects(lookup(db,caller,key,args,controller.signal),{name:'AbortError'});
  assert.equal(cancelled,true);
});

test('handle status and MCP Tasks use distinct Lookup receipt operations', async () => {
  const operations = [];
  const db = {async rpc(name,input) {
    if (name === 'life_lookup_poll') return {data:{state:'pending'},error:null};
    if (name === 'life_lookup_release') operations.push(input.p_operation);
    else {
      assert.equal(name,'life_lookup_cancel');
      operations.push(input.p_task_cancel);
    }
    return {data:{value:{}},error:null};
  }};
  await lookupStatus(db,caller,key,handle,signal);
  await lookupStatus(db,caller,key,handle,signal,'task_get');
  await lookupStatus(db,caller,key,handle,signal,'task_update');
  await lookupCancel(db,caller,key,handle,signal,true);
  assert.deepEqual(operations,['status','task_get','task_update',true]);
});

test('the fixed owner-required phone refusal retains a completed needs-you task through polling', async () => {
  const wire = deviceFixtures.validResults.find(reply => reply.result.code === 'owner_required').result;
  const completed = {code:'needs_you',details:{task:{...meta,status:'completed'}}};
  const db = {async rpc(name,input) {
    if (name === 'life_lookup_poll') return {data:{state:'result',result:wire},error:null};
    assert.equal(name,'life_lookup_release');
    assert.equal(input.p_result_valid,true);
    assert.deepEqual(input.p_observed,wire);
    return {data:completed,error:null};
  }};
  assert.deepEqual(await lookupStatus(db,caller,key,handle,signal),completed);
});
