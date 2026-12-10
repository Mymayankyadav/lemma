import {authGeneration, authOwner, onAccountChange} from '../../../data/authBoundary.ts';
import type {RuleChange, RuleProof, RuleSnapshot} from './model.ts';

const pending = new Map<string, {proof: RuleProof; issuedAt: number; expiresAt: number; decision: RuleChange['decision']; revision: string}>();
onAccountChange(() => pending.clear());

export function ruleRevisionFor(snapshot: RuleSnapshot, change: RuleChange) {
  if (change.scope === 'permanent') return snapshot.revision;
  return snapshot.sessionId === change.sessionId ? snapshot.sessionRevision : null;
}

type RuleSave = {
  owner: string;
  generation: number;
  change: RuleChange;
  signingWindow?: RuleSnapshot['signingWindow'];
  snapshotReceivedAt?: number;
  authorize(change: RuleChange): Promise<RuleProof | null>;
  upload(proof: RuleProof): Promise<boolean>;
  confirm(proof: RuleProof): Promise<boolean>;
  refresh(): Promise<RuleSnapshot>;
};

export async function saveSignedRule({owner, generation, change, signingWindow, snapshotReceivedAt = 0,
  authorize, upload, confirm, refresh}: RuleSave) {
  const assertAccount = () => {
    if (generation !== authGeneration() || owner !== authOwner()) throw new Error('The signed-in account changed.');
  };
  async function waitUntil(eligibleAt: number) {
    const delay = eligibleAt - Date.now();
    if (delay > 0) {
      // A clock off by a full A9 proof lifetime needs correction on the phone.
      if (delay > 300_000) throw new Error('Check the phone clock before changing this rule.');
      await new Promise(resolve => setTimeout(resolve, delay));
      if (Date.now() < eligibleAt) throw new Error('Check the phone clock before changing this rule.');
    }
  }
  assertAccount();
  // The database sampled its clock before delivery, so this offset includes
  // network transit and gives a conservative local deadline for a server time.
  const serverToPhoneMs = signingWindow ? snapshotReceivedAt - signingWindow.serverTimeMs : 0;
  const {targetKind, target, action, scope, decision, revision, sessionId} = change;
  const key = JSON.stringify([owner, generation, targetKind, target, action, scope, sessionId]);
  for (const [entryKey, entry] of pending) {
    if (entry.expiresAt <= Date.now()) pending.delete(entryKey);
  }
  const cached = pending.get(key);
  let retained = cached?.decision === decision && cached.revision === revision ? cached : undefined;
  if (!retained) {
    if (signingWindow) {
      // A9 signs in whole seconds. Both clocks must reach the policy cutoff.
      await waitUntil(signingWindow.notBefore * 1000 + Math.max(0, serverToPhoneMs));
      assertAccount();
    }
    const proof = await authorize(change);
    assertAccount();
    // Each scoped rule can retain the proof for its latest native commit.
    pending.delete(key);
    if (proof === null) return 'phone' as const;
    const [issuedAt, expiresAt] = proof.statement.split('\n').slice(12, 14).map(seconds => Number(seconds) * 1000);
    if (!Number.isSafeInteger(issuedAt) || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) {
      throw new Error('The phone approval expired.');
    }
    retained = {proof, issuedAt, expiresAt, decision, revision};
    pending.set(key, retained);
  }

  const {proof} = retained;
  if (signingWindow) {
    // The owner may take time to confirm. Use the timestamp the phone actually signed.
    await waitUntil(retained.issuedAt + serverToPhoneMs);
    assertAccount();
    if (pending.get(key) !== retained) throw new Error('The rule change could not be verified.');
  }
  let saved = await upload(proof).catch(() => false);
  assertAccount();
  if (!saved) {
    // A stricter group can mask the exact site edit in the effective snapshot.
    saved = await confirm(proof).catch(() => false);
    assertAccount();
  }
  if (saved === true) {
    if (pending.get(key) === retained) pending.delete(key);
    return;
  }

  const snapshot = await refresh().catch(() => null);
  assertAccount();
  if (snapshot && ruleRevisionFor(snapshot, change) !== revision && pending.get(key) === retained) pending.delete(key);
  throw new Error('The rule change could not be verified.');
}
