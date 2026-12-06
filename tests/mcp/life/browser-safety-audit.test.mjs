import test from 'node:test';
import assert from 'node:assert/strict';
import cmd from '../../../contracts/v1/device-command.fixtures.json' with {type:'json'};
import {phoneBrowserArgs} from '../../../supabase/functions/mcp/browser-wire.ts';
import {recordSafetyAudit} from '../../../supabase/functions/mcp/browser-relay.ts';
import {approvalAudit,approvalAuthority} from './browser-approval-fixture.mjs';

// OS-L28 durable ingestion: life-device-edge calls recordSafetyAudit after the signed result is stored.
const owner = '90000000-0000-4000-8000-000000000001';
const authSession = '90000000-0000-4000-8000-000000000003';
const session = '90000000-0000-4000-8000-000000000004';
const key = '90000000-0000-4000-8000-000000000005';
const signal = AbortSignal.timeout(1_000);
const phoneAct = cmd.valid.find(command => command.kind === 'act');
const origin = 'https://example.invalid';

function command(steps) {
  return {...phoneAct,session_id:session,correlation_id:key,args:{snapshot_ref:'snapshot-fixture',
    steps:phoneBrowserArgs('act',{steps}).steps.map(step => ({...step,target_ref:'resolved-field'}))}};
}
const codeFill = {secure_fill:{ref:'e2',kind:'code'}};
const reply = (outcome,results,audit) => ({protocol_version:1,command_id:phoneAct.command_id,
  completed_at:'2026-12-03T10:01:00Z',outcome,payload:{kind:'steps',results,...(audit && {audit})}});
const filled = (audit = [{step_index:0,event:'code_filled',origin},approvalAudit()]) =>
  reply('done',[{step_index:0,outcome:'filled'}],audit);

function database({authority = approvalAuthority, recordError = null} = {}) {
  const seen = [];
  return {seen, db:{rpc(name,args) {
    seen.push([name,args]);
    if (name === 'life_browser_approval_authority') {
      assert.deepEqual(args,{p_owner:owner,p_request_key:key,p_enrollment:approvalAuthority.enrollment_id});
      return Promise.resolve({data:authority,error:null});
    }
    assert.equal(name,'life_browser_record_safety');
    return Promise.resolve({data:recordError ? null : true,error:recordError});
  }}};
}

test('a verified fill is journalled for the owner at ingestion, bound to the stored command', async () => {
  const {db,seen} = database();
  assert.equal(await recordSafetyAudit(db,owner,authSession,command([codeFill]),filled(),signal),true);
  assert.deepEqual(seen.map(([name]) => name),['life_browser_approval_authority','life_browser_record_safety']);
  assert.deepEqual(seen.at(-1)[1],{p_owner:owner,p_auth_session:authSession,p_command:phoneAct.command_id});
  // The journal RPC receives only identifiers. Events, sites and proofs are read from the stored signed result.
  assert.equal(JSON.stringify(seen.at(-1)[1]).includes(origin),false);
});

test('an approval that does not verify against the queued phone key is never journalled', async () => {
  for (const authority of [{},{...approvalAuthority,approval_key:'p256v1:A' + 'B'.repeat(43)},
    {...approvalAuthority,created_at:'2026-12-04T00:00:00Z'},{...approvalAuthority,retired_at:'2026-12-01T00:00:01Z'}]) {
    const {db,seen} = database({authority});
    assert.equal(await recordSafetyAudit(db,owner,authSession,command([codeFill]),filled(),signal),true);
    assert.deepEqual(seen.map(([name]) => name),['life_browser_approval_authority']);
  }
});

test('results without owner events, other commands and unbound results write nothing', async () => {
  const cases = [
    [command([codeFill]),reply('waiting_for_owner',[{step_index:0,outcome:'code_waiting'}])],
    [command([{click:'e1'}]),reply('done',[{step_index:0,outcome:'applied'}])],
    [command([codeFill]),{...filled(),command_id:'90000000-0000-4000-8000-0000000000ff'}],
    [{...command([codeFill]),kind:'snapshot'},filled()],
    [{...command([codeFill]),correlation_id:'not-a-request'},filled()],
  ];
  for (const [queued,observed] of cases) {
    const {db,seen} = database();
    assert.equal(await recordSafetyAudit(db,owner,authSession,queued,observed,signal),true);
    assert.deepEqual(seen,[]);
  }
});

test('a payment confirmed in the UPI app is journalled without a proof lookup', async () => {
  const {db,seen} = database();
  const paid = reply('done',[{step_index:0,outcome:'applied'}],[{step_index:0,event:'paid_in_upi_app',origin}]);
  assert.equal(await recordSafetyAudit(db,owner,authSession,command([{click:'e1'}]),paid,signal),true);
  assert.deepEqual(seen.map(([name]) => name),['life_browser_record_safety']);
});

test('a failed journal write is reported so the phone resends the same signed result', async () => {
  const {db} = database({recordError:{message:'unavailable'}});
  assert.equal(await recordSafetyAudit(db,owner,authSession,command([codeFill]),filled(),signal),false);
});

test('a transient approval-key lookup failure asks the phone to resend instead of dropping the event', async () => {
  const seen = [];
  const db = {rpc(name,args) {
    seen.push([name,args]);
    return Promise.resolve({data:null,error:{message:'unavailable'}});
  }};
  assert.equal(await recordSafetyAudit(db,owner,authSession,command([codeFill]),filled(),signal),false);
  assert.deepEqual(seen.map(([name]) => name),['life_browser_approval_authority']);
});
