import {authGeneration, authOwner, onAccountChange} from '../../../data/authBoundary.ts';
import {browserSafetyTarget, type RuleChange, type RuleProof, type RuleSnapshot} from './model.ts';

const pending = new Map<string, {proof: RuleProof; expiresAt: number}>();
onAccountChange(() => pending.clear());

export function ruleRevisionFor(snapshot: RuleSnapshot, change: RuleChange) {
  if (change.scope === 'permanent') return snapshot.revision;
  return snapshot.sessionId === change.sessionId ? snapshot.sessionRevision : null;
}

type RuleSave = {
  owner: string;
  generation: number;
  change: RuleChange;
  authorize(change: RuleChange): Promise<RuleProof>;
  upload(proof: RuleProof): Promise<boolean>;
  refresh(): Promise<RuleSnapshot>;
};

export async function saveSignedRule({owner, generation, change, authorize, upload, refresh}: RuleSave) {
  const assertAccount = () => {
    if (generation !== authGeneration() || owner !== authOwner()) throw new Error('The signed-in account changed.');
  };
  assertAccount();
  const {targetKind, target, action, scope, decision, revision, sessionId} = change;
  const key = JSON.stringify([owner, generation, targetKind, target, action, scope, decision, revision, sessionId]);
  for (const [entryKey, entry] of pending) {
    if (entry.expiresAt <= Date.now()) pending.delete(entryKey);
  }
  let retained = pending.get(key);
  if (!retained) {
    const proof = await authorize(change);
    assertAccount();
    const expiresAt = Number(proof.statement.split('\n')[13]) * 1000;
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) throw new Error('The phone approval expired.');
    retained = {proof, expiresAt};
    pending.set(key, retained);
  }

  const {proof} = retained;
  const saved = await upload(proof).catch(() => false);
  assertAccount();
  if (saved) {
    pending.delete(key);
    return;
  }

  // A lost response may have followed a committed write. Look for the exact
  // proof before letting the owner retry the native mutation.
  const snapshot = await refresh().catch(() => null);
  assertAccount();
  if (snapshot) {
    const choices = targetKind === 'group' && target === browserSafetyTarget && scope === 'permanent'
      ? snapshot.browserSafetyRules
      : snapshot.targets.find(item => item.kind === targetKind && item.target === target)?.[scope];
    const accepted = (scope === 'permanent' || snapshot.sessionId === sessionId) &&
      choices?.some(choice => choice.action === action && choice.decision === decision && !choice.unsigned &&
        choice.policyEdit?.statement === proof.statement && choice.policyEdit.signatureBase64 === proof.signature);
    if (accepted || ruleRevisionFor(snapshot, change) !== revision) pending.delete(key);
    if (accepted) return;
  }
  throw new Error('The rule change could not be verified.');
}
