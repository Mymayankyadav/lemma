// @vitest-environment node
import {createHash, ECDH, generateKeyPairSync, sign, type KeyObject} from 'node:crypto';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {authGeneration, publishAuth} from '../../../src/data/authBoundary';
import type {NativeBrowserSession, NativeBrowserSessionsResult, NativeRuleChange} from '../../../src/platform/bridge';
import type {PlatformPort} from '../../../src/platform/port';
import {phoneDecisionUnavailable, phoneRules, phoneSessionUnavailable} from '../../../src/features/security/rules/phone';
import {saveSignedRule} from '../../../src/features/security/rules/save';
import {verifyRuleEdit, type RulesAuthority} from '../../../src/features/security/rules/signature';
import {loosens, type RuleChange, type RuleDecision, type RuleProof, type RuleSnapshot} from '../../../src/features/security/rules/model';

const owner = '10000000-0000-4000-8000-000000000001';
const phone = '20000000-0000-4000-8000-000000000002';
const revision = 'a'.repeat(64);
const now = 1_800_000_000;
const noReceipt = async () => false;
const change: RuleChange = {targetKind: 'site', target: 'https://catalogue.invalid', action: 'navigate',
  scope: 'permanent', revision, sessionId: null, decision: 'allow'};
const pair = generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
const spki = pair.publicKey.export({type: 'spki', format: 'der'});
const point = (key: KeyObject) =>
  ECDH.convertKey(key.export({type:'spki',format:'der'}).subarray(-65),'prime256v1',undefined,'hex','compressed');
const authority: RulesAuthority = {ownerId: owner, phoneId: phone, editRevision: revision, priorDecision: 'blocked',
  defaultsRevision: 'b'.repeat(64), keyId: createHash('sha256').update(spki).digest('hex'), publicKey: point(pair.publicKey),
  phoneRevisionAccepted: false, proofNotBefore: 0};

function proof(target = change, from = now, to = now + 300, prior: RuleDecision = 'blocked', phoneRevision = target.revision) {
  const statement = ['org.lemma.browser.rules/policy-edit/v1', authority.keyId, authority.ownerId, authority.phoneId,
    phoneRevision, authority.defaultsRevision, target.targetKind, target.target, target.action, target.scope,
    prior, target.decision, from, to, ''].join('\n');
  const signature = sign('sha256', Buffer.from(statement,'ascii'), pair.privateKey).toString('base64');
  return {statement, signature};
}

function browserSession(overrides: Partial<NativeBrowserSession> = {}): NativeBrowserSession {
  return {id: phone, kind: 'watch', state: 'active', task: 'Read the sample',
    endsAt: new Date(Date.now() + 60_000).toISOString(), ...overrides};
}

function mockPhone(targets: string[], action: RuleChange['action'], signed: RuleProof | null, initial: RuleDecision = 'blocked') {
  let decision = initial;
  const supports = vi.fn<PlatformPort['life']['supports']>(() => true);
  const browserSessions = vi.fn<() => Promise<NativeBrowserSessionsResult>>(async () => ({ok: true, sessions: [browserSession()]}));
  const rulesGet = vi.fn(async () => ({ok: true, rules: targets.map(target =>
    ({target, actionClass: action, decision, source: 'site', signedHere: decision !== 'blocked'}))}));
  const rulesSet = vi.fn(async ({changes: [edit]}: {changes: NativeRuleChange[]}) => {
    if (edit.decision === decision) return {ok: true, applied: 0, changes: []};
    decision = edit.decision;
    return {ok: true, applied: 1, changes: [{...edit, ...(signed ? {policyEdit: {
      statement: signed.statement, signatureBase64: signed.signature,
    }} : {})}]};
  });
  const port = {life: {supports, browserSessions, rulesGet, rulesSet}} as unknown as PlatformPort;
  return {port, supports, browserSessions, rulesGet, rulesSet};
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
    await expect(verifyRuleEdit(good,change,{...authority,editRevision:'c'.repeat(64)},now)).resolves.toBe(false);
    await expect(verifyRuleEdit(proof(change,now,now+301),change,authority,now)).resolves.toBe(false);
  });

  it('uses the phone-attested prior default only when Core has no override', async () => {
    const signed = proof(change, now, now + 300, 'session-only');
    await expect(verifyRuleEdit(signed, change, {...authority, priorDecision: null}, now)).resolves.toBe(true);
    await expect(verifyRuleEdit(signed, change, authority, now)).resolves.toBe(false);
  });

  it('accepts the two unordered A9 revisions and refuses both once consumed', async () => {
    const first: RuleChange = {...change, decision: 'session-only'};
    const second: RuleChange = {...change, action: 'read', revision: 'c'.repeat(64)};
    const firstProof = proof(first, now, now + 300, 'blocked', 'a'.repeat(64));
    const secondProof = proof(second, now, now + 300, 'blocked', '5'.padStart(64, '0'));
    await expect(verifyRuleEdit(firstProof, first, authority, now)).resolves.toBe(true);
    await expect(verifyRuleEdit(secondProof, second, {...authority, editRevision: second.revision}, now)).resolves.toBe(true);

    const editRevision = 'd'.repeat(64);
    const consumed = {...authority, editRevision, phoneRevisionAccepted: true};
    await expect(verifyRuleEdit(firstProof, {...first, revision: editRevision}, consumed, now)).resolves.toBe(false);
    await expect(verifyRuleEdit(secondProof, {...second, revision: editRevision}, consumed, now)).resolves.toBe(false);
  });

  it('verifies saved and session proofs signed from the same active phone context', async () => {
    const sessionId = '30000000-0000-4000-8000-000000000003';
    const activeRevision = createHash('sha256').update([revision, sessionId, phone].join(':')).digest('hex');
    const activeAuthority = {...authority, editRevision: activeRevision};
    const saved: RuleChange = {...change, revision: activeRevision};
    const scoped: RuleChange = {...saved, scope: 'session', sessionId};
    const savedProof = proof(saved);
    const sessionProof = proof(scoped);
    await expect(verifyRuleEdit(savedProof, saved, activeAuthority, now)).resolves.toBe(true);
    await expect(verifyRuleEdit(sessionProof, scoped, activeAuthority, now)).resolves.toBe(true);
    await expect(verifyRuleEdit(savedProof, scoped, activeAuthority, now)).resolves.toBe(false);

    const nextSessionId = '30000000-0000-4000-8000-000000000004';
    const nextRevision = createHash('sha256').update([revision, nextSessionId, phone].join(':')).digest('hex');
    const nextAuthority = {...activeAuthority, editRevision: nextRevision, proofNotBefore: now + 1};
    await expect(verifyRuleEdit(savedProof, {...saved, revision: nextRevision}, nextAuthority, now + 1)).resolves.toBe(false);
    await expect(verifyRuleEdit(sessionProof, {...scoped, revision: nextRevision, sessionId: nextSessionId}, nextAuthority, now + 1)).resolves.toBe(false);
  });

  it('requires a new signed group approval after the policy changes', async () => {
    const group: RuleChange = {...change, targetKind: 'group', target: 'commerce'};
    const phoneRevision = '2'.padStart(64, '0');
    const pending = proof(group, now, now + 300, 'blocked', phoneRevision);
    await expect(verifyRuleEdit(pending, group, authority, now)).resolves.toBe(true);

    const refreshed = {...group, revision: 'c'.repeat(64)};
    const refreshedAuthority = {...authority, editRevision: refreshed.revision, proofNotBefore: now + 1};
    await expect(verifyRuleEdit(pending, refreshed, refreshedAuthority, now + 1)).resolves.toBe(false);
    await expect(verifyRuleEdit(proof(refreshed, now + 1, now + 300, 'blocked', '3'.padStart(64, '0')),
      refreshed, refreshedAuthority, now + 1)).resolves.toBe(true);
  });
});

describe('Android rule submission', () => {
  it.each([
    {clocks: 'synchronized', serverMs: 420, transitMs: 0, phoneSkewMs: 0, expectedWaitMs: 580},
    {clocks: 'phone 200 ms behind', serverMs: 80, transitMs: 20, phoneSkewMs: -200, expectedWaitMs: 1100},
    {clocks: 'phone 200 ms ahead', serverMs: 700, transitMs: 20, phoneSkewMs: 200, expectedWaitMs: 300},
  ])('signs at an eligible whole second after a Core policy change ($clocks)', async ({
    serverMs, transitMs, phoneSkewMs, expectedWaitMs,
  }) => {
    vi.useFakeTimers();
    try {
      publishAuth({id: owner});
      const snapshotReceivedAt = now * 1000 + serverMs + transitMs + phoneSkewMs;
      vi.setSystemTime(snapshotReceivedAt);
      const current = {...authority, proofNotBefore: now + 1};
      const authorize = vi.fn(async () => {
        const issued = Math.floor(Date.now() / 1000);
        return proof(change, issued, issued + 300);
      });
      const upload = vi.fn((candidate: RuleProof) => {
        const serverSecond = Math.floor((Date.now() - phoneSkewMs) / 1000);
        return verifyRuleEdit(candidate, change, current, serverSecond);
      });
      const signingWindow = {notBefore: current.proofNotBefore, serverTimeMs: now * 1000 + serverMs};
      const attempt = {owner, generation: authGeneration(), change, snapshotReceivedAt, signingWindow, authorize,
        upload, confirm: noReceipt, refresh: vi.fn<() => Promise<RuleSnapshot>>()};
      const saved = saveSignedRule(attempt).then(() => true, () => false);
      await vi.advanceTimersByTimeAsync(expectedWaitMs - 1);
      expect(authorize).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await expect(saved).resolves.toBe(true);
      expect(authorize).toHaveBeenCalledOnce();
      expect(upload).toHaveBeenCalledOnce();
      expect(attempt.refresh).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('holds the signed proof if phone confirmation crosses into a second the database has yet to reach', async () => {
    vi.useFakeTimers();
    try {
      publishAuth({id: owner});
      const serverTimeMs = now * 1000 + 700;
      const phoneSkewMs = 200;
      const deliveryMs = 20;
      const snapshotReceivedAt = serverTimeMs + deliveryMs + phoneSkewMs;
      vi.setSystemTime(snapshotReceivedAt);
      const signingWindow = {notBefore: now + 1, serverTimeMs};
      const authorize = vi.fn(async () => {
        await new Promise(resolve => setTimeout(resolve, 900));
        const issued = Math.floor(Date.now() / 1000);
        return proof(change, issued, issued + 300);
      });
      const upload = vi.fn(async (candidate: RuleProof) => {
        await new Promise(resolve => setTimeout(resolve, deliveryMs));
        return verifyRuleEdit(candidate, change, {...authority, proofNotBefore: signingWindow.notBefore},
          Math.floor((Date.now() - phoneSkewMs) / 1000));
      });
      const attempt = {owner, generation: authGeneration(), change, snapshotReceivedAt, signingWindow,
        authorize, upload, confirm: noReceipt, refresh: vi.fn<() => Promise<RuleSnapshot>>()};
      const saved = saveSignedRule(attempt).then(() => true, () => false);
      await vi.advanceTimersByTimeAsync(1200);
      expect(authorize).toHaveBeenCalledOnce();
      expect(upload).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(120);
      await expect(saved).resolves.toBe(true);
      expect(upload).toHaveBeenCalledOnce();
      expect(attempt.refresh).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels before asking the phone to sign if the owner changes during that second', async () => {
    vi.useFakeTimers();
    try {
      publishAuth({id: owner});
      const snapshotReceivedAt = now * 1000 + 950;
      vi.setSystemTime(snapshotReceivedAt);
      const authorize = vi.fn(async () => proof());
      const attempt = {owner, generation: authGeneration(), change, snapshotReceivedAt, authorize,
        signingWindow: {notBefore: now + 1, serverTimeMs: snapshotReceivedAt},
        upload: noReceipt, confirm: noReceipt, refresh: vi.fn<() => Promise<RuleSnapshot>>()};
      const outcome = expect(saveSignedRule(attempt)).rejects.toThrow('The signed-in account changed.');
      publishAuth({id: 'different-owner'});
      await vi.advanceTimersByTimeAsync(50);
      await outcome;
      expect(authorize).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses the pinned A9 host key from rulesGet, with the canonical origin only in the proof', async () => {
    const pinned: RuleChange = {...change, target: 'https://example.invalid', action: 'read', scope: 'session', sessionId: phone};
    const signed = proof(pinned, now, now + 300, 'session-only');
    const native = mockPhone(['example.invalid'], pinned.action, signed, 'session-only');
    await expect(phoneRules(native.port, false).authorize(pinned)).rejects.toThrow('Change this on your phone.');
    expect(native.rulesGet).not.toHaveBeenCalled();
    expect(native.rulesSet).not.toHaveBeenCalled();
    await expect(phoneRules(native.port, true).authorize(pinned)).resolves.toEqual(signed);
    expect(native.rulesGet).toHaveBeenCalledOnce();
    expect(native.browserSessions).toHaveBeenCalledTimes(2);
    expect(native.browserSessions.mock.invocationCallOrder[0]).toBeGreaterThan(native.rulesGet.mock.invocationCallOrder[0]);
    expect(native.browserSessions.mock.invocationCallOrder[0]).toBeLessThan(native.rulesSet.mock.invocationCallOrder[0]);
    expect(native.browserSessions.mock.invocationCallOrder[1]).toBeGreaterThan(native.rulesSet.mock.invocationCallOrder[0]);
    expect(native.rulesSet).toHaveBeenCalledExactlyOnceWith({changes: [
      {target: 'example.invalid', actionClass: 'read', scope: 'session', decision: 'allow'},
    ]});
  });

  it('refuses a session change observed after the native edit and does not acknowledge its revision', async () => {
    const edit: RuleChange = {...change, scope: 'session', sessionId: phone, decision: 'ask-every-time'};
    const native = mockPhone(['catalogue.invalid'], edit.action, null, 'allow');
    native.browserSessions.mockResolvedValueOnce({ok: true, sessions: [browserSession()]})
      .mockResolvedValueOnce({ok: true, sessions: [browserSession({id: owner})]});
    const recordRevision = vi.fn();
    await expect(phoneRules(native.port, true).authorize(edit, null, recordRevision)).rejects.toThrow(phoneSessionUnavailable);
    expect(native.rulesSet).toHaveBeenCalledOnce();
    expect(recordRevision).not.toHaveBeenCalled();
  });

  it('reports a revision published by a phone-only tightening', async () => {
    const edit: RuleChange = {...change, decision: 'ask-every-time'};
    const native = mockPhone(['catalogue.invalid'], edit.action, null, 'allow');
    const phoneRevision = '4'.padStart(64, '0');
    native.rulesSet.mockImplementationOnce(async ({changes}) => ({ok: true, applied: 1, changes,
      phoneId: phone, policyRevision: phoneRevision}));
    const recordRevision = vi.fn();
    await expect(phoneRules(native.port, true).authorize(edit, null, recordRevision)).resolves.toBeNull();
    expect(recordRevision).toHaveBeenCalledExactlyOnceWith(phone, phoneRevision);
  });

  it('keeps an A9 tightening revision local and accepts the next signed loosening only once', async () => {
    publishAuth({id: owner});
    const issued = Math.floor(Date.now() / 1000);
    const tightening: RuleChange = {...change, decision: 'ask-every-time'};
    const signed = proof(change, issued, issued + 300, tightening.decision, '5'.padStart(64, '0'));
    const native = mockPhone(['catalogue.invalid'], change.action, null, 'allow');
    let nativeDecision: RuleDecision = 'allow';
    native.rulesGet.mockImplementation(async () => ({ok: true, rules: [
      {target: 'catalogue.invalid', actionClass: change.action, decision: nativeDecision, source: 'site', signedHere: true},
    ]}));
    native.rulesSet.mockImplementation(async ({changes: [edit]}) => {
      const prior = nativeDecision;
      nativeDecision = edit.decision;
      if (!loosens(prior, edit.decision)) return {ok: true, applied: 1, changes: [edit]};
      return {ok: true, applied: 1, changes: [{...edit, policyEdit: {
        statement: signed.statement, signatureBase64: signed.signature,
      }}]};
    });
    const accepted = new Set<string>();
    const upload = vi.fn(async (candidate: RuleProof) => {
      const [,key,,,phoneRevision] = candidate.statement.split('\n', 5);
      const receipt = key + ':' + phoneRevision;
      const verified = await verifyRuleEdit(candidate, change, {...authority, priorDecision: null,
        phoneRevisionAccepted: accepted.has(receipt)}, issued);
      if (verified) accepted.add(receipt);
      return verified;
    });
    const recordRevision = vi.fn();
    const confirm = vi.fn(noReceipt);
    const refresh = vi.fn<() => Promise<RuleSnapshot>>();
    const attempt = {owner, generation: authGeneration(), change,
      authorize: (candidate: RuleChange) => phoneRules(native.port, true).authorize(candidate, null, recordRevision),
      upload, confirm, refresh};

    await expect(saveSignedRule({...attempt, change: tightening})).resolves.toBe('phone');
    await expect(native.rulesSet.mock.results[0].value).resolves.toStrictEqual({ok: true, applied: 1, changes: [
      {target: 'catalogue.invalid', actionClass: change.action, scope: 'all', decision: tightening.decision},
    ]});
    expect(nativeDecision).toBe('ask-every-time');
    expect(recordRevision).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();

    await expect(saveSignedRule(attempt)).resolves.toBeUndefined();
    expect(nativeDecision).toBe('allow');
    expect(native.rulesSet).toHaveBeenCalledTimes(2);
    expect(upload).toHaveBeenCalledExactlyOnceWith(signed);
    expect(recordRevision).not.toHaveBeenCalled();
    await expect(upload(signed)).resolves.toBe(false);
    expect(accepted.size).toBe(1);
  });

  it.each([
    {label: 'another open session', result: {ok: true, sessions: [browserSession({id: 'other-session'})]}},
    {label: 'multiple open sessions', result: {ok: true, sessions: [browserSession(), browserSession({id: 'other-session'})]}},
    {label: 'an ended match', result: {ok: true, sessions: [browserSession({state: 'ended'})]}},
    {label: 'an expired match', result: {ok: true, sessions: [browserSession({endsAt: new Date(0).toISOString()})]}},
    {label: 'an unsupported session query', result: {ok: false, error: 'unsupported'}},
  ] satisfies {label: string; result: NativeBrowserSessionsResult}[])('refuses $label before changing a native session rule', async ({result}) => {
    const edit: RuleChange = {...change, scope: 'session', sessionId: phone, decision: 'ask-every-time'};
    const native = mockPhone(['catalogue.invalid'], edit.action, null, 'session-only');
    native.browserSessions.mockResolvedValueOnce(result);
    await expect(phoneRules(native.port, true).authorize(edit)).rejects.toThrow(phoneSessionUnavailable);
    expect(native.browserSessions).toHaveBeenCalledOnce();
    expect(native.rulesSet).not.toHaveBeenCalled();
  });

  it('does not offer or submit session edits without the native session method', async () => {
    const edit: RuleChange = {...change, scope: 'session', sessionId: phone};
    const native = mockPhone(['catalogue.invalid'], edit.action, proof(edit));
    native.supports.mockImplementation(method => method !== 'browserSessions');
    const rules = phoneRules(native.port, true);
    expect(rules.available('permanent')).toBe(true);
    expect(rules.available('session')).toBe(false);
    await expect(rules.authorize(edit)).rejects.toThrow(phoneSessionUnavailable);
    expect(native.browserSessions).not.toHaveBeenCalled();
    expect(native.rulesSet).not.toHaveBeenCalled();
  });

  it('checks the owner again before a native write after reading session identity', async () => {
    publishAuth({id: owner});
    const edit: RuleChange = {...change, scope: 'session', sessionId: phone};
    const native = mockPhone(['catalogue.invalid'], edit.action, proof(edit));
    native.browserSessions.mockImplementationOnce(async () => {
      publishAuth({id: 'different-owner'});
      return {ok: true, sessions: [browserSession()]};
    });
    await expect(phoneRules(native.port, true).authorize(edit)).rejects.toThrow('The signed-in account changed.');
    expect(native.rulesSet).not.toHaveBeenCalled();
  });

  it.each([true, false])('restores an A9 saved rule with a separate session view (saved row visible: %s)', async visible => {
    const edit: RuleChange = {...change, target: 'https://example.invalid', action: 'read', decision: 'session-only'};
    const signed = proof(edit);
    const native = mockPhone(['example.invalid'], edit.action, signed);
    const saved = {target: 'example.invalid', actionClass: 'read', decision: 'blocked' as const, source: 'site', signedHere: false};
    native.rulesGet.mockResolvedValue({ok: true, rules: [
      {...saved, decision: 'session-only', source: 'session'}, ...(visible ? [saved] : []),
    ]});
    await expect(phoneRules(native.port, true).authorize(edit, 'blocked')).resolves.toEqual(signed);
    expect(native.browserSessions).not.toHaveBeenCalled();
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
    await expect(phoneRules(native.port, true).authorize(edit, 'blocked')).resolves.toEqual(signed);
    expect(native.rulesSet).toHaveBeenCalledExactlyOnceWith({changes: [
      {target: 'example.invalid', actionClass: 'read', scope: 'session', decision: 'session-only'},
    ]});
  });

  it.each([
    {scope: 'session', nativeScope: 'session', scopedPrior: 'ask-every-time', effectivePrior: 'blocked'},
    {scope: 'permanent', nativeScope: 'all', scopedPrior: 'session-only', effectivePrior: 'ask-every-time'},
  ] as const)('verifies the signed $scope edit against its exact prior under a stricter effective choice',
    async ({scope, nativeScope, scopedPrior, effectivePrior}) => {
      publishAuth({id: owner});
      const edit: RuleChange = {...change, scope, sessionId: scope === 'session' ? phone : null};
      const issued = Math.floor(Date.now() / 1000);
      const native = mockPhone(['catalogue.invalid'], edit.action, null, scopedPrior);
      let nativePrior: RuleDecision = scopedPrior;
      native.rulesGet.mockResolvedValue({ok: true, rules: [
        {target: 'catalogue.invalid', actionClass: edit.action, decision: nativePrior,
          source: scope === 'session' ? 'session' : 'site', signedHere: true},
      ]});
      native.rulesSet.mockImplementation(async ({changes: [request]}) => {
        if (!loosens(nativePrior, request.decision)) return {ok: true, applied: 0, changes: []};
        const signed = proof(edit, issued, issued + 300, nativePrior);
        nativePrior = request.decision;
        return {ok: true, applied: 1, changes: [{...request, policyEdit: {
          statement: signed.statement, signatureBase64: signed.signature,
        }}]};
      });
      const scopedAuthority = {...authority, priorDecision: scopedPrior};
      const upload = vi.fn(async (signed: RuleProof) => verifyRuleEdit(signed, edit, scopedAuthority, issued));
      await expect(saveSignedRule({owner, generation: authGeneration(), change: edit,
        authorize: candidate => phoneRules(native.port, true).authorize(candidate, scopedPrior),
        upload, confirm: noReceipt, refresh: vi.fn<() => Promise<RuleSnapshot>>(),
      })).resolves.toBeUndefined();
      expect(nativePrior).toBe('allow');
      expect(native.rulesSet).toHaveBeenCalledExactlyOnceWith({changes: [
        {target: 'catalogue.invalid', actionClass: 'navigate', scope: nativeScope, decision: 'allow'},
      ]});
      await expect(verifyRuleEdit(upload.mock.calls[0][0], edit, {...authority, priorDecision: effectivePrior}, issued)).resolves.toBe(false);
      await expect(verifyRuleEdit(proof(edit, issued, issued + 300, effectivePrior), edit, scopedAuthority, issued)).resolves.toBe(false);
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
    {scope: 'permanent', nativeScope: 'all'},
    {scope: 'session', nativeScope: 'session'},
  ] as const)('accepts an exact A9 proof for an unset $scope group through conflicting display rows', async ({scope, nativeScope}) => {
    const edit: RuleChange = {...change, targetKind: 'group', target: '_commerce', action: 'read', scope,
      sessionId: scope === 'session' ? phone : null};
    const signed = proof(edit);
    const native = mockPhone(['_commerce'], edit.action, signed);
    native.rulesGet.mockResolvedValue({ok: true, rules: [
      {target: '_commerce', actionClass: 'read', decision: 'blocked', source: 'group', signedHere: false},
      {target: '_commerce', actionClass: 'read', decision: 'allow', source: 'group', signedHere: true},
    ]});
    await expect(phoneRules(native.port, true).authorize(edit, null)).resolves.toEqual(signed);
    expect(native.rulesSet).toHaveBeenCalledExactlyOnceWith({changes: [
      {target: '_commerce', actionClass: 'read', scope: nativeScope, decision: 'allow'},
    ]});
    await expect(verifyRuleEdit(signed, edit, {...authority, priorDecision: null}, now)).resolves.toBe(true);
  });

  it('refuses a known-Core loosening when the phone already shows the requested scoped decision', async () => {
    const native = mockPhone(['catalogue.invalid'], change.action, proof(), 'allow');
    await expect(phoneRules(native.port, true).authorize(change, 'blocked')).rejects.toThrow(phoneDecisionUnavailable);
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

  it('tightens an unset Core rule on the phone without attempting any Core write', async () => {
    publishAuth({id: owner});
    const edit: RuleChange = {...change, target: 'https://example.invalid', action: 'read', scope: 'session',
      sessionId: phone, decision: 'ask-every-time'};
    const native = mockPhone(['example.invalid'], edit.action, null, 'session-only');
    native.rulesGet.mockResolvedValue({ok: true, rules: [
      {target: 'example.invalid', actionClass: 'read', decision: 'session-only', source: 'session', signedHere: false},
    ]});
    const upload = vi.fn(async () => true);
    const confirm = vi.fn(noReceipt);
    const refresh = vi.fn<() => Promise<RuleSnapshot>>();
    await expect(saveSignedRule({owner, generation: authGeneration(), change: edit,
      authorize: phoneRules(native.port, true).authorize, upload, confirm, refresh})).resolves.toBe('phone');
    expect(native.rulesSet).toHaveBeenCalledExactlyOnceWith({changes: [
      {target: 'example.invalid', actionClass: 'read', scope: 'session', decision: 'ask-every-time'},
    ]});
    expect(upload).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('requires a proof for a loosening against an explicit Core prior', async () => {
    const native = mockPhone(['catalogue.invalid'], change.action, null);
    await expect(phoneRules(native.port, true).authorize(change, 'blocked')).rejects.toThrow('The phone did not authorize this change.');
    expect(native.rulesSet).toHaveBeenCalledOnce();
  });

  it.each([
    {label: 'another scope', edit: {scope: 'session'}},
    {label: 'another target', edit: {target: 'other.invalid'}},
    {label: 'another action', edit: {actionClass: 'read'}},
    {label: 'another decision', edit: {decision: 'blocked'}},
    {label: 'an empty proof', edit: {policyEdit: {statement: '', signatureBase64: ''}}},
    {label: 'a session exception without its proof', edit: {sessionException: {expiresAt: now + 300}}},
  ] as const)('refuses a phone-only receipt with $label', async ({edit}) => {
    const native = mockPhone(['catalogue.invalid'], change.action, null);
    native.rulesSet.mockImplementationOnce(async ({changes: [requested]}) => ({ok: true, applied: 1,
      changes: [{...requested, ...edit}]}));
    await expect(phoneRules(native.port, true).authorize(change)).rejects.toThrow('The phone did not authorize this change.');
  });

  it('confirms an existing exact native choice for an unset Core rule without a Core write', async () => {
    publishAuth({id: owner});
    const edit: RuleChange = {...change, decision: 'ask-every-time'};
    const native = mockPhone(['catalogue.invalid'], edit.action, null, 'ask-every-time');
    const upload = vi.fn(async () => true);
    const confirm = vi.fn(noReceipt);
    const refresh = vi.fn<() => Promise<RuleSnapshot>>();
    await expect(saveSignedRule({owner, generation: authGeneration(), change: edit,
      authorize: phoneRules(native.port, true).authorize, upload, confirm, refresh})).resolves.toBe('phone');
    expect(native.rulesSet).toHaveBeenCalledExactlyOnceWith({changes: [
      {target: 'catalogue.invalid', actionClass: edit.action, scope: 'all', decision: 'ask-every-time'},
    ]});
    await expect(native.rulesSet.mock.results[0].value).resolves.toEqual({ok: true, applied: 0, changes: []});
    expect(upload).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it.each([
    {label: 'a failed reply', result: {ok: false, applied: 0, changes: []}},
    {label: 'a missing applied row', result: {ok: true, applied: 1, changes: []}},
    {label: 'a returned row despite an applied count of zero', result: {ok: true, applied: 0,
      changes: [{target: 'catalogue.invalid', actionClass: 'navigate', scope: 'all', decision: 'allow'}]}},
    {label: 'an extra proof field', result: {ok: true, applied: 0, changes: [], policyEdit: null}},
    {label: 'a malformed changes field', result: {ok: true, applied: 0, changes: null}},
  ])('rejects $label as confirmation of an existing phone choice', async ({result}) => {
    const native = mockPhone(['catalogue.invalid'], change.action, null, 'allow');
    native.rulesSet.mockResolvedValueOnce(result as Awaited<ReturnType<typeof native.rulesSet>>);
    await expect(phoneRules(native.port, true).authorize(change)).rejects.toThrow('The phone did not authorize this change.');
  });

  it('requires a proof when the phone already has the looser choice and Core has an explicit prior', async () => {
    const edit: RuleChange = {...change, decision: 'ask-every-time'};
    const native = mockPhone(['catalogue.invalid'], edit.action, null, 'ask-every-time');
    native.rulesGet.mockResolvedValueOnce({ok: true, rules: [
      {target: 'catalogue.invalid', actionClass: edit.action, decision: 'ask-every-time', source: 'session', signedHere: true},
    ]});
    await expect(phoneRules(native.port, true).authorize(edit, 'blocked')).rejects.toThrow('The phone did not authorize this change.');
    expect(native.rulesSet).toHaveBeenCalledOnce();
  });

  it('rejects a phone-only receipt after the signed-in account changes', async () => {
    publishAuth({id: owner});
    const edit: RuleChange = {...change, decision: 'ask-every-time'};
    const native = mockPhone(['catalogue.invalid'], edit.action, null, 'session-only');
    native.rulesSet.mockImplementationOnce(async ({changes}) => {
      publishAuth({id: 'different-owner'});
      return {ok: true, applied: 1, changes};
    });
    await expect(phoneRules(native.port, true).authorize(edit)).rejects.toThrow('The signed-in account changed.');
    expect(native.rulesSet).toHaveBeenCalledOnce();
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
    const attempt = {owner, generation: authGeneration(), change, authorize: phoneRules(native.port, true).authorize,
      upload, confirm: noReceipt, refresh};
    await expect(saveSignedRule(attempt)).rejects.toThrow('The rule change could not be verified.');
    await expect(saveSignedRule(attempt)).resolves.toBeUndefined();
    expect(native.rulesSet).toHaveBeenCalledOnce();
    expect(upload.mock.calls).toEqual([[signed], [signed]]);
  });

  it('discards a retained Allow proof after an intervening phone-only tightening', async () => {
    publishAuth({id: owner});
    const issued = Math.floor(Date.now() / 1000);
    // These synthetic proofs share one revision so this test isolates cache invalidation.
    const first = proof(change, issued, issued + 300);
    const fresh = proof(change, issued, issued + 300, 'ask-every-time');
    const native = mockPhone(['catalogue.invalid'], change.action, null);
    let nativeDecision: RuleDecision = 'blocked';
    native.rulesGet.mockImplementation(async () => ({ok: true, rules: [
      {target: 'catalogue.invalid', actionClass: change.action, decision: nativeDecision, source: 'site', signedHere: true},
    ]}));
    native.rulesSet.mockImplementation(async ({changes: [edit]}) => {
      const prior = nativeDecision;
      if (edit.decision === prior) return {ok: true, applied: 0, changes: []};
      nativeDecision = edit.decision;
      if (edit.decision === 'ask-every-time') return {ok: true, applied: 1, changes: [edit]};
      const signed = prior === 'blocked' ? first : fresh;
      return {ok: true, applied: 1, changes: [{...edit, policyEdit: {
        statement: signed.statement, signatureBase64: signed.signature,
      }}]};
    });
    const upload = vi.fn().mockRejectedValueOnce(new Error('HTTP connection was lost')).mockResolvedValueOnce(true);
    const refresh = async (): Promise<RuleSnapshot> => ({
      revision, defaultsRevision: authority.defaultsRevision, sessionId: null, sessionRevision: null, targets: [],
    });
    const attempt = {owner, generation: authGeneration(), change, authorize: phoneRules(native.port, true).authorize,
      upload, confirm: noReceipt, refresh};
    await expect(saveSignedRule(attempt)).rejects.toThrow('The rule change could not be verified.');
    await expect(saveSignedRule({...attempt, change: {...change, decision: 'ask-every-time'}})).resolves.toBe('phone');
    expect(upload).toHaveBeenCalledExactlyOnceWith(first);
    await expect(saveSignedRule(attempt)).resolves.toBeUndefined();
    expect(native.rulesSet.mock.calls.map(([{changes: [edit]}]) => edit.decision)).toEqual(['allow', 'ask-every-time', 'allow']);
    expect(upload.mock.calls).toEqual([[first], [fresh]]);
  });

  it('reconciles a lost success for a committed site Allow masked by a stricter group', async () => {
    publishAuth({id: owner});
    const issued = Math.floor(Date.now() / 1000);
    const signed = proof(change, issued, issued + 300, 'ask-every-time');
    const native = mockPhone(['catalogue.invalid'], change.action, signed, 'ask-every-time');
    let committed: RuleProof | undefined;
    const upload = vi.fn(async (candidate: RuleProof) => {
      committed = candidate;
      throw new Error('Success reply was lost');
    });
    const confirm = vi.fn(async (candidate: RuleProof) =>
      candidate.statement === committed?.statement && candidate.signature === committed?.signature);
    const refresh = vi.fn(async (): Promise<RuleSnapshot> => ({
      revision: 'c'.repeat(64), defaultsRevision: authority.defaultsRevision, sessionId: null, sessionRevision: null,
      targets: [{kind: 'site', target: change.target, label: 'Catalogue', inheritedGroup: 'Shops', session: [],
        permanent: [{action: change.action, decision: 'ask-every-time', unsigned: true}]}],
    }));
    await expect(saveSignedRule({owner, generation: authGeneration(), change,
      authorize: phoneRules(native.port, true).authorize, upload, confirm, refresh})).resolves.toBeUndefined();
    expect(native.rulesSet).toHaveBeenCalledOnce();
    expect(upload).toHaveBeenCalledExactlyOnceWith(signed);
    expect(confirm).toHaveBeenCalledExactlyOnceWith(signed);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('rejects a positive commit receipt that returns after an account change', async () => {
    publishAuth({id: owner});
    const issued = Math.floor(Date.now() / 1000);
    const native = mockPhone(['catalogue.invalid'], change.action, proof(change, issued, issued + 300));
    const refresh = vi.fn<() => Promise<RuleSnapshot>>();
    await expect(saveSignedRule({owner, generation: authGeneration(), change,
      authorize: phoneRules(native.port, true).authorize, upload: noReceipt, refresh,
      async confirm() {
        publishAuth({id: 'different-owner'});
        return true;
      },
    })).rejects.toThrow('The signed-in account changed.');
    expect(native.rulesSet).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('drops a retained proof after an account change even when the phone confirms the existing choice', async () => {
    publishAuth({id: owner});
    const issued = Math.floor(Date.now() / 1000);
    const signed = proof(change, issued, issued + 300);
    const native = mockPhone(['catalogue.invalid'], change.action, signed);
    const upload = vi.fn().mockResolvedValue(false);
    const refresh = async (): Promise<RuleSnapshot> => ({
      revision, defaultsRevision: authority.defaultsRevision, sessionId: null, sessionRevision: null, targets: [],
    });
    const attempt = {owner, generation: authGeneration(), change, authorize: phoneRules(native.port, true).authorize,
      upload, confirm: noReceipt, refresh};
    await expect(saveSignedRule(attempt)).rejects.toThrow('The rule change could not be verified.');
    publishAuth({id: 'different-owner'});
    await expect(saveSignedRule(attempt)).rejects.toThrow('The signed-in account changed.');
    publishAuth({id: owner});
    await expect(saveSignedRule({...attempt, generation: authGeneration()})).resolves.toBe('phone');
    expect(native.rulesSet).toHaveBeenCalledTimes(2);
    expect(upload).toHaveBeenCalledExactlyOnceWith(signed);
  });
});
