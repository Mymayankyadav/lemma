import {createHash, ECDH, generateKeyPairSync, sign} from 'node:crypto';

// Ephemeral synthetic test key. No private signing material is committed.
const {privateKey,publicKey} = generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const spki = publicKey.export({type:'spki',format:'der'});
const compressed = ECDH.convertKey(spki.subarray(-65),'prime256v1',undefined,undefined,'compressed');
export const approvalAuthority = {
  enrollment_id:'20000000-0000-4000-8000-000000000001',
  approval_key:`p256v1:${compressed.toString('base64url')}`,
  created_at:'2026-12-01T00:00:00Z',retired_at:null,
};
const keyId = createHash('sha256').update(spki).digest('hex');
export function canonicalFixture(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalFixture).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key =>
    `${JSON.stringify(key)}:${canonicalFixture(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
export function approvalFixture({origin='https://example.invalid',action='secret.fill.code',index=0,
  completedAt='2026-12-03T10:01:00Z',issuedAtMs=Date.parse(completedAt)-500,summaryPatch={},framePatch={}} = {}) {
  const details = action === 'secret.fill.code' ? {sender:'VM-FIXTURE',receivedAtMs:issuedAtMs-1000} :
    action === 'secret.fill.password' ? {} : {items:['Fixture item'],total:'₹1.00',paymentLabel:'UPI',deliveryLabel:'Fixture'};
  const summary = {action,details,element:{ref:`e${index+1}`,snapshotId:'123-456-789:4'},origin,
    sessionId:'fixture-native-session',stepId:`fixture-step-${index}`,tabId:'t1',...summaryPatch};
  const frame = {type:'lemma.browser.step-approval',version:1,issuedAtMs,expiresAtMs:issuedAtMs+60000,
    nonce:(index+1).toString(16).padStart(32,'0'),summary,
    summarySha256:createHash('sha256').update(canonicalFixture(summary)).digest('hex'),...framePatch};
  const frame_json = canonicalFixture(frame);
  return {enrollment_id:approvalAuthority.enrollment_id,key_id:keyId,frame_json,
    signature_der_base64:sign('SHA256',Buffer.from(frame_json),privateKey).toString('base64')};
}
export function approvalAudit({index=0,origin='https://example.invalid',action='secret.fill.code',...rest} = {}) {
  return {step_index:index,event:'approved_with_passkey',origin,
    approval:approvalFixture({index,origin,action,...rest})};
}
