import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, ECDH, generateKeyPairSync, sign} from 'node:crypto';
import cmd from '../../../contracts/v1/device-command.fixtures.json' with {type:'json'};
import results from '../../../contracts/v1/device-result.fixtures.json' with {type:'json'};
import {validDeviceCommand, validDeviceResult, phoneBrowserArgs} from '../../../supabase/functions/mcp/browser-wire.ts';
import {relayBrowser, requestLifeAccess, waitForPhone} from '../../../supabase/functions/mcp/browser-relay.ts';
import {verifyPhoneResult} from '../../../supabase/functions/mcp/life-device-result.ts';
import {sendLifeAccessNotice,sendLifeStopNotice} from '../../../supabase/functions/push/life-access.ts';

const caller = {owner:'90000000-0000-4000-8000-000000000001', client:'90000000-0000-4000-8000-000000000002',
  session:'90000000-0000-4000-8000-000000000003', expiresAt:2_000_000_000};
const session = '90000000-0000-4000-8000-000000000004';
const key = '90000000-0000-4000-8000-000000000005';
const signal = AbortSignal.timeout(1_000);
const attach = cmd.valid.find(command => command.kind === 'attach');

function dbFixture({outcome = 'done', pending = false, closed = false, wrongId = false, wrongKind = false, budget = false} = {}) {
  const seen = [];
  let clock = 0;
  const tick = {now:()=>clock,wait:async ms=>{clock+=ms;}};
  const db = {async rpc(name, args) {
    seen.push([name,args]);
    const record = results.valid.find(row => row.outcome === outcome) ?? {
      ...results.valid[0], outcome:'stale_ref', payload:{target_ref:'e1'},
    };
    if (name === 'life_browser_begin') {
      if (budget) return {data:{code:'budget_exceeded'},error:null};
      const act = args.p_op === 'act';
      const command = cmd.valid.find(command => command.kind === args.p_op) ??
        {...attach,kind:args.p_op,session_id:session,args:{}};
      return {data:{command:{...command,args:act ? {...args.p_args,snapshot_ref:'snapshot-fixture'} : command.args}},error:null};
    }
    if (name === 'life_browser_poll') {
      if (pending || closed) return {data:{state:closed ? 'closed' : 'pending'},error:null};
      const reply = wrongKind ? results.valid.find(result => result.payload.kind === 'snapshot') : record;
      return {data:{state:'result',result:{...reply,command_id:wrongId ? caller.client : attach.command_id}},error:null};
    }
    assert.equal(name,'life_browser_release');
    assert.equal(args.p_owner,caller.owner);
    if (closed) return {data:{code:'expired'},error:null};
    if (pending) return {data:{code:'needs_phone'},error:null};
    if (!args.p_valid) return {data:{code:'refused'},error:null};
    assert.equal(args.p_completed_at,record.completed_at);
    return {data:outcome === 'done' ? {value:{status:outcome,payload:record.payload}} : {code:outcome},error:null};
  }};
  return {db, seen,tick};
}

test('the signed-phone projections use the committed v1 device fixtures', () => {
  for (const wire of cmd.valid) assert.ok(validDeviceCommand(wire),JSON.stringify(wire));
  for (const wire of cmd.invalid) assert.equal(validDeviceCommand(wire),false);
  for (const wire of results.valid) assert.ok(validDeviceResult(wire),JSON.stringify(wire));
  for (const wire of results.invalid) assert.equal(validDeviceResult(wire),false);
  assert.deepEqual(phoneBrowserArgs('act',{steps:[{click:'e1'},{type:'e2',text:'hello'},{select:'e3',value:'option-2'},{scroll:'down'}]}),
    {steps:[{kind:'click',target_ref:'e1'},{kind:'fill_text',target_ref:'e2',text:'hello'},
      {kind:'select',target_ref:'e3',option_ref:'option-2'},{kind:'scroll',direction:'down',viewport_steps:1}]});
  assert.equal(phoneBrowserArgs('act',{steps:[{navigate:'https://example.invalid'}]}),null);
  assert.deepEqual(phoneBrowserArgs('act',{steps:[{navigate:'e4'}]}),{steps:[{kind:'navigate',target_ref:'e4'}]});
  assert.equal(phoneBrowserArgs('act',{steps:[{type:'e1',text:'hello',submit:true}]}),null);
  assert.equal(phoneBrowserArgs('act',{steps:[{type:'e1',text:''}]}),null);
  assert.equal(phoneBrowserArgs('act',{steps:[{select:'e3',value:'Choice label'}]}),null);
});

test('signed v1 action interruptions carry an ordered step prefix without page content', async () => {
  const action = cmd.valid.find(command => command.kind === 'act');
  const command = {...action,args:{...action.args,steps:[...action.args.steps,
    {kind:'scroll',direction:'down',viewport_steps:1}]}};
  const pair = generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const spki = pair.publicKey.export({format:'der',type:'spki'});
  const authority = {command,keyId:createHash('sha256').update(spki).digest('hex'),
    publicKey:ECDH.convertKey(spki.subarray(-65),'prime256v1',undefined,'hex','compressed')};
  const uuidBytes = id => Buffer.from(id.replaceAll('-',''),'hex');
  const framePrefix = Buffer.concat([
    Buffer.from('lemma.a5.local\0','ascii'),Buffer.of(1,1,0,0,0,120),
    Buffer.from('lemma.device-result.v1\0','ascii'),uuidBytes(caller.owner),uuidBytes(command.device_id),
    uuidBytes(command.command_id),Buffer.of(1),uuidBytes(command.session_id),
  ]);
  function verify(wire) {
    const json = JSON.stringify(wire);
    const frame = Buffer.concat([framePrefix,createHash('sha256').update(json).digest()]);
    return verifyPhoneResult(caller.owner,authority,json,sign('sha256',frame,pair.privateKey).toString('base64'));
  }
  for (const outcome of ['handed_over','waiting_for_owner']) {
    const fixture = results.valid.find(result => result.outcome === outcome && result.payload.results?.length);
    const [applied] = fixture.payload.results;
    const payload = {...fixture.payload,results:[applied]};
    const verified = await verify({...fixture,payload});
    assert.equal(verified?.outcome,outcome);
    assert.deepEqual(verified?.payload,payload);
    assert.equal(await verify({...fixture,payload:{...payload,results:[{...applied,step_index:1}]}}),null);
    assert.equal(await verify({...fixture,payload:{...payload,document:{summary:'Owner private page'}}}),null);
  }
});

test('select forwards an opaque option reference through the supervised phone relay', async () => {
  const {db,seen,tick}=dbFixture({outcome:'stale_ref'});
  const result=await relayBrowser(db,caller,key,'browser_act',{session,steps:[{select:'e3',value:'option-2'}]},signal,tick);
  assert.deepEqual(seen[0][1].p_args,{steps:[{kind:'select',target_ref:'e3',option_ref:'option-2'}]});
  assert.equal(seen.at(-1)[1].p_valid,true);
  assert.deepEqual(result,{code:'stale_ref'});
});

test('History signatures and the releasing transaction enforce the requested entry limit', async () => {
  const command = {...attach,kind:'history',session_id:session,args:{limit:1}};
  assert.equal(validDeviceCommand(command),true);
  const pair = generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const spki = pair.publicKey.export({format:'der',type:'spki'});
  const authority = {command,keyId:createHash('sha256').update(spki).digest('hex'),
    publicKey:ECDH.convertKey(spki.subarray(-65),'prime256v1',undefined,'hex','compressed')};
  const uuidBytes = id => Buffer.from(id.replaceAll('-',''),'hex');
  const prefix = Buffer.concat([
    Buffer.from('lemma.a5.local\0','ascii'),Buffer.of(1,1,0,0,0,120),
    Buffer.from('lemma.device-result.v1\0','ascii'),uuidBytes(caller.owner),uuidBytes(command.device_id),
    uuidBytes(command.command_id),Buffer.of(1),uuidBytes(command.session_id),
  ]);
  for (const count of [0,1,2]) {
    const wire = {...results.valid[0],command_id:command.command_id,outcome:'done',payload:{kind:'history',
      items:Array.from({length:count},(_,index) => ({tab_ref:`history-${index}`,title:`Public page ${index}`}))}};
    assert.equal(validDeviceResult(wire),true,'each reply fits the shared wire schema');
    const exact = JSON.stringify(wire);
    const signature = sign('sha256',Buffer.concat([prefix,createHash('sha256').update(exact).digest()]),pair.privateKey).toString('base64');
    const verified = await verifyPhoneResult(caller.owner,authority,exact,signature);
    const accepted = count <= command.args.limit;
    assert.equal(verified !== null,accepted);
    if (accepted) assert.deepEqual(verified.payload,wire.payload);

    const requestKey = crypto.randomUUID();
    const calls = [];
    const releases = [];
    const db = {async rpc(name,args) {
      calls.push(name);
      if (name === 'life_browser_begin') {
        assert.deepEqual(args.p_args,{limit:1});
        return {data:{command},error:null};
      }
      if (name === 'life_browser_poll') return {data:{state:'result',result:wire},error:null};
      assert.equal(name,'life_browser_release');
      assert.equal(args.p_request_key,requestKey);
      assert.equal(args.p_valid,accepted);
      assert.equal(args.p_completed_at,accepted ? wire.completed_at : null);
      releases.push(args);
      return {data:accepted ? {value:{status:'done',payload:wire.payload}} : {code:'refused'},error:null};
    }};
    const response = await relayBrowser(db,caller,requestKey,'browser_read',{op:'history',session,limit:1},
      new AbortController().signal,{now:()=>0,wait:async()=>{assert.fail('a completed reply needs no wait');}});
    assert.deepEqual(calls,['life_browser_begin','life_browser_poll','life_browser_release']);
    assert.equal(releases.length,1);
    assert.deepEqual(response,accepted ? {value:{status:'done',payload:wire.payload,untrusted:true}} : {code:'refused'});
  }
});

test('phone outcomes are collected and released through the transaction', async () => {
  for (const outcome of ['done','refused','waiting_for_owner','handed_over','paused','stale_ref']) {
    const {db,seen,tick}=dbFixture({outcome});
    const result=await relayBrowser(db,caller,key,'browser_act',{session,steps:[{click:'e1'}]},signal,tick);
    assert.deepEqual(seen.map(x=>x[0]),['life_browser_begin','life_browser_poll','life_browser_release']);
    if (outcome === 'done') {
      assert.equal(result.value.status,'done');
      assert.equal(result.value.untrusted,true);
    } else assert.equal(result.code,outcome);
  }
});

test('waits are bounded for actions and next, and Stop closes the release', async () => {
  for (const [tool,args,limit] of [['browser_act',{session,steps:[{click:'e1'}]},20_000],
    ['browser_read',{op:'next',session},25_000],['browser_read',{op:'next',session,waitSec:3},3_000]]) {
    const {db,seen,tick}=dbFixture({pending:true});
    assert.deepEqual(await relayBrowser(db,caller,key,tool,args,signal,tick),{code:'needs_phone'});
    assert.equal(tick.now(),limit);
    assert.equal(seen[0][1].p_wait_ms,limit);
    assert.equal(seen.at(-1)[0],'life_browser_release');
  }
  for (const [fixture,code] of [[{closed:true},'expired'],[{wrongId:true},'refused'],[{wrongKind:true},'refused'],[{budget:true},'budget_exceeded']]) {
    const {db,tick}=dbFixture(fixture);
    assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',{session,steps:[{click:'e1'}]},signal,tick),{code});
  }
});

test('the final cutoff read releases validated terminal results for actions and next', async () => {
  for (const [tool,args,deadline] of [
    ['browser_act',{session,steps:[{click:'e1'}]},20_000],
    ['browser_read',{op:'next',session},25_000],
  ]) {
    const command = cmd.valid.find(row => row.kind === (tool === 'browser_act' ? 'act' : 'next')) ??
      {...attach,kind:'next',session_id:session,args:{}};
    const template = results.valid.find(row => row.payload.kind === (tool === 'browser_act' ? 'steps' : 'snapshot'));
    const reply = {...template, command_id: command.command_id, payload: tool === 'browser_act' ? template.payload :
      {...template.payload,document:{...template.payload.document,session_id:command.session_id}}};
    for (const arrival of [deadline-250,deadline+250]) {
      let clock = 0;
      const polls = [];
      const tick = {now:()=>clock,wait:async ms=>{clock+=ms;}};
      const db = {async rpc(name, options) {
        if (name === 'life_browser_begin') return {data:{command},error:null};
        if (name === 'life_browser_poll') {
          polls.push(clock);
          return {data:clock >= arrival ? {state:'result',result:reply} : {state:'pending'},error:null};
        }
        assert.equal(name,'life_browser_release');
        assert.equal(options.p_valid,true);
        assert.equal(options.p_completed_at,arrival <= deadline ? reply.completed_at : null);
        return {data:options.p_completed_at ? {value:{status:'done',payload:reply.payload}} : {code:'needs_phone'},error:null};
      }};
      const response = await relayBrowser(db,caller,key,tool,args,signal,tick);
      assert.deepEqual(polls.slice(-2),[deadline-500,deadline]);
      assert.equal(tick.now(),deadline);
      assert.deepEqual(response,arrival <= deadline ?
        {value:{status:'done',payload:reply.payload,untrusted:true}} : {code:'needs_phone'});
    }
  }
});

test('next returns the audited Core started event without polling the phone', async () => {
  const value = {status:'done',session:{id:session,state:'active'},events:[{seq:1,kind:'started'}]};
  const db = {async rpc(name,args) {
    assert.equal(name,'life_browser_begin');
    assert.equal(args.p_op,'next');
    assert.equal(args.p_session,session);
    return {data:{value},error:null};
  }};
  const clock = {now:()=>assert.fail('the relay must not start a phone wait'),wait:async()=>assert.fail('unexpected wait')};
  assert.deepEqual(await relayBrowser(db,caller,key,'browser_read',{op:'next',session},signal,clock),{value});
});

test('phone polling aborts an in-flight request at the deadline and discards late replies', async () => {
  const callerSignal = new AbortController().signal;
  let observing;
  const timedOut = await waitForPhone(signal => {
    observing = signal;
    return new Promise((_,reject) => signal.addEventListener('abort',() => reject(signal.reason),{once:true}));
  },25,callerSignal);
  assert.equal(timedOut,undefined);
  assert.equal(observing.aborted,true);
  assert.equal(callerSignal.aborted,false);

  let clock = 0;
  const late = await waitForPhone(async () => {
    clock = 30_000;
    return 'late result';
  },20_000,callerSignal,{now:()=>clock,wait:()=>assert.fail('poll used up the wait')});
  assert.equal(late,undefined);
});

test('a browser disconnect releases an audit without the aborted caller signal', async () => {
  const abort = new AbortController();
  let audited = false;
  const db = {rpc(name,args) {
    if (name === 'life_browser_begin') return Promise.resolve({data:{command:{...attach,kind:'next',session_id:session,args:{}}},error:null});
    if (name === 'life_browser_poll') {abort.abort();return Promise.resolve({data:{state:'pending'},error:null});}
    assert.equal(name,'life_browser_release');
    assert.equal(args.p_completed_at,null);
    return {abortSignal(signal) {
      assert.equal(signal.aborted,false);
      audited = true;
      return Promise.resolve({data:{code:'needs_phone'},error:null});
    }};
  }};
  await assert.rejects(relayBrowser(db,caller,key,'browser_read',{op:'next',session},abort.signal),{name:'AbortError'});
  assert.equal(audited,true);
});

test('Drive requests send only a committed approval reference to the push sender', async () => {
  const events = [];
  const db = {async rpc(name,args) {
    events.push(name);
    assert.equal(name,'life_mcp_request_access');
    assert.equal(args.p_args.task,'A private task');
    return {data:{value:{status:'pending',requestId:key}},error:null};
  }};
  const notify = async (owner,reference) => {
    events.push(reference);
    assert.equal(owner,caller.owner);
    const sender = {async send(token, data, options) {
      assert.equal(token,'fixture-only');
      assert.deepEqual(data,{kind:'drive_request',request_id:key,client_label:'Chat'});
      assert.equal(options.collapseKey,key);
      return 'sent';
    }};
    assert.equal(await sendLifeAccessNotice(sender,[{id:key,token:'fixture-only'}],
      {kind:'drive_request',requestId:reference,clientLabel:'Chat'}),1);
  };
  await requestLifeAccess(db,notify,caller,key,{op:'request',kind:'drive',task:'A private task'},signal);
  assert.deepEqual(events,['life_mcp_request_access',key]);
});

test('an unfamiliar attach notifies the committed approval without a second audited request', async () => {
  const events = [];
  const db = {async rpc(name,args) {
    events.push(name);
    assert.equal(name,'life_browser_begin');
    assert.equal(args.p_request_key,key);
    return {data:{code:'waiting_for_owner',requestId:session},error:null};
  }};
  const notify = async (owner,requestId) => {
    assert.equal(owner,caller.owner);
    events.push(requestId);
  };
  const result = await relayBrowser(db,caller,key,'browser_read',{op:'attach',code:'LMA-123'},signal,undefined,notify);
  assert.deepEqual(result,{code:'waiting_for_owner'});
  assert.deepEqual(events,['life_browser_begin',session]);
});

test('Stop sends the policy epoch without request details',async () => {
  const sender = {async send(token,data,options) {
    assert.equal(token,'fixture-only');
    assert.deepEqual(data,{kind:'stop',epoch:'7'});
    assert.equal(options.collapseKey,'life-stop');
    return 'sent';
  }};
  assert.equal(await sendLifeStopNotice(sender,[{id:key,token:'fixture-only'}],'7'),1);
});
