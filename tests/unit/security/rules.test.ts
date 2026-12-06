// @vitest-environment node
import {createHash, ECDH, generateKeyPairSync, sign, type KeyObject} from 'node:crypto';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {authGeneration, publishAuth} from '../../../src/data/authBoundary';
import type {NativeRuleChange} from '../../../src/platform/bridge';
import type {PlatformPort} from '../../../src/platform/port';
import {phoneDecisionUnavailable, phoneRules} from '../../../src/features/security/rules/phone';
import {saveSignedRule} from '../../../src/features/security/rules/save';
import {verifyRuleEdit, type RulesAuthority} from '../../../src/features/security/rules/signature';
import type {RuleChange, RuleDecision, RuleProof, RuleSnapshot} from '../../../src/features/security/rules/model';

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

function proof(target = change, from = now, to = now + 300, prior: RuleDecision = 'blocked') {
  const statement = ['org.lemma.browser.rules/policy-edit/v1', authority.keyId, authority.ownerId, authority.phoneId,
    target.revision, authority.defaultsRevision, target.targetKind, target.target, target.action, target.scope,
    prior, target.decision, from, to, ''].join('\n');
  const signature = sign('sha256', Buffer.from(statement,'ascii'), pair.privateKey).toString('base64');
  return {statement, signature};
}

function mockPhone(targets: string[], action: RuleChange['action'], signed: RuleProof, initial: RuleDecision = 'blocked') {
  let decision = initial;
  const rulesGet = vi.fn(async () => ({ok: true, rules: targets.map(target =>
    ({target, actionClass: action, decision, source: 'site', signedHere: decision !== 'blocked'}))}));
  const rulesSet = vi.fn(async ({changes: [edit]}: {changes: NativeRuleChange[]}) => {
    if (edit.decision === decision) return {ok: true, applied: 0, changes: []};
    decision = edit.decision;
    return {ok: true, applied: 1, changes: [{...edit, policyEdit: {
      statement: signed.statement, signatureBase64: signed.signature,
    }}]};
  });
  const port = {life: {supports: () => true, rulesGet, rulesSet}} as unknown as PlatformPort;
  return {port, rulesGet, rulesSet};
}

afterEach(() => publishAuth(null));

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

  it('uses the phone-attested prior default only when Core has no override', async () => {
    const signed = proof(change, now, now + 300, 'session-only');
    await expect(verifyRuleEdit(signed, change, {...authority, priorDecision: null}, now)).resolves.toBe(true);
    await expect(verifyRuleEdit(signed, change, authority, now)).resolves.toBe(false);
  });
});

describe('Android rule submission', () => {
  it('uses the pinned A9 host key from rulesGet, with the canonical origin only in the proof', async () => {
    const pinned: RuleChange = {...change, target: 'https://example.invalid', action: 'read', scope: 'session', sessionId: phone};
    const signed = proof(pinned, now, now + 300, 'session-only');
    const native = mockPhone(['example.invalid'], pinned.action, signed, 'session-only');
    await expect(phoneRules(native.port, false).authorize(pinned)).rejects.toThrow('Change this on your phone.');
    expect(native.rulesGet).not.toHaveBeenCalled();
    expect(native.rulesSet).not.toHaveBeenCalled();
    await expect(phoneRules(native.port, true).authorize(pinned)).resolves.toEqual(signed);
    expect(native.rulesGet).toHaveBeenCalledOnce();
    expect(native.rulesSet).toHaveBeenCalledExactlyOnceWith({changes: [
      {target: 'example.invalid', actionClass: 'read', scope: 'session', decision: 'allow'},
    ]});
  });

  it.each([true, false])('restores an A9 saved rule with a separate session view (saved row visible: %s)', async visible => {
    const edit: RuleChange = {...change, target: 'https://example.invalid', action: 'read', decision: 'session-only'};
    const signed = proof(edit);
    const native = mockPhone(['example.invalid'], edit.action, signed);
    const saved = {target: 'example.invalid', actionClass: 'read', decision: 'blocked' as const, source: 'site', signedHere: false};
    native.rulesGet.mockResolvedValue({ok: true, rules: [
      {...saved, decision: 'session-only', source: 'session'}, ...(visible ? [saved] : []),
    ]});
    const rules = phoneRules(native.port, true);
    if (!visible) {
      await expect(rules.authorize(edit)).rejects.toThrow(phoneDecisionUnavailable);
      expect(native.rulesSet).not.toHaveBeenCalled();
    }
    await expect(rules.authorize(edit, 'blocked')).resolves.toEqual(signed);
    expect(native.rulesSet).toHaveBeenCalledExactlyOnceWith({changes: [
      {target: 'example.invalid', actionClass: 'read', scope: 'all', decision: 'session-only'},
    ]});
  });

  it('uses the session decision when updating the active session site rule', async () => {
    const edit: RuleChange = {...change, target: 'https://example.invalid', action: 'read', scope: 'session',
      sessionId: phone, decision: 'session-only'};
    const signed = proof(edit);
    const native = mockPhone(['example.invalid'], edit.action, signed);
    const session = {target: 'example.invalid', actionClass: 'read', decision: 'blocked' as const, source: 'session', signedHere: false};
    native.rulesGet.mockResolvedValue({ok: true, rules: [session, {...session, decision: 'allow', source: 'site'}]});
    await expect(phoneRules(native.port, true).authorize(edit)).resolves.toEqual(signed);
    expect(native.rulesSet).toHaveBeenCalledExactlyOnceWith({changes: [
      {target: 'example.invalid', actionClass: 'read', scope: 'session', decision: 'session-only'},
    ]});
  });

  it.each([
    {scope: 'permanent', nativeScope: 'all', prior: 'blocked', requested: 'allow'},
    {scope: 'session', nativeScope: 'session', prior: 'ask-every-time', requested: 'session-only'},
  ] as const)('uses the scoped Core decision for an A9 $scope group edit', async ({scope, nativeScope, prior, requested}) => {
    const edit: RuleChange = {...change, targetKind: 'group', target: '_commerce', action: 'read', scope,
      sessionId: scope === 'session' ? phone : null, decision: requested};
    const signed = proof(edit, now, now + 300, prior);
    const native = mockPhone(['_commerce'], edit.action, signed, prior);
    native.rulesGet.mockResolvedValue({ok: true, rules: [
      {target: '_commerce', actionClass: 'read', decision: 'allow', source: 'group', signedHere: true},
    ]});
    await expect(phoneRules(native.port, true).authorize(edit, prior)).resolves.toEqual(signed);
    expect(native.rulesSet).toHaveBeenCalledExactlyOnceWith({changes: [
      {target: '_commerce', actionClass: 'read', scope: nativeScope, decision: requested},
    ]});
    await expect(verifyRuleEdit(signed, edit, {...authority, priorDecision: prior}, now)).resolves.toBe(true);
  });

  it.each([
    {scope: 'permanent', nativeScope: 'all', views: 1},
    {scope: 'session', nativeScope: 'session', views: 2},
  ] as const)('uses an agreed native prior for an unset $scope group rule', async ({scope, nativeScope, views}) => {
    const edit: RuleChange = {...change, targetKind: 'group', target: '_commerce', action: 'read', scope,
      sessionId: scope === 'session' ? phone : null};
    const signed = proof(edit);
    const native = mockPhone(['_commerce'], edit.action, signed);
    native.rulesGet.mockResolvedValue({ok: true, rules: Array.from({length: views}, (_, index) =>
      ({target: '_commerce', actionClass: 'read', decision: 'blocked' as const, source: 'group', signedHere: index > 0}))});
    await expect(phoneRules(native.port, true).authorize(edit, null)).resolves.toEqual(signed);
    expect(native.rulesSet).toHaveBeenCalledExactlyOnceWith({changes: [
      {target: '_commerce', actionClass: 'read', scope: nativeScope, decision: 'allow'},
    ]});
    await expect(verifyRuleEdit(signed, edit, {...authority, priorDecision: null}, now)).resolves.toBe(true);
  });

  it.each([
    {label: 'conflicting decisions', nativeDecisions: ['blocked', 'ask-every-time']},
    {label: 'an invalid decision', nativeDecisions: ['unknown']},
    {label: 'an equal decision', nativeDecisions: ['allow']},
  ])('refuses $label for an unset group rule before any native write', async ({nativeDecisions}) => {
    const edit: RuleChange = {...change, targetKind: 'group', target: '_commerce', action: 'read'};
    const native = mockPhone(['_commerce'], edit.action, proof(edit));
    native.rulesGet.mockResolvedValue({ok: true, rules: nativeDecisions.map(decision =>
      ({target: '_commerce', actionClass: 'read', decision: decision as RuleDecision, source: 'group', signedHere: false}))});
    await expect(phoneRules(native.port, true).authorize(edit, null)).rejects.toThrow(phoneDecisionUnavailable);
    expect(native.rulesSet).not.toHaveBeenCalled();
  });

  it.each([
    {kind: 'site', target: 'https://catalogue.invalid', keys: ['https://catalogue.invalid'], expected: 'https://catalogue.invalid'},
    {kind: 'site', target: 'https://catalogue.invalid:8443', keys: ['catalogue.invalid', 'catalogue.invalid:8443'], expected: 'catalogue.invalid:8443'},
    {kind: 'group', target: '_commerce', keys: ['commerce', '_commerce'], expected: '_commerce'},
  ] as const)('preserves the exact key for $target', async ({kind, target, keys, expected}) => {
    const edit: RuleChange = {...change, targetKind: kind, target};
    const signed = proof(edit);
    const native = mockPhone([...keys], edit.action, signed);
    await expect(phoneRules(native.port, true).authorize(edit, 'blocked')).resolves.toEqual(signed);
    expect(native.rulesSet).toHaveBeenCalledExactlyOnceWith({changes: [
      {target: expected, actionClass: edit.action, scope: 'all', decision: edit.decision},
    ]});
  });

  it.each([{keys: ['https://catalogue.invalid', 'catalogue.invalid']}, {keys: ['catalogue.invalid:8443']}])(
    'does not guess a native key from $keys', async ({keys}) => {
      const native = mockPhone(keys, change.action, proof());
      await expect(phoneRules(native.port, true).authorize(change)).rejects.toThrow('The phone could not match this rule.');
      expect(native.rulesSet).not.toHaveBeenCalled();
    },
  );

  it('leaves a native default untouched when the selected choice would tighten it without a proof', async () => {
    const edit: RuleChange = {...change, decision: 'ask-every-time'};
    const native = mockPhone(['catalogue.invalid'], edit.action, proof(edit), 'session-only');
    await expect(phoneRules(native.port, true).authorize(edit)).rejects.toThrow(phoneDecisionUnavailable);
    expect(native.rulesSet).not.toHaveBeenCalled();
  });

  it('retries delivery of the exact proof after the native rule was committed', async () => {
    publishAuth({id: owner});
    const issued = Math.floor(Date.now() / 1000);
    const signed = proof(change, issued, issued + 300);
    const native = mockPhone(['catalogue.invalid'], change.action, signed);
    const upload = vi.fn().mockRejectedValueOnce(new Error('HTTP connection was lost')).mockResolvedValueOnce(true);
    const refresh = async (): Promise<RuleSnapshot> => ({
      revision, defaultsRevision: authority.defaultsRevision, sessionId: null, sessionRevision: null, targets: [],
    });
    const attempt = {owner, generation: authGeneration(), change, authorize: phoneRules(native.port, true).authorize, upload, refresh};
    await expect(saveSignedRule(attempt)).rejects.toThrow('The rule change could not be verified.');
    await expect(saveSignedRule(attempt)).resolves.toBeUndefined();
    expect(native.rulesSet).toHaveBeenCalledOnce();
    expect(upload.mock.calls).toEqual([[signed], [signed]]);
  });

  it('reconciles a lost success only with the exact proof in the refreshed rule', async () => {
    publishAuth({id: owner});
    const issued = Math.floor(Date.now() / 1000);
    const signed = proof(change, issued, issued + 300);
    const native = mockPhone(['catalogue.invalid'], change.action, signed);
    const upload = vi.fn().mockRejectedValue(new Error('Success reply was lost'));
    const refresh = async (): Promise<RuleSnapshot> => ({
      revision: 'c'.repeat(64), defaultsRevision: authority.defaultsRevision, sessionId: null, sessionRevision: null,
      targets: [{kind: 'site', target: change.target, label: 'Catalogue', session: [], permanent: [{
        action: change.action, decision: change.decision, unsigned: false,
        policyEdit: {statement: signed.statement, signatureBase64: signed.signature},
      }]}],
    });
    await expect(saveSignedRule({owner, generation: authGeneration(), change,
      authorize: phoneRules(native.port, true).authorize, upload, refresh})).resolves.toBeUndefined();
    expect(native.rulesSet).toHaveBeenCalledOnce();
    expect(upload).toHaveBeenCalledExactlyOnceWith(signed);
  });

  it('drops a retained proof after an account change', async () => {
    publishAuth({id: owner});
    const issued = Math.floor(Date.now() / 1000);
    const signed = proof(change, issued, issued + 300);
    const native = mockPhone(['catalogue.invalid'], change.action, signed);
    const upload = vi.fn().mockResolvedValue(false);
    const refresh = async (): Promise<RuleSnapshot> => ({
      revision, defaultsRevision: authority.defaultsRevision, sessionId: null, sessionRevision: null, targets: [],
    });
    const attempt = {owner, generation: authGeneration(), change, authorize: phoneRules(native.port, true).authorize, upload, refresh};
    await expect(saveSignedRule(attempt)).rejects.toThrow('The rule change could not be verified.');
    publishAuth({id: 'different-owner'});
    await expect(saveSignedRule(attempt)).rejects.toThrow('The signed-in account changed.');
    publishAuth({id: owner});
    await expect(saveSignedRule({...attempt, generation: authGeneration()})).rejects.toThrow(phoneDecisionUnavailable);
    expect(upload).toHaveBeenCalledExactlyOnceWith(signed);
  });
});
