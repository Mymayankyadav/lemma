import type { Account, CivilDate, Obligation } from './contract';
import { civilDate } from './value';

export function cardStatementIssue(row: Partial<Obligation>, account: Account | undefined, today: CivilDate): string | null {
  const { statementOn, dueOn, amountMinor, minimumDueMinor, unbilledMinor, unbilledOn } = row;
  if (statementOn == null && minimumDueMinor == null && unbilledMinor == null && unbilledOn == null) return null;
  if (row.kind !== 'card_due' || !account || account.archived || account.kind !== 'credit_card') return 'Choose an active credit card.';
  if (!statementOn || !dueOn) return 'Enter the statement date and its payment due date.';
  try {
    civilDate(statementOn);
    civilDate(dueOn);
    if (unbilledOn) civilDate(unbilledOn);
  } catch { return 'Enter valid calendar dates.'; }
  if (statementOn > today || dueOn < statementOn) return 'Use a statement date through today and a payment due date on or after it.';
  if (amountMinor == null || !Number.isSafeInteger(amountMinor) || amountMinor <= 0) return 'Enter the positive total billed on your statement.';
  if (minimumDueMinor != null && (!Number.isSafeInteger(minimumDueMinor) || minimumDueMinor < 0 || minimumDueMinor > amountMinor))
    return 'Enter a minimum payment between zero and the billed total.';
  if (unbilledMinor != null && (!Number.isSafeInteger(unbilledMinor) || unbilledMinor < 0 || !unbilledOn || unbilledOn < statementOn || unbilledOn > today))
    return 'Use a non-negative unbilled amount and a date from the statement date through today.';
  if (unbilledMinor == null && unbilledOn != null) return 'Enter the unbilled amount recorded on that date.';
  return null;
}

/** Latest active statement takes precedence over an older or legacy payment reminder. */
export function activeCardDue(obligations: readonly Obligation[], accountId: string, today: CivilDate): Obligation | undefined {
  const payments = obligations.filter(row => row.kind === 'card_due' && row.accountId === accountId);
  const latest = payments.filter(row => row.statementOn && row.statementOn <= today)
    .sort((a, b) => b.statementOn!.localeCompare(a.statementOn!) || a.id.localeCompare(b.id))[0];
  if (latest?.status === 'scheduled') return latest;
  return payments.filter(row => !row.statementOn && row.status === 'scheduled' && (!latest || row.dueOn > latest.dueOn))
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.id.localeCompare(b.id))[0];
}
