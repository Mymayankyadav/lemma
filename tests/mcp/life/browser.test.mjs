import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, ECDH, generateKeyPairSync, sign} from 'node:crypto';
import cmd from '../../../contracts/v1/device-command.fixtures.json' with {type:'json'};
import results from '../../../contracts/v1/device-result.fixtures.json' with {type:'json'};
import {validDeviceCommand, validDeviceResult, phoneBrowserArgs, resultForBrowserCommand} from '../../../supabase/functions/mcp/browser-wire.ts';
import {relayBrowser, requestLifeAccess, waitForPhone} from '../../../supabase/functions/mcp/browser-relay.ts';
import {verifyPhoneResult} from '../../../supabase/functions/mcp/life-device-result.ts';
import {sendLifeAccessNotice,sendLifeStopNotice} from '../../../supabase/functions/push/life-access.ts';
import {approvalAudit,storedApprovalAudit} from './browser-approval-fixture.mjs';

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
    if (name === 'life_browser_begin' || name === 'life_browser_next') {
      const op = name === 'life_browser_next' ? 'next' : args.p_op;
      if (budget) return {data:{code:'budget_exceeded'},error:null};
      const act = op === 'act';
      const command = cmd.valid.find(command => command.kind === op) ??
        {...attach,kind:op,session_id:session,args:{}};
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

const click = {click:'e1'};
const codeFill = {secure_fill:{ref:'e2',kind:'code'}};
const passwordFill = {secure_fill:{ref:'e2',kind:'password'}};
const phoneAct = cmd.valid.find(command => command.kind === 'act');
const signedReply = (outcome,results,audit) => ({protocol_version:1, command_id:phoneAct.command_id,
  completed_at:'2026-12-03T10:01:00Z',outcome,payload:{kind:'steps',results,...(audit && {audit})}});

function safetyFixture(steps,reply,{mode = 'drive',release,commandPatch,commandOverride,raw = false} = {}) {
  const seen = [];
  const command = commandOverride ?? {...phoneAct,session_id:session,correlation_id:key,args:{snapshot_ref:'snapshot-fixture',
    steps:phoneBrowserArgs('act',{steps}).steps.map((step,index) => step.target_ref ? {...step,target_ref:`e${index+1}`} : step)},
    ...commandPatch};
  const observed = !raw && reply?.payload.audit
    ? {...reply,payload:{...reply.payload,audit:reply.payload.audit.map(storedApprovalAudit)}} : reply;
  const db = {async rpc(name,args) {
    seen.push([name,args]);
    if (name === 'life_browser_begin') return {data:mode === 'drive' ? {command} : {code:'denied'},error:null};
    if (name === 'life_browser_poll') return {data:{state:'result',result:observed},error:null};
    assert.equal(name,'life_browser_release');
    if (!args.p_valid) return {data:{code:'refused'},error:null};
    assert.equal(args.p_completed_at,reply.completed_at);
    const {audit:_audit,payment:_payment,...payload} = reply.payload;
    const details = {session,payload};
    return {data:release ?? (reply.outcome === 'done' ? {value:{status:'done',...details}} : {code:reply.outcome,details}),error:null};
  }};
  return {db,seen,command};
}

test('next releases a late owner decision once using only its original session and closed step statuses', async () => {
  const results = [{step_index:0,outcome:'refused'},{step_index:1,outcome:'filled'}];
  for (const [value,expected] of [
    [{status:'done',session,extra:'private',payload:{kind:'steps',results}},
      {value:{status:'done',session,untrusted:true,payload:{kind:'steps',results}}}],
    [{status:'done',session:key,payload:{kind:'steps',results}},{code:'refused'}],
    [{status:'done',session,payload:{kind:'steps',results:[{step_index:0,outcome:'private'}]}},{code:'refused'}],
    [{status:'done',session,payload:{kind:'steps',results:[{step_index:1,outcome:'filled'}]}},{code:'refused'}],
    [{status:'done',session,payload:{kind:'steps',results:[{step_index:0,outcome:'refused',code:'denied'}]}},{code:'refused'}],
  ]) {
    const db = {async rpc(name) {
      assert.equal(name,'life_browser_next');
      return {data:{value},error:null};
    }};
    assert.deepEqual(await relayBrowser(db,caller,key,'browser_read',{op:'next',session},new AbortController().signal),expected);
  }
  const payment = {kind:'steps',results:[{step_index:0,outcome:'your_turn_payment'}]};
  const db = {async rpc(name) {
    assert.equal(name,'life_browser_next');
    return {data:{code:'handed_over',details:{session,payload:payment}},error:null};
  }};
  assert.deepEqual(await relayBrowser(db,caller,key,'browser_read',{op:'next',session},new AbortController().signal),
    {code:'handed_over',details:{session,untrusted:true,payload:payment}});
});

test('secure fill uses a snapshot field and refuses Watch and Lookup sessions before polling', async () => {
  const reply = signedReply('done',[{step_index:0,outcome:'filled'}]);
  for (const mode of ['watch','lookup']) {
    const {db,seen} = safetyFixture([codeFill],reply,{mode});
    assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',{session,steps:[codeFill]},signal),{code:'denied'});
    assert.deepEqual(seen.map(([name]) => name),['life_browser_begin']);
    assert.equal(seen[0][1].p_tool,'browser_act');
    assert.equal(seen[0][1].p_session,session);
    assert.deepEqual(seen[0][1].p_args,{steps:[{kind:'secure_fill',target_ref:'e2',fill_kind:'code'}]});
  }
  for (const field of ['text','value','password','otp']) {
    assert.equal(phoneBrowserArgs('act',{steps:[{secure_fill:{...codeFill.secure_fill,[field]:'fixture-only'}}]}),null);
  }
  assert.equal(phoneBrowserArgs('act',{steps:[{...codeFill,click:'e1'}]}),null);
});

test('secure fill treats uppercase and lowercase session UUIDs as the same Drive session', async () => {
  const canonical = 'a0000000-bbbb-4ccc-8ddd-000000000004';
  const reply = signedReply('waiting_for_owner',[{step_index:0,outcome:'code_waiting'}]);
  const details = {session:canonical,payload:reply.payload};
  for (const requested of [canonical,canonical.toUpperCase()]) {
    const {db,seen} = safetyFixture([codeFill],reply,{commandPatch:{session_id:canonical},
      release:{code:'waiting_for_owner',details}});
    assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',{session:requested,steps:[codeFill]},signal),
      {code:'waiting_for_owner',details:{...details,untrusted:true}});
    assert.equal(seen[0][1].p_session,canonical);
    assert.deepEqual(seen.map(([name]) => name),['life_browser_begin','life_browser_poll','life_browser_release']);
  }
});

test('secure fills retain the existing pause and stale-target receipts before a step runs', () => {
  const {command} = safetyFixture([codeFill],null);
  for (const receipt of [
    {outcome:'paused',payload:{reason:'owner_required'}},
    {outcome:'paused',payload:{reason:'owner_required',results:[{step_index:0,outcome:'paused',reason:'owner_required'}]}},
    {outcome:'stale_ref',payload:{target_ref:'resolved-field'}},
  ]) {
    const wire = {...signedReply(receipt.outcome,[]),...receipt};
    assert.equal(validDeviceResult(wire),true);
    assert.equal(resultForBrowserCommand(command,wire),true);
  }
  const unprovedFill = {...signedReply('paused',[]),payload:{reason:'owner_required',results:[{step_index:0,outcome:'applied'}]}};
  assert.equal(resultForBrowserCommand(command,unprovedFill),false);
});

test('an interrupted mixed batch preserves completed fill audit and releases only indexed statuses', async () => {
  const steps = [codeFill,click,passwordFill];
  const audit = [{step_index:0,event:'code_filled',origin:'https://example.invalid'},approvalAudit()];
  for (const finalStep of [
    {step_index:1,outcome:'paused',reason:'owner_required'},
    {step_index:1,outcome:'stale_ref',target_ref:'resolved-field'},
    {step_index:1,outcome:'refused',code:'denied'},
  ]) {
    const results = [{step_index:0,outcome:'filled'},finalStep];
    const reply = signedReply(finalStep.outcome,results,audit);
    const {db,seen,command} = safetyFixture(steps,reply);
    assert.equal(resultForBrowserCommand(command,reply),true);
    assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',{session,steps},signal),{
      code:finalStep.outcome,details:{session,untrusted:true,payload:{kind:'steps',
        results:results.map(({step_index,outcome}) => ({step_index,outcome}))}},
    });
    assert.equal(seen.at(-1)[1].p_valid,true);
    assert.equal(resultForBrowserCommand(command,signedReply(finalStep.outcome,results)),false);
    assert.equal(resultForBrowserCommand(command,signedReply('done',results,audit)),false);
    assert.equal(resultForBrowserCommand(command,signedReply(finalStep.outcome,
      [...results,{step_index:2,outcome:'filled'}],audit)),false);
  }
  for (const outcome of ['paused','stale_ref','refused','handed_over','waiting_for_owner']) {
    const results = [{step_index:0,outcome:'filled'}];
    const reply = signedReply(outcome,results,audit);
    const {db,command} = safetyFixture(steps,reply);
    assert.equal(resultForBrowserCommand(command,reply),true);
    assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',{session,steps},signal),{
      code:outcome,details:{session,untrusted:true,payload:{kind:'steps',results}},
    });
  }
});

test('a pause before secure fill preserves the already-applied ordinary prefix in both receipt formats', async () => {
  const steps = [click,codeFill];
  const results = [{step_index:0,outcome:'applied'}];
  const replies = ['paused','stale_ref','refused','handed_over','waiting_for_owner'].map(outcome => signedReply(outcome,results));
  for (const [outcome,payload] of [
    ['paused',{reason:'owner_required',results}],
    ['handed_over',{reason:'owner_required',results}],
    ['waiting_for_owner',{request_ref:'approval-fixture',results}],
  ]) replies.push({...signedReply(outcome,results),payload});
  for (const reply of replies) {
    const {db,seen,command} = safetyFixture(steps,reply);
    assert.equal(resultForBrowserCommand(command,reply),true,JSON.stringify(reply));
    assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',{session,steps},signal),{
      code:reply.outcome,details:{session,untrusted:true,payload:{kind:'steps',results}},
    });
    assert.equal(seen.at(-1)[1].p_valid,true);
    assert.equal(resultForBrowserCommand(command,signedReply(reply.outcome,
      [...results,{step_index:1,outcome:'applied'}])),false);
  }
});

test('legacy interruptions preserve applied and refused steps before an unreached secure fill', async () => {
  const steps = [click,click,codeFill];
  for (const outcome of ['waiting_for_owner','paused','handed_over']) {
    const reply = results.valid.find(row => row.outcome === outcome && row.payload.results?.length === 2);
    const {db,seen,command} = safetyFixture(steps,reply);
    assert.equal(resultForBrowserCommand(command,reply),true);
    const projected = reply.payload.results.map(({step_index,outcome}) => ({step_index,outcome}));
    assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',{session,steps},signal),{
      code:outcome,details:{session,untrusted:true,payload:{kind:'steps',results:projected}},
    });
    assert.equal(seen.at(-1)[1].p_valid,true);
    const changed = {...reply.payload,results:[
      {step_index:0,outcome:'refused',code:'denied'},reply.payload.results[1],
    ]};
    const altered = safetyFixture(steps,reply,{release:{code:outcome,details:{session,payload:changed}}});
    assert.deepEqual(await relayBrowser(altered.db,caller,key,'browser_act',{session,steps},signal),{code:outcome});
  }
});

test('additive v2 receipts preserve ordinary refusals before a wait or beside an audited action', async () => {
  const ordinary = [{step_index:0,outcome:'applied'},{step_index:1,outcome:'refused',code:'denied'}];
  const cases = [
    {steps:[click,click,codeFill],reply:signedReply('waiting_for_owner',
      [...ordinary,{step_index:2,outcome:'code_waiting'}])},
    {steps:[click,click],reply:signedReply('done',ordinary,[approvalAudit({action:'order'})])},
    {steps:[click,codeFill],reply:signedReply('done',[
      {step_index:0,outcome:'refused',code:'denied'},{step_index:1,outcome:'filled'},
    ],[{step_index:1,event:'code_filled',origin:'https://example.invalid'},approvalAudit({index:1})])},
  ];
  for (const {steps,reply} of cases) {
    const {db,command} = safetyFixture(steps,reply);
    assert.equal(validDeviceResult(reply),true);
    assert.equal(resultForBrowserCommand(command,reply),true);
    const details = {session,untrusted:true,payload:{kind:'steps',
      results:reply.payload.results.map(({step_index,outcome}) => ({step_index,outcome}))}};
    assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',{session,steps},signal),
      reply.outcome === 'done' ? {value:{status:'done',...details}} : {code:reply.outcome,details});
  }
  const invalid = signedReply('done',[{step_index:0,outcome:'refused',code:'denied'},
    {step_index:1,outcome:'applied'}],[]);
  const {command} = safetyFixture([codeFill,click],invalid);
  assert.equal(resultForBrowserCommand(command,invalid),false);
});

test('a later ordinary step does not invalidate an earlier fill of a nearly expired SMS code', async () => {
  const steps = [codeFill,click];
  const approval = approvalAudit({issuedAtMs:Date.parse('2026-12-03T10:00:54Z'),
    summaryPatch:{details:{sender:'VM-FIXTURE',receivedAtMs:Date.parse('2026-12-03T09:51:00Z')}}});
  const audit = [{step_index:0,event:'code_filled',origin:approval.origin},approval];
  const results = [{step_index:0,outcome:'filled'},{step_index:1,outcome:'applied'}];
  for (const completed_at of ['2026-12-03T10:00:55Z','2026-12-03T10:01:03Z']) {
    const reply = {...signedReply('done',results,audit),completed_at};
    const {db,command} = safetyFixture(steps,reply);
    assert.equal(resultForBrowserCommand(command,reply),true,completed_at);
    assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',{session,steps},signal),{
      value:{status:'done',session,untrusted:true,payload:{kind:'steps',results}},
    });
  }
  const expiredApproval = approvalAudit({issuedAtMs:Date.parse('2026-12-03T10:01:00Z'),
    summaryPatch:{details:{sender:'VM-FIXTURE',receivedAtMs:Date.parse('2026-12-03T09:51:00Z')}}});
  const reply = {...signedReply('done',results,[audit[0],expiredApproval]),completed_at:'2026-12-03T10:01:03Z'};
  const {command} = safetyFixture(steps,reply);
  assert.equal(resultForBrowserCommand(command,reply),false);
});

test('a signed per-step time preserves an earlier fill across a later approval wait', async () => {
  const steps = [codeFill,click];
  const results = [{step_index:0,outcome:'filled'},{step_index:1,outcome:'passkey_required'}];
  const approval = approvalAudit({issuedAtMs:Date.parse('2026-12-03T10:00:00Z')});
  const receipt = (performed_at,approvalTime = performed_at) => ({
    ...signedReply('waiting_for_owner',results,[
      {step_index:0,event:'code_filled',origin:approval.origin,performed_at},
      {...approval,performed_at:approvalTime},
    ]),completed_at:'2026-12-03T10:02:00Z',
  });
  const times = ['2026-12-03T10:00:00.500Z','2026-12-03T10:00:01Z','2026-12-03T10:00:01.000Z'];
  for (const [performed_at,approvalTime] of [...times.map(time => [time,time]),
    ['2026-12-03T10:00:01Z','2026-12-03T10:00:01.000Z']]) {
    const reply = receipt(performed_at,approvalTime);
    const {db,command} = safetyFixture(steps,reply);
    assert.equal(resultForBrowserCommand(command,reply),true,performed_at);
    assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',{session,steps},signal),{
      code:'waiting_for_owner',details:{session,untrusted:true,payload:{kind:'steps',results}},
    });
  }
  for (const reply of [receipt('2026-12-03T09:59:59.999Z'),receipt('2026-12-03T10:01:00Z'),
    receipt('2026-12-03T10:03:00Z'),receipt('2026-12-03T10:00:00.500Z','2026-12-03T10:00:00.600Z')]) {
    const {command} = safetyFixture(steps,reply);
    assert.equal(resultForBrowserCommand(command,reply),false);
  }
});

test('audited Drive safety outcomes contain only their bound step index and closed status', async () => {
  const outcomes = [
    ['passkey_required','waiting_for_owner',click], ['code_waiting','waiting_for_owner',codeFill],
    ['your_turn_payment','handed_over',click], ['your_turn_payment','handed_over',codeFill], ['filled','done',codeFill,'code_filled'],
    ['filled','done',passwordFill,'password_filled'], ['declined','refused',passwordFill], ['expired','refused',click],
    ['applied','done',click,'approved_with_passkey'],
  ];
  for (const [status,outcome,step,event] of outcomes) {
    const steps = [click,step];
    const results = [{step_index:0,outcome:'applied'},{step_index:1,outcome:status}];
    const approval = approvalAudit({index:1,action:step === codeFill ? 'secret.fill.code' : step === passwordFill ? 'secret.fill.password' : 'order'});
    const audit = event === 'approved_with_passkey' ? [approval] : event && [
      {step_index:1,event,origin:'https://example.invalid'},...(status === 'filled' ? [approval] : []),
    ];
    const reply = signedReply(outcome,results,audit);
    if (status === 'your_turn_payment') reply.payload.payment = {step_index:1,origin:approval.origin};
    const {db,seen,command} = safetyFixture(steps,reply);
    assert.equal(validDeviceCommand(command),true);
    assert.equal(validDeviceResult(reply),true);
    assert.equal(resultForBrowserCommand(command,reply),true);
    const release = await relayBrowser(db,caller,key,'browser_act',{session,steps},signal);
    const details = {session,payload:{kind:'steps',results},untrusted:true};
    assert.deepEqual(release,outcome === 'done' ? {value:{status:'done',...details}} : {code:outcome,details});
    assert.deepEqual(seen.map(([name]) => name),['life_browser_begin','life_browser_poll','life_browser_release']);
    assert.equal(seen.at(-1)[1].p_completed_at,reply.completed_at);
    assert.equal(seen.at(-1)[1].p_valid,true);
  }
});

test('release reports a signed SMS wait advancing to passkey on the same step between poll and release', async () => {
  const steps = [click,codeFill];
  const prefix = {step_index:0,outcome:'applied'};
  const code = {step_index:1,outcome:'code_waiting'};
  const passkey = {step_index:1,outcome:'passkey_required'};
  const poll = signedReply('waiting_for_owner',[prefix,code]);
  const payload = {kind:'steps',results:[prefix,passkey]};
  const release = {code:'waiting_for_owner',details:{session,payload}};
  const run = (observed,released) => relayBrowser(safetyFixture(steps,observed,{release:released}).db,
    caller,key,'browser_act',{session,steps},signal);
  assert.deepEqual(await run(poll,release),{code:'waiting_for_owner',details:{session,payload,untrusted:true}});

  for (const results of [[{...prefix,outcome:'paused'},passkey],[prefix,{...passkey,step_index:0}],
    [prefix,{...passkey,outcome:'filled'}],[passkey],[prefix,{...passkey,value:'fixture-only'}]]) {
    assert.deepEqual(await run(poll,{...release,details:{session,payload:{kind:'steps',results}}}),{code:'waiting_for_owner'});
  }
  assert.deepEqual(await run(poll,{...release,details:{session:key,payload}}),{code:'waiting_for_owner'});
  assert.deepEqual(await run(signedReply('waiting_for_owner',payload.results),
    {...release,details:{session,payload:poll.payload}}),{code:'waiting_for_owner'});
});

test('malformed, wrong-step and unreleased safety receipts are refused without echoing data', async () => {
  const origin = 'https://example.invalid';
  const result = {step_index:0,outcome:'filled'};
  const audit = {step_index:0,event:'password_filled',origin};
  const approval = approvalAudit({origin,action:'secret.fill.password'});
  const valid = signedReply('done',[result],[audit,approval]);
  const payment = signedReply('handed_over',[{step_index:0,outcome:'your_turn_payment'}]);
  const malformed = [
    {...valid,value:'fixture-only'},
    {...valid,payload:{...valid.payload,value:'fixture-only'}},
    signedReply('done',[{...result,value:'fixture-only'}]),
    signedReply('done',[result],[{...audit,text:'fixture-only'}]),
    signedReply('done',[result],[{...audit,origin:`${origin}/fixture-only`}]),
    signedReply('done',[result],[{...audit,event:'code_filled'}]),
    signedReply('done',[result],[audit,audit,approval]),
    signedReply('done',[result],[audit,{...audit,event:'approved_with_passkey',origin:'https://other.invalid'}]),
    signedReply('done',[result]),
    signedReply('done',[{step_index:0,outcome:'applied'}]),
    signedReply('done',[{step_index:1,outcome:'filled'}]),
    signedReply('handed_over',[result]),
    signedReply('waiting_for_owner',[{step_index:0,outcome:'code_waiting'}]),
    payment,
    {...payment,payload:{...payment.payload,payment:{step_index:1,origin}}},
    {...payment,payload:{...payment.payload,payment:{step_index:0,origin:`${origin}/fixture-only`}}},
  ];
  for (const reply of malformed) {
    const {db,seen} = safetyFixture([passwordFill],reply);
    assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',{session,steps:[passwordFill]},signal),{code:'refused'});
    assert.equal(seen.at(-1)[1].p_valid,false);
    assert.equal(seen.at(-1)[1].p_completed_at,null);
  }
  const {command} = safetyFixture([passwordFill],valid);
  assert.equal(resultForBrowserCommand({...command,kind:'snapshot',args:{}},valid),false);
  const stopped = safetyFixture([passwordFill],valid,{release:{code:'expired',details:{value:'fixture-only'}}});
  assert.deepEqual(await relayBrowser(stopped.db,caller,key,'browser_act',{session,steps:[passwordFill]},signal),{code:'expired'});
  const altered = safetyFixture([passwordFill],valid,{release:{value:{status:'done',session,payload:{...valid.payload,value:'fixture-only'}}}});
  assert.deepEqual(await relayBrowser(altered.db,caller,key,'browser_act',{session,steps:[passwordFill]},signal),{code:'refused'});
});

test('the relay refuses any raw approval frame that bypassed the atomic store', async () => {
  const approval = approvalAudit();
  const audit = [{step_index:0,event:'code_filled',origin:approval.origin},approval];
  const reply = signedReply('done',[{step_index:0,outcome:'filled'}],audit);
  const {db,seen} = safetyFixture([codeFill],reply,{raw:true});
  assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',{session,steps:[codeFill]},signal),{code:'refused'});
  assert.equal(seen.at(-1)[1].p_valid,false);
});

test('a payment confirmation never substitutes for a Drive action result or a queued command', async () => {
  const receipt = {...signedReply('done',[]),payload:{kind:'payment_completion',step_index:0,outcome:'paid'}};
  const queued = safetyFixture([click],receipt);
  const {command_id,device_id,session_id,protocol_version} = queued.command;
  const authority = {kind:'payment_completion',command_id,device_id,session_id,protocol_version,step_index:0};
  assert.equal(validDeviceCommand(authority),true);
  const invalidCommand = safetyFixture([click],receipt,{commandOverride:authority});
  for (const {db,seen} of [queued,invalidCommand]) {
    assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',{session,steps:[click]},signal),{code:'refused'});
    assert.equal(seen.at(-1)[1].p_valid,false);
    assert.equal(seen.at(-1)[1].p_completed_at,null);
  }
  assert.deepEqual(queued.seen.map(([name]) => name),['life_browser_begin','life_browser_poll','life_browser_release']);
  assert.deepEqual(invalidCommand.seen.map(([name]) => name),['life_browser_begin','life_browser_release']);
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
        if (name === (tool === 'browser_act' ? 'life_browser_begin' : 'life_browser_next')) return {data:{command},error:null};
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
    assert.equal(name,'life_browser_next');
    assert.deepEqual(Object.keys(args).sort(),['p_auth_session','p_expires_at','p_oauth_client','p_owner','p_request_key','p_session','p_wait_ms']);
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
    if (name === 'life_browser_next') return Promise.resolve({data:{command:{...attach,kind:'next',session_id:session,args:{}}},error:null});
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
    assert.equal(name,'life_cobrowse_request_access');
    assert.equal(args.p_auth_session,caller.session);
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
  assert.deepEqual(events,['life_cobrowse_request_access',key]);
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

test('a completed mixed batch releases the site refusal alongside the audited fill status', async () => {
  const steps = [codeFill,click];
  const approval = approvalAudit();
  const results = [{step_index:0,outcome:'filled'},{step_index:1,outcome:'refused',code:'denied'}];
  const reply = signedReply('done',results,[{step_index:0,event:'code_filled',origin:approval.origin},approval]);
  const site_refusal = {origin:'https://reading.invalid',reason:'notListed'};
  reply.payload.site_refusal = site_refusal;
  const {command,db} = safetyFixture(steps,reply);
  const statuses = results.map(({step_index,outcome}) => ({step_index,outcome}));
  const expected = {value:{status:'done',session,untrusted:true,payload:{code:'denied',site_refusal,results:statuses}}};
  assert.equal(resultForBrowserCommand(command,reply),true);
  assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',{session,steps},signal),expected);
  const next = {async rpc() {return {data:{value:{status:'done',session,payload:{kind:'steps',results:statuses,site_refusal}}},error:null};}};
  assert.deepEqual(await relayBrowser(next,caller,key,'browser_read',{session,op:'next'},signal),expected);
  const {audit:privateAudit,...withoutAudit} = reply.payload;
  assert.ok(privateAudit.length);
  for (const payload of [withoutAudit,{...reply.payload,site_refusal:{...site_refusal,reason:'unknown'}},
    {...reply.payload,results:[results[0],{step_index:1,outcome:'applied'}]}]) {
    assert.equal(resultForBrowserCommand(command,{...reply,payload}),false);
  }
});
