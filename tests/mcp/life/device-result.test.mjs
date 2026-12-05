import assert from 'node:assert/strict';
import {createHash, ECDH, generateKeyPairSync, sign} from 'node:crypto';
import test from 'node:test';
import fixture from '../../../contracts/v2/device-lookup-command.fixtures.json' with {type:'json'};
import {validLookupCommand,validLookupDeviceResult,verifyPhoneResult} from '../../../supabase/functions/mcp/life-device-result.ts';

test('lookup device commands and results conform to the additive v2 contract',() => {
  for (const value of fixture.valid) assert.equal(validLookupCommand(value),true);
  for (const value of fixture.invalid) assert.equal(validLookupCommand(value),false);
  for (const value of fixture.validResults) assert.equal(validLookupDeviceResult(value),true);
  for (const value of fixture.invalidResults) assert.equal(validLookupDeviceResult(value),false);
});

test('the v2 lookup result signature binds the exact JSON, owner, device, command and session', async () => {
  const owner = '10000000-0000-4000-8000-000000000001';
  const pair = generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const spki = pair.publicKey.export({format:'der',type:'spki'});
  const command = fixture.valid[0];
  const authority = {command,keyId:createHash('sha256').update(spki).digest('hex'),
    publicKey:ECDH.convertKey(spki.subarray(-65),'prime256v1',undefined,'hex','compressed')};
  const reply = fixture.validResults[0];
  const exact = JSON.stringify(reply,null,2);
  const uuidBytes = id => Buffer.from(id.replaceAll('-',''),'hex');
  const payload = Buffer.concat([
    Buffer.from('lemma.device-result.v1\0','ascii'),uuidBytes(owner),uuidBytes(command.device_id),
    uuidBytes(command.command_id),Buffer.of(1),uuidBytes(command.session_id),createHash('sha256').update(exact).digest(),
  ]);
  const frame = Buffer.concat([Buffer.from('lemma.a5.local\0','ascii'),Buffer.of(1,1,0,0,0,120),payload]);
  assert.equal(frame.length,141);
  const signature = sign('sha256',frame,pair.privateKey).toString('base64');
  const valid = await verifyPhoneResult(owner,authority,exact,signature);
  assert.deepEqual(valid?.payload,reply.result);
  assert.equal(await verifyPhoneResult(owner,authority,JSON.stringify(reply),signature),null);
  assert.equal(await verifyPhoneResult(command.device_id,authority,exact,signature),null);
  for (const field of ['device_id','command_id','session_id']) {
    assert.equal(await verifyPhoneResult(owner,{...authority,command:{...command,[field]:owner}},exact,signature),null);
  }
});
