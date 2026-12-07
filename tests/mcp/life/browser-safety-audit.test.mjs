import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import cmd from '../../../contracts/v1/device-command.fixtures.json' with {type:'json'};
import lookup from '../../../contracts/v2/device-lookup-command.fixtures.json' with {type:'json'};
import {phoneBrowserArgs} from '../../../supabase/functions/mcp/browser-wire.ts';
import {storeSignedPhoneResult} from '../../../supabase/functions/mcp/browser-result-store.ts';
import {approvalAudit,approvalAuthority,signDeviceResults,storedApprovalAudit} from './browser-approval-fixture.mjs';

const caller = {p_owner:'90000000-0000-4000-8000-000000000001',p_auth_session:'90000000-0000-4000-8000-000000000003'};
const session = '90000000-0000-4000-8000-000000000004';
const key = '90000000-0000-4000-8000-000000000005';
const phoneAct = cmd.valid.find(command => command.kind === 'act');
const origin = 'https://example.invalid';
const codeFill = {secure_fill:{ref:'e2',kind:'code'}};
const click = {click:'e1'};

function command(steps) {
  return {...phoneAct,session_id:session,correlation_id:key,args:{snapshot_ref:'snapshot-fixture',
    steps:phoneBrowserArgs('act',{steps}).steps.map(step => ({...step,target_ref:'resolved-field'}))}};
}

const reply = (outcome,results,audit) => ({protocol_version:1,command_id:phoneAct.command_id,
  completed_at:'2026-12-03T10:01:00Z',outcome,payload:{kind:'steps',results,...(audit && {audit})}});
const filled = (audit = [{step_index:0,event:'code_filled',origin},approvalAudit()]) =>
  reply('done',[{step_index:0,outcome:'filled'}],audit);

function database(queued,{approval = approvalAuthority,errors = {},store = true} = {}) {
  const {authority,signResult} = signDeviceResults(caller.p_owner,queued);
  const seen = [];
  let handover;
  const db = {async rpc(name,args) {
    seen.push([name,args]);
    if (errors[name]) return {data:null,error:{message:'unavailable'}};
    if (name === 'life_phone_result_authority' || name === 'life_browser_payment_authority') {
      assert.deepEqual(args,{...caller,p_command:args.p_command});
      if (name === 'life_phone_result_authority') return {data:authority,error:null};
      const {protocol_version,command_id,session_id,device_id} = queued;
      return {data:!handover ? null : {...authority,command:{kind:'payment_completion',
        protocol_version,command_id,session_id,device_id,step_index:handover.step_index}},error:null};
    }
    if (name === 'life_browser_approval_authority') {
      assert.deepEqual(args,{p_owner:caller.p_owner,p_request_key:key,p_enrollment:approvalAuthority.enrollment_id});
      return {data:approval,error:null};
    }
    assert.ok(['life_browser_record_safety_result','life_browser_record_payment','life_record_phone_result'].includes(name),name);
    if (name === 'life_browser_record_safety_result' && store) handover = args.p_payload.payment;
    return {data:store,error:null};
  }};
  const send = (wire,exactJson = JSON.stringify(wire,null,2),signature = signResult(exactJson)) =>
    storeSignedPhoneResult(db,caller,exactJson,signature,new AbortController().signal);
  return {seen,send,signResult};
}

test('the A5 and per-use signatures are verified before the atomic store receives only redacted evidence', async () => {
  const {seen,send} = database(command([codeFill]));
  const wire = filled();
  const exact = JSON.stringify(wire,null,2);
  assert.equal(await send(wire,exact),204);
  assert.deepEqual(seen.map(([name]) => name),[
    'life_phone_result_authority','life_browser_approval_authority','life_browser_record_safety_result',
  ]);
  const stored = seen.at(-1)[1];
  assert.equal(stored.p_command,phoneAct.command_id);
  assert.equal(stored.p_result_sha256,'\\x'+createHash('sha256').update(exact).digest('hex'));
  assert.deepEqual(stored.p_payload,{...wire.payload,audit:wire.payload.audit.map(storedApprovalAudit)});
  assert.equal(JSON.stringify(stored).includes('frame_json'),false);
  assert.equal(JSON.stringify(stored).includes('VM-FIXTURE'),false);
  assert.equal(JSON.stringify(stored).includes(JSON.parse(wire.payload.audit[1].approval.frame_json).nonce),false);
});

test('a signed transport cannot substitute for the per-use key enrolled on the queued phone', async () => {
  const proof = approvalAudit();
  const altered = {...proof,approval:{...proof.approval,signature_der_base64:'MAYCAQECAQI='}};
  for (const [approval,wire] of [
    [{},filled()],
    [{...approvalAuthority,enrollment_id:caller.p_owner},filled()],
    [{...approvalAuthority,approval_key:'p256v1:A'+'B'.repeat(43)},filled()],
    [{...approvalAuthority,created_at:'2026-12-04T00:00:00Z'},filled()],
    [{...approvalAuthority,retired_at:'2026-12-01T00:00:01Z'},filled()],
    [approvalAuthority,filled([{step_index:0,event:'code_filled',origin},altered])],
  ]) {
    const {seen,send} = database(command([codeFill]),{approval});
    assert.equal(await send(wire),400);
    assert.deepEqual(seen.map(([name]) => name),['life_phone_result_authority','life_browser_approval_authority']);
  }
});

test('ordinary browser, unaudited safety and Lookup results keep the legacy signed store', async () => {
  for (const [queued,wire] of [
    [command([click]),reply('done',[{step_index:0,outcome:'applied'}])],
    [command([codeFill]),reply('waiting_for_owner',[{step_index:0,outcome:'code_waiting'}])],
    [lookup.valid[0],lookup.validResults[0]],
  ]) {
    const {seen,send} = database(queued);
    assert.equal(await send(wire),204);
    assert.deepEqual(seen.map(([name]) => name),['life_phone_result_authority','life_record_phone_result']);
    assert.deepEqual(seen.at(-1)[1].p_payload,wire.payload ?? wire.result);
  }
  const unbound = database(command([codeFill]));
  const {command_id} = filled();
  const wrongCommand = command_id.slice(0,-1) + (command_id.endsWith('f') ? 'e' : 'f');
  assert.equal(await unbound.send({...filled(),command_id:wrongCommand}),400);
  assert.deepEqual(unbound.seen.map(([name]) => name),['life_phone_result_authority']);
});

test('the original A5 key can separately settle an existing payment hand-over after the chat window', async () => {
  const handover = reply('handed_over',[{step_index:0,outcome:'your_turn_payment'}]);
  handover.payload.payment = {step_index:0,origin};
  for (const outcome of ['paid','cancelled']) {
    const {seen,send,signResult} = database(command([click]));
    const receipt = {...handover,completed_at:'2026-12-03T10:04:00Z',outcome:'done',
      payload:{kind:'payment_completion',step_index:0,outcome}};
    assert.equal(await send(receipt),409);
    assert.equal(await send(handover),204);
    const invalid = {...receipt,payload:{...receipt.payload,step_index:1}};
    assert.equal(await send(invalid),400);
    const exact = JSON.stringify(receipt);
    assert.equal(await send(receipt,exact,signResult(JSON.stringify(handover))),400);
    const bad = {...receipt,payload:{...receipt.payload,amount:'fixture-only'}};
    assert.equal(await send(bad),400);
    assert.equal(await send(receipt,exact),204);
    assert.deepEqual(seen.map(([name]) => name),[
      'life_browser_payment_authority','life_phone_result_authority','life_browser_record_safety_result',
      'life_browser_payment_authority','life_browser_payment_authority','life_browser_payment_authority',
      'life_browser_record_payment',
    ]);
    assert.deepEqual(seen.find(([name]) => name === 'life_browser_record_safety_result')[1].p_payload,handover.payload);
    assert.deepEqual(seen.at(-1)[1].p_payload,receipt.payload);
    assert.equal(seen.at(-1)[1].p_completed_at,receipt.completed_at);
    assert.equal(seen.at(-1)[1].p_result_sha256,'\\x'+createHash('sha256').update(exact).digest('hex'));
  }
});

test('a transient key lookup or atomic write error asks the phone to resend', async () => {
  for (const name of ['life_browser_approval_authority','life_browser_record_safety_result']) {
    const {seen,send} = database(command([codeFill]),{errors:{[name]:true}});
    assert.equal(await send(filled()),503);
    assert.equal(seen.at(-1)[0],name);
  }
  assert.equal(await database(command([codeFill]),{store:false}).send(filled()),409);
});
