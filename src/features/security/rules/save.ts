import {authGeneration, authOwner, onAccountChange} from '../../../data/authBoundary.ts';
import type {RuleChange, RuleProof, RuleSnapshot} from './model.ts';

const pending = new Map<string, {proof: RuleProof; expiresAt: number; decision: RuleChange['decision']; revision: string}>();
onAccountChange(() => pending.clear());

export function ruleRevisionFor(snapshot: RuleSnapshot, change: RuleChange) {
  if (change.scope === 'permanent') return snapshot.revision;
  return snapshot.sessionId === change.sessionId ? snapshot.sessionRevision : null;
}

type RuleSave = {
  owner: string;
  generation: number;
  change: RuleChange;
  snapshotReceivedAt?: number;
  authorize(change: RuleChange): Promise<RuleProof | null>;
  upload(proof: RuleProof): Promise<boolean>;
  confirm(proof: RuleProof): Promise<boolean>;
  refresh(): Promise<RuleSnapshot>;
};

export async function saveSignedRule({owner, generation, change, snapshotReceivedAt = 0, authorize, upload, confirm, refresh}: RuleSave) {
  const assertAccount = () => {
    if (generation !== authGeneration() || owner !== authOwner()) throw new Error('The signed-in account changed.');
  };
  assertAccount();
  const {targetKind, target, action, scope, decision, revision, sessionId} = change;
  const key = JSON.stringify([owner, generation, targetKind, target, action, scope, sessionId]);
  for (const [entryKey, entry] of pending) {
    if (entry.expiresAt <= Date.now()) pending.delete(entryKey);
  }
  const cached = pending.get(key);
  let retained = cached?.decision === decision && cached.revision === revision ? cached : undefined;
  if (!retained) {
    // A9 signs in whole seconds. The loaded policy may have changed anywhere
    // within its receipt second. Cross that boundary before the native commit.
    const firstSigningSecond = Math.floor(snapshotReceivedAt / 1000) + 1;
    const delay = firstSigningSecond * 1000 - Date.now();
    if (delay > 0) {
      if (delay > 1000) throw new Error('Refresh the rules after the phone clock changes.');
      await new Promise(resolve => setTimeout(resolve, delay));
      assertAccount();
    }
    const proof = await authorize(change);
    assertAccount();
    // Each scoped rule can retain the proof for its latest native commit.
    pending.delete(key);
    if (proof === null) return 'phone' as const;
    const expiresAt = Number(proof.statement.split('\n')[13]) * 1000;
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) throw new Error('The phone approval expired.');
    retained = {proof, expiresAt, decision, revision};
    pending.set(key, retained);
  }

  const {proof} = retained;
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
