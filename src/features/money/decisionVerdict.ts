import { evaluatePurchase, type PurchaseVerdict } from '../../../supabase/functions/_shared/money/decisions';
import { dayNumber } from '../../../supabase/functions/_shared/money/stats';
import type { MoneySnapshot, ProofCard, WishlistItem } from '../../data/money/contract';
import { withinEnvelope } from '../../data/money/demo-budget';
import { moneyViewDate } from './format';

export interface MoneyVerdict {
  choice: 'buy' | 'wait' | 'skip';
  reason: string;
}

const labels: Record<ProofCard['verdict'] | PurchaseVerdict, MoneyVerdict['choice']> = {
  buy: 'buy', replacement: 'buy', wait: 'wait', skip: 'skip', blocked: 'skip', needs_input: 'wait', need_info: 'wait',
};

export function proofVerdict(proof: ProofCard): MoneyVerdict {
  return { choice: labels[proof.verdict] ?? 'wait', reason: proof.summary ||
    proof.options.find(option => option.key === proof.verdict)?.reasons[0] || '' };
}

function currentPurchase(snapshot: MoneySnapshot, title: string, amountMinor: number) {
  const matches = snapshot.decisions.filter(proof => proof.kind === 'purchase' && proof.title === title &&
    amountMinor === proof.amountMinor && proof.watermark === snapshot.watermark &&
    (proof.status === 'evaluated' || proof.status === 'chosen') && Date.parse(proof.expiresAt) > Date.now());
  return matches.sort((a, b) => b.asOf.localeCompare(a.asOf))[0];
}

function evaluateListPurchase(snapshot: MoneySnapshot, amountMinor: number, checkDays = 0): MoneyVerdict {
  const today = moneyViewDate(snapshot);
  const policies = snapshot.policies.filter(policy => policy.enabled && policy.categoryId === null);
  const cap = Math.min(...policies.filter(rule => ['purchase_cap', 'category_cap', 'reserve'].includes(rule.kind) && rule.effect === 'block')
    .flatMap(rule => rule.limitMinor == null ? [] : rule.kind === 'reserve' ?
      snapshot.availableNow.value == null ? [] : [snapshot.availableNow.value - rule.limitMinor] : [rule.limitMinor]));
  const envelopes = snapshot.envelopes.filter(row => row.categoryId === null && withinEnvelope(row.period, today, today));
  const remaining = (row: typeof envelopes[number]) => row.budgetMinor - row.spentMinor;
  const envelope = envelopes.sort((a, b) => Number(b.hard) - Number(a.hard) || remaining(a) - remaining(b))[0];
  const available = snapshot.safeToSpend;
  // Match evaluation_context's unresolved-category guard before asking the
  // existing evaluator for a verdict. A list item has no category input.
  const categoryBlocked = snapshot.envelopes.some(row => row.categoryId !== null && row.hard) ||
    snapshot.policies.some(rule => rule.enabled && rule.categoryId !== null && rule.effect === 'block');
  const blocked = categoryBlocked || amountMinor > cap ||
    policies.some(rule => rule.kind === 'cooldown' && rule.effect === 'block' && (rule.days ?? 0) > 0);
  const result = evaluatePurchase({
    amountMinor,
    safeToSpendMinor: available?.value == null || available.grade === 'missing' || available.grade === 'stale' ? null : available.value,
    envelopeRemainingMinor: envelope ? remaining(envelope) : undefined,
    envelopeHard: envelope?.hard,
    blocked,
    blockReason: blocked ? 'An owner spending rule blocks this option. Check the category and limit.' : undefined,
    waitingDays: policies.reduce((days, rule) => rule.kind === 'cooldown' ? Math.max(days, rule.days ?? 0) : days, checkDays),
  });
  return { choice: labels[result.verdict], reason: result.reason };
}

export function wishlistVerdict(snapshot: MoneySnapshot, item: WishlistItem): MoneyVerdict {
  const today = moneyViewDate(snapshot);
  const checkDays = item.status === 'waiting' && item.checkOn > today ? dayNumber(item.checkOn) - dayNumber(today) : 0;
  const proof = currentPurchase(snapshot, item.title, item.amountMinor);
  if (proof && !(proof.verdict === 'buy' && checkDays > 0)) return proofVerdict(proof);
  return evaluateListPurchase(snapshot, item.amountMinor, checkDays);
}

export function shoppingVerdict(): MoneyVerdict {
  // List rows have quantities, but the purchase proof carries no quantity, unit,
  // or quoted price bound to that row. A matching title cannot establish a total.
  const result = evaluatePurchase({ amountMinor: null, safeToSpendMinor: null });
  return { choice: labels[result.verdict], reason: result.reason };
}

export function basketVerdict(eligible: boolean, proof?: ProofCard | null): MoneyVerdict {
  if (!eligible) return { choice: 'skip', reason: 'A current accepted order plan is required.' };
  return proof ? proofVerdict(proof) : { choice: 'wait', reason: 'Check affordability and orders.' };
}
