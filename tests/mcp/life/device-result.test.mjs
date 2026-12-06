import assert from 'node:assert/strict';
import {createHash, ECDH, generateKeyPairSync, sign} from 'node:crypto';
import test from 'node:test';
import browserCommands from '../../../contracts/v1/device-command.fixtures.json' with {type:'json'};
import fixture from '../../../contracts/v2/device-lookup-command.fixtures.json' with {type:'json'};
import {validLookupCommand,validLookupDeviceResult,verifyPhoneResult} from '../../../supabase/functions/mcp/life-device-result.ts';
import {approvalAudit} from './browser-approval-fixture.mjs';
import {verifyEnrolledP256} from '../../../src/features/security/rules/signature.ts';

test('enrolled compressed points verify on runtimes requiring an uncompressed ECDSA key', async t => {
  const pair = generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const spki = pair.publicKey.export({format:'der',type:'spki'});
  const point = ECDH.convertKey(spki.subarray(-65),'prime256v1',undefined,'hex','compressed');
  const keyId = createHash('sha256').update(spki).digest('hex');
  const message = new TextEncoder().encode('exact signed phone statement');
  const signature = sign('sha256',message,pair.privateKey).toString('base64');
  const compressedKeys = new WeakSet();
  const importKey = crypto.subtle.importKey.bind(crypto.subtle);
  const verify = crypto.subtle.verify.bind(crypto.subtle);
  t.mock.method(crypto.subtle,'importKey',async (...args) => {
    const key = await importKey(...args);
    if (args[0] === 'raw' && args[1].byteLength === 33) compressedKeys.add(key);
    return key;
  });
  // Deno's ring verifier rejects a retained compressed SEC1 point even though
  // import/export accepts it. Keep real ECDSA verification for normalized keys.
  t.mock.method(crypto.subtle,'verify',async (algorithm,key,...args) =>
    !compressedKeys.has(key) && verify(algorithm,key,...args));
  assert.equal(await verifyEnrolledP256(point,keyId,signature,message),true);
  assert.equal(await verifyEnrolledP256(point,keyId,signature,new TextEncoder().encode('changed statement')),false);
  assert.equal(await verifyEnrolledP256(point,'0'.repeat(64),signature,message),false);
});

test('lookup device commands and results conform to the additive v2 contract',() => {
  for (const value of fixture.valid) assert.equal(validLookupCommand(value),true);
  for (const value of fixture.invalid) assert.equal(validLookupCommand(value),false);
  for (const value of fixture.validResults) assert.equal(validLookupDeviceResult(value),true);
  for (const value of fixture.invalidResults) assert.equal(validLookupDeviceResult(value),false);
});

const owner = '10000000-0000-4000-8000-000000000001';
function resultSigner(command) {
  const pair = generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const spki = pair.publicKey.export({format:'der',type:'spki'});
  const authority = {command,keyId:createHash('sha256').update(spki).digest('hex'),
    publicKey:ECDH.convertKey(spki.subarray(-65),'prime256v1',undefined,'hex','compressed')};
  const uuidBytes = id => Buffer.from(id.replaceAll('-',''),'hex');
  const framePrefix = Buffer.concat([
    Buffer.from('lemma.a5.local\0','ascii'),Buffer.of(1,1,0,0,0,120),
    Buffer.from('lemma.device-result.v1\0','ascii'),uuidBytes(owner),uuidBytes(command.device_id),
    uuidBytes(command.command_id),Buffer.of(1),uuidBytes(command.session_id),
  ]);
  function signResult(json) {
    const frame = Buffer.concat([framePrefix,createHash('sha256').update(json).digest()]);
    assert.equal(frame.length,141);
    return sign('sha256',frame,pair.privateKey).toString('base64');
  }
  return {authority,signResult};
}

test('the v2 lookup result signature binds the exact JSON, owner, device, command and session', async () => {
  const command = fixture.valid[0];
  const {authority,signResult} = resultSigner(command);
  const reply = fixture.validResults[0];
  const exact = JSON.stringify(reply,null,2);
  const signature = signResult(exact);
  const valid = await verifyPhoneResult(owner,authority,exact,signature);
  assert.deepEqual(valid?.payload,reply.result);
  assert.equal(valid.resultDigest,'\\x'+createHash('sha256').update(exact).digest('hex'));
  assert.equal(valid.signature,'\\x'+Buffer.from(signature,'base64').toString('hex'));
  for (const response of fixture.validResults.slice(1)) {
    const json = JSON.stringify(response);
    const verified = await verifyPhoneResult(owner,authority,json,signResult(json));
    assert.equal(verified?.outcome,response.result.outcome);
    assert.deepEqual(verified?.payload,response.result);
  }
  for (const name of ['command_id','\\u0063ommand_id']) {
    const duplicate = `{"${name}":"${command.command_id}",${exact.slice(1)}`;
    assert.deepEqual(JSON.parse(duplicate),reply);
    assert.equal(await verifyPhoneResult(owner,authority,duplicate,signResult(duplicate)),null);
  }
  assert.equal(await verifyPhoneResult(owner,authority,JSON.stringify(reply),signature),null);
  assert.equal(await verifyPhoneResult(command.device_id,authority,exact,signature),null);
  for (const field of ['device_id','command_id','session_id']) {
    assert.equal(await verifyPhoneResult(owner,{...authority,command:{...command,[field]:owner}},exact,signature),null);
  }
});

test('v1 completed action receipts retain their indexed refusal, pause and stale outcomes', async () => {
  const act = browserCommands.valid.find(command => command.kind === 'act');
  const command = {...act,args:{...act.args,steps:[{kind:'click',target_ref:'field-fixture'}]}};
  const {authority,signResult} = resultSigner(command);
  for (const result of [
    {step_index:0,outcome:'refused',code:'denied'},
    {step_index:0,outcome:'paused',reason:'denied'},
    {step_index:0,outcome:'stale_ref',target_ref:'field-fixture'},
  ]) {
    const payload = {kind:'steps',results:[result]};
    const reply = {protocol_version:1,command_id:command.command_id,
      completed_at:'2026-12-03T10:01:00Z',outcome:'done',payload};
    const exact = JSON.stringify(reply);
    assert.deepEqual((await verifyPhoneResult(owner,authority,exact,signResult(exact)))?.payload,payload);
  }
});

test('the signed browser ingress only accepts the closed secure fill result and matching audit event', async () => {
  const act = browserCommands.valid.find(command => command.kind === 'act');
  const command = {...act,args:{...act.args,steps:[{kind:'secure_fill',target_ref:'field-fixture',fill_kind:'code'}]}};
  const {authority,signResult} = resultSigner(command);
  const result = {step_index:0,outcome:'filled'};
  const audit = {event:'code_filled',step_index:0,origin:'https://example.invalid'};
  const approval = approvalAudit();
  const payload = {kind:'steps',results:[result],audit:[audit,approval]};
  const reply = {protocol_version:1,command_id:command.command_id,completed_at:'2026-12-03T10:01:00Z',outcome:'done',payload};
  const exact = JSON.stringify(reply);
  assert.deepEqual((await verifyPhoneResult(owner,authority,exact,signResult(exact)))?.payload,payload);
  for (const altered of [
    {...payload,results:[{...result,value:'fixture-only'}]},
    {...payload,audit:[{...audit,origin:'https://example.invalid/fixture-only'}]},
    {...payload,audit:[{...audit,event:'password_filled'}]},
    {...payload,audit:[audit]},
    {...payload,audit:[audit,{...approval,approval:undefined}]},
    {...payload,audit:[audit,{...approval,approval:{...approval.approval,frame_json:approval.approval.frame_json+'\n'}}]},
    {kind:'steps',results:[result]},
  ]) {
    const input = JSON.stringify({...reply,payload:altered});
    assert.equal(await verifyPhoneResult(owner,authority,input,signResult(input)),null);
  }
  const changedCommand = {...act,args:{...act.args,steps:[{kind:'secure_fill',target_ref:'field-fixture',fill_kind:'password'}]}};
  assert.equal(await verifyPhoneResult(owner,{...authority,command:changedCommand},exact,signResult(exact)),null);
});
