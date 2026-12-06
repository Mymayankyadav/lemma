import assert from 'node:assert/strict';
import test from 'node:test';
import {ECDH} from 'node:crypto';
import {browserApprovalFrame,verifyBrowserApproval} from '../../../supabase/functions/mcp/browser-approval.ts';
import vectors from '../../fixtures/security/browser-approval-vectors.json' with {type:'json'};
import {approvalAuthority,approvalFixture,canonicalFixture} from './browser-approval-fixture.mjs';

const origin = 'https://example.invalid';
const code = {kind:'secure_fill',fill_kind:'code'};
const completedAt = '2026-12-03T10:01:00Z';
const parse = (proof,action = code,time = completedAt) => browserApprovalFrame(proof,origin,action,time);

test('separate A18 signatures preserve all seven published B25 action vectors', async () => {
  assert.deepEqual(vectors.map(vector => vector.frame.summary.action).sort(),[
    'account.change','account.create','delete','order','secret.fill.code','secret.fill.password','send',
  ]);
  for (const vector of vectors) {
    const proof = {enrollment_id:approvalAuthority.enrollment_id,key_id:vector.key_id,
      frame_json:Buffer.from(vector.signing_bytes_hex,'hex').toString('utf8'),signature_der_base64:vector.signature_der_base64};
    const spki = Buffer.from(vector.public_key_spki_base64,'base64');
    const authority = {...approvalAuthority,approval_key:`p256v1:${ECDH.convertKey(spki.subarray(-65),
      'prime256v1',undefined,undefined,'compressed').toString('base64url')}`};
    const action = vector.frame.summary.action.startsWith('secret.fill.') ?
      {kind:'secure_fill',fill_kind:vector.frame.summary.action.split('.').at(-1)} : {kind:'click'};
    const time = new Date(Math.floor(vector.frame.issuedAtMs/1000)*1000).toISOString().replace('.000Z','Z');
    const frame = browserApprovalFrame(proof,vector.frame.summary.origin,action,time);
    assert.ok(frame,vector.frame.summary.action);
    assert.equal(await verifyBrowserApproval(proof,frame,authority),true);
    const mutated = JSON.parse(proof.frame_json);
    mutated.summary.element.ref = mutated.summary.element.ref === 'e1' ? 'e2' : 'e1';
    const altered = {...proof,frame_json:canonicalFixture(mutated)};
    assert.equal(await verifyBrowserApproval(altered,frame,authority),false);
  }
});

test('a same-second fill keeps a verifiable per-use proof without conflating it with A5', async () => {
  const proof = approvalFixture({issuedAtMs:Date.parse(completedAt)+500});
  const frame = parse(proof);
  assert.ok(frame);
  assert.equal(await verifyBrowserApproval(proof,frame,approvalAuthority),true);
  for (const authority of [
    {},{...approvalAuthority,enrollment_id:'30000000-0000-4000-8000-000000000001'},
    {...approvalAuthority,created_at:'2026-12-03T10:01:01Z'},
    {...approvalAuthority,retired_at:'2026-12-03T10:00:59Z'},
    {...approvalAuthority,approval_key:`p256v1:${'A'.repeat(44)}`},
  ]) assert.equal(await verifyBrowserApproval(proof,frame,authority),false);
  assert.equal(await verifyBrowserApproval({...proof,key_id:'0'.repeat(64)},frame,approvalAuthority),false);
  assert.equal(await verifyBrowserApproval({...proof,signature_der_base64:'MAYCAQECAQI='},frame,approvalAuthority),false);
});

test('approval proof rejects noncanonical, expired and secret-bearing frames before ingress', () => {
  const proof = approvalFixture();
  const frame = JSON.parse(proof.frame_json);
  for (const invalid of [
    {...proof,frame_json:proof.frame_json+'\n'},
    {...proof,frame_json:`{"nonce":"${frame.nonce}",${proof.frame_json.slice(1)}`},
    approvalFixture({framePatch:{expiresAtMs:frame.issuedAtMs+60001}}),
    approvalFixture({issuedAtMs:Date.parse(completedAt)-60000}),
    approvalFixture({issuedAtMs:Date.parse(completedAt)+1000}),
    approvalFixture({framePatch:{nonce:'F'.repeat(32)}}),
    approvalFixture({summaryPatch:{details:{sender:'VM-FIXTURE',receivedAtMs:frame.issuedAtMs-600000}}}),
    approvalFixture({summaryPatch:{details:{sender:'VM-FIXTURE',receivedAtMs:frame.issuedAtMs,value:'fixture-secret'}}}),
    approvalFixture({summaryPatch:{details:{sender:'VM-FIXTURE',receivedAtMs:frame.issuedAtMs+1}}}),
    approvalFixture({summaryPatch:{unexpected:'fixture-secret'}}),
    approvalFixture({origin:'https://other.invalid'}),
  ]) assert.equal(parse(invalid),null);
  const password = {kind:'secure_fill',fill_kind:'password'};
  assert.equal(parse(proof,password),null);
  assert.equal(parse(approvalFixture({action:'secret.fill.password',summaryPatch:{details:{password:'fixture-secret'}}}),password),null);
  const masked = approvalFixture({action:'account.change',summaryPatch:{requestCommitment:'f'.repeat(64),
    details:{setting:'Email',masked:true,value:'fixture-secret'}}});
  assert.equal(parse(masked,{kind:'click'}),null);
});

test('a valid signature also requires the exact canonical summary digest', async () => {
  const proof = approvalFixture({framePatch:{summarySha256:'0'.repeat(64)}});
  const frame = parse(proof);
  assert.ok(frame);
  assert.equal(await verifyBrowserApproval(proof,frame,approvalAuthority),false);
  const good = approvalFixture();
  const changed = JSON.parse(good.frame_json);
  changed.summary.element.ref = 'e2';
  const altered = {...good,frame_json:canonicalFixture(changed)};
  assert.equal(await verifyBrowserApproval(altered,parse(altered),approvalAuthority),false);
});

test('native review metadata keeps recipient and label bounds while allowing an empty send preview', async () => {
  const details = {to:['recipient@example.invalid'],cc:[],bcc:[],subject:'',firstLines:'',bodySha256:'e'.repeat(64)};
  const proof = approvalFixture({action:'send',summaryPatch:{details}});
  const frame = parse(proof,{kind:'click'});
  assert.ok(frame);
  assert.equal(await verifyBrowserApproval(proof,frame,approvalAuthority),true);
  for (const invalid of [
    approvalFixture({action:'send',summaryPatch:{details:{...details,to:[]}}}),
    approvalFixture({action:'send',summaryPatch:{details:{...details,firstLines:['wrong wire type']}}}),
    approvalFixture({action:'send',summaryPatch:{details:{...details,firstLines:'one\ntwo\nthree\nfour'}}}),
    approvalFixture({action:'order',summaryPatch:{details:{items:[],total:'INR 1',paymentLabel:'UPI',deliveryLabel:'Fixture'}}}),
    approvalFixture({action:'delete',summaryPatch:{details:{objects:[]}}}),
    approvalFixture({action:'account.create',summaryPatch:{details:{account:'   '}}}),
    approvalFixture({action:'order',summaryPatch:{sessionId:'wrong native ID'}}),
  ]) assert.equal(parse(invalid,{kind:'click'}),null);
  assert.equal(parse(approvalFixture({summaryPatch:{details:{sender:'',receivedAtMs:Date.parse(completedAt)-1000}}})),null);
});
