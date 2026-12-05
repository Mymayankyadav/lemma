// @vitest-environment node
import {createHash, ECDH, generateKeyPairSync, sign, type KeyObject} from 'node:crypto';
import {describe, expect, it, vi} from 'vitest';
import type {PlatformPort} from '../../../src/platform/port';
import {phoneRules} from '../../../src/features/security/rules/phone';
import {verifyRuleEdit, type RulesAuthority} from '../../../src/features/security/rules/signature';
import type {RuleChange} from '../../../src/features/security/rules/model';

const owner = '10000000-0000-4000-8000-000000000001';
const phone = '20000000-0000-4000-8000-000000000002';
const revision = 'a'.repeat(64);
const now = 1_800_000_000;
const change: RuleChange = {targetKind: 'site', target: 'https://catalogue.invalid', action: 'navigate',
  scope: 'permanent', revision, sessionId: null, decision: 'allow'};
const pair = generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
const spki = pair.publicKey.export({type: 'spki', format: 'der'});
const point = (key: KeyObject) =>
  ECDH.convertKey(key.export({type:'spki',format:'der'}).subarray(-65),'prime256v1',undefined,'hex','compressed');
const authority: RulesAuthority = {ownerId: owner, phoneId: phone, policyRevision: revision, priorDecision: 'blocked',
  defaultsRevision: 'b'.repeat(64), keyId: createHash('sha256').update(spki).digest('hex'), publicKey: point(pair.publicKey)};

function proof(target = change, from = now, to = now + 300) {
  const statement = ['org.lemma.browser.rules/policy-edit/v1', authority.keyId, authority.ownerId, authority.phoneId,
    target.revision, authority.defaultsRevision, target.targetKind, target.target, target.action, target.scope,
    authority.priorDecision, target.decision, from, to, ''].join('\n');
  const signature = sign('sha256', Buffer.from(statement,'ascii'), pair.privateKey).toString('base64');
  return {statement, signature};
}

describe('Life rule authority', () => {
  it('accepts the A9 policy edit signed by the registered key and bound to current state', async () => {
    expect(await verifyRuleEdit(proof(),change,authority,now)).toBe(true);
    const group: RuleChange = {...change,targetKind:'group',target:'commerce',scope:'session',sessionId:phone};
    expect(await verifyRuleEdit(proof(group),group,authority,now)).toBe(true);
  });

  it('rejects changed text, rotated key, invalid DER, fixed classes, expiry and reuse after revision rotation', async () => {
    const good = proof();
    const fixed: RuleChange = {...change,action:'payment'};
    const wrongKey = generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
    await expect(verifyRuleEdit({...good,statement:good.statement.replace('navigate','read')},change,authority,now)).resolves.toBe(false);
    await expect(verifyRuleEdit(good,change,{...authority,publicKey:point(wrongKey.publicKey)},now)).resolves.toBe(false);
    await expect(verifyRuleEdit(good,change,{...authority,defaultsRevision:'e'.repeat(64)},now)).resolves.toBe(false);
    await expect(verifyRuleEdit({...good,signature:Buffer.from('not-der').toString('base64')},change,authority,now)).resolves.toBe(false);
    await expect(verifyRuleEdit(proof(fixed),fixed,authority,now)).resolves.toBe(false);
    await expect(verifyRuleEdit(good,change,authority,now+300)).resolves.toBe(false);
    await expect(verifyRuleEdit(good,change,{...authority,policyRevision:'c'.repeat(64)},now)).resolves.toBe(false);
    await expect(verifyRuleEdit(proof(change,now,now+301),change,authority,now)).resolves.toBe(false);
  });

  it('loosening calls Android rulesSet and retains its exact signature but the website has no call', async () => {
    const signed = proof();
    const nativeChange = {target:'https://catalogue.invalid',actionClass:'navigate',scope:'all',decision:'allow'};
    const applied = {...nativeChange,policyEdit:{statement:signed.statement,signatureBase64:signed.signature}};
    const rulesSet = vi.fn(async () => ({ok:true,applied:1,changes:[applied]}));
    const mock = {discover:() => ({kind:'legacy-android',methods:['rulesSet']}),native:async()=>({rulesSet})} as unknown as PlatformPort;
    await expect(phoneRules(mock,false).authorize(change)).rejects.toThrow('Change this on your phone.');
    expect(rulesSet).not.toHaveBeenCalled();
    expect(await phoneRules(mock,true).authorize(change)).toEqual(signed);
    expect(rulesSet).toHaveBeenCalledExactlyOnceWith({changes:[nativeChange]});
  });
});
