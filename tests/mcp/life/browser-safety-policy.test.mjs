import {deepEqual, equal, rejects} from 'node:assert/strict';
import {createHash, ECDH, generateKeyPairSync, sign} from 'node:crypto';
import {test} from 'node:test';
import {authGeneration, publishAuth} from '../../../src/data/authBoundary.ts';
import {browserSafetyActions, browserSafetyTarget, decisionsFor, loosens} from '../../../src/features/security/rules/model.ts';
import {saveSignedRule} from '../../../src/features/security/rules/save.ts';
import {verifyRuleEdit} from '../../../src/features/security/rules/signature.ts';

const ownerId = '10000000-0000-4000-8000-000000000001';
const phoneId = '20000000-0000-4000-8000-000000000002';
const revision = 'a'.repeat(64);
const phoneRevision = '1'.repeat(64);
const defaultsRevision = 'd'.repeat(64);
const now = 1_800_000_000;
const {publicKey, privateKey} = generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
const spki = publicKey.export({type: 'spki', format: 'der'});
const enrolled = {
  ownerId, phoneId, editRevision: revision, phoneRevisionAccepted: false, proofNotBefore: now - 60,
  priorDecision: 'blocked', defaultsRevision,
  keyId: createHash('sha256').update(spki).digest('hex'),
  publicKey: ECDH.convertKey(spki.subarray(-65), 'prime256v1', undefined, 'hex', 'compressed'),
};

const site = {targetKind: 'site', target: 'https://catalogue.invalid', scope: 'permanent', decision: 'passkey', revision, sessionId: null};
const risky = ['order', 'send', 'account.create', 'account.change', 'delete', ...Object.values(browserSafetyActions)];

function authorize(change, issued = now) {
  const statement = ['org.lemma.browser.rules/policy-edit/v1', enrolled.keyId, ownerId, phoneId, phoneRevision,
    defaultsRevision, change.targetKind, change.target, change.action, change.scope, enrolled.priorDecision,
    change.decision, issued, issued + 90, ''].join('\n');
  return {statement, signature: sign('sha256', Buffer.from(statement, 'ascii'), privateKey).toString('base64')};
}

test('risky rules use Block and Passkey while payment and direct sensitive entry stay fixed', () => {
  for (const action of risky) deepEqual(decisionsFor(action), ['blocked', 'passkey'], action);
  for (const action of ['payment', 'sensitive.input']) deepEqual(decisionsFor(action), [], action);
  deepEqual(decisionsFor('navigate'), ['blocked', 'ask-every-time', 'session-only', 'allow']);
  equal(loosens('blocked', 'passkey'), true);
  equal(loosens('passkey', 'blocked'), false);
});

test('the enrolled phone signature authorizes only the exact v2 action and never a decision looser than Passkey', async () => {
  for (const action of risky) {
    const change = {...site, action};
    const proof = authorize(change);
    equal(await verifyRuleEdit(proof, change, enrolled, now), true, action);
    equal(await verifyRuleEdit(proof, {...change, target: 'https://another.invalid'}, enrolled, now), false);
    equal(await verifyRuleEdit(proof, change, {...enrolled, editRevision: 'b'.repeat(64)}, now), false);
    equal(await verifyRuleEdit(proof, change, {...enrolled, phoneRevisionAccepted: true}, now), false);
    equal(await verifyRuleEdit(proof, change, {...enrolled, proofNotBefore: now + 1}, now), false);
    for (const decision of ['ask-every-time', 'session-only', 'allow']) {
      const unsafe = {...change, decision};
      equal(await verifyRuleEdit(authorize(unsafe), unsafe, enrolled, now), false, `${action} ${decision}`);
    }
  }
  for (const action of ['payment', 'sensitive.input']) {
    const fixed = {...site, action};
    equal(await verifyRuleEdit(authorize(fixed), fixed, enrolled, now), false, action);
  }
});

test('the reserved global rules target accepts only permanent secure-fill changes', async () => {
  const toggle = {...site, action: browserSafetyActions.smsCodes, targetKind: 'group', target: browserSafetyTarget};
  equal(await verifyRuleEdit(authorize(toggle), toggle, enrolled, now), true);
  for (const change of [
    {...toggle, action: 'order'},
    {...toggle, action: 'navigate', decision: 'allow'},
    {...toggle, scope: 'session', sessionId: phoneId},
  ]) equal(await verifyRuleEdit(authorize(change), change, enrolled, now), false);
  const tampered = {...toggle, action: browserSafetyActions.passwordFill};
  equal(await verifyRuleEdit(authorize(toggle), tampered, enrolled, now), false);
});

test('a Browser safety switch retries the exact phone proof and recognizes it after a lost response', async () => {
  const change = {...site, action: browserSafetyActions.smsCodes, targetKind: 'group', target: browserSafetyTarget};
  const proof = authorize(change, Math.floor(Date.now() / 1000));
  const uploaded = [];
  const confirmed = [];
  let signed = 0;
  let committed = false;
  const initialSnapshot = {
    revision, defaultsRevision, sessionId: null, sessionRevision: null, targets: [],
    browserSafety: {smsCodes: false, passwordFill: true},
  };
  publishAuth({id: ownerId});
  try {
    const request = {
      owner: ownerId, generation: authGeneration(), change,
      authorize: async () => { signed++; return proof; },
      async upload(pending) {
        uploaded.push(pending);
        if (uploaded.length === 2) committed = true;
        return false;
      },
      async confirm(pending) {
        confirmed.push(pending);
        return committed;
      },
      refresh: async () => initialSnapshot,
    };
    await rejects(saveSignedRule(request), /could not be verified/);
    await saveSignedRule(request);
    equal(signed, 1);
    deepEqual(uploaded, [proof, proof]);
    deepEqual(confirmed, [proof, proof]);
  } finally {
    publishAuth(null);
  }
});
