import type { Account, Entry, Envelope, Reservation } from './contract';
import { civilDate, minor } from './value';

/** Demo follows the same Monday-based civil periods as the owner SQL reads. */
export function withinEnvelope(period: string, on: string, today: string): boolean {
  civilDate(on); civilDate(today);
  if (on > today) return false;
  if (/^\d{4}-\d{2}$/.test(period)) return on.slice(0, 7) === period;
  if (period === 'month') return on.slice(0, 7) === today.slice(0, 7);
  if (period === 'year') return on.slice(0, 4) === today.slice(0, 4);
  if (period !== 'week') return false;
  const start = new Date(`${today}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  return on >= start.toISOString().slice(0, 10);
}

export function envelopeSpent(entries: readonly Entry[], envelope: Pick<Envelope, 'period' | 'categoryId'>, today: string): number {
  let total = 0;
  for (const entry of entries) {
    if (entry.status === 'draft' || !['expense', 'reversal'].includes(entry.kind) || !withinEnvelope(envelope.period, entry.valueOn, today)) continue;
    // Positive reversals refund spending. Global budgets include every expense split.
    const amount = entry.splits.length
      ? Math.sign(entry.amountMinor) * entry.splits.filter(split => !envelope.categoryId || split.categoryId === envelope.categoryId)
        .reduce((sum, split) => minor(sum + split.amountMinor), 0)
      : !envelope.categoryId || entry.categoryId === envelope.categoryId ? entry.amountMinor : 0;
    total = minor(total - amount);
  }
  return total;
}

export function availableDemoCash(accounts: readonly Account[], reservations: readonly Reservation[]): number {
  let total = 0;
  for (const account of accounts) {
    if (account.archived) continue;
    const liability = ['credit_card', 'bnpl'].includes(account.kind);
    if (account.includeInAvailable && account.liquidity === 'instant') total = minor(total + account.balanceMinor);
    else if (liability) total = minor(total + Math.min(0, account.balanceMinor));
  }
  for (const reservation of reservations) if (reservation.status === 'active') total = minor(total - reservation.amountMinor);
  return total;
}
