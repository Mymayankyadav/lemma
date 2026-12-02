import type { MoneyAccrualAccount, MoneyAccrualInputs, MoneyEssentialsSummary } from './accrual-inputs';
import type { MoneySnapshot } from './contract';
import { emptyMoneyEssentialsSummary } from './accrual-inputs';
import { moneyRound } from '../../../supabase/functions/_shared/money/stats';
import { minor, moneyToday } from './value';
import type { DemoInvestmentImportStore } from './demo-investment-imports';

export type DemoInterestRule = NonNullable<MoneyAccrualAccount['terms']> & { accountId: string };

export function demoAccrualInputs(state: MoneySnapshot, rules: readonly DemoInterestRule[], imports?: DemoInvestmentImportStore): MoneyAccrualInputs {
  const asOfOn = moneyToday(state.settings.timeZone), fromOn = `${Number(asOfOn.slice(0, 4)) - 1}-04-01`;
  return { asOfOn, fromOn, rates: [], accounts: state.accounts.filter(account => !account.archived && ['bank', 'fd', 'rd', 'ppf', 'epf'].includes(account.kind)).map(account => {
    const entries = state.entries.filter(entry => entry.status !== 'draft' && entry.valueOn <= asOfOn);
    const movements = entries.flatMap(entry => entry.postings.filter(post => post.accountId === account.id).map(post => ({ on: entry.valueOn, amountMinor: post.amountMinor }))).sort((a, b) => a.on.localeCompare(b.on));
    const openingMinor = movements.filter(row => row.on < fromOn).reduce((sum, row) => minor(sum + row.amountMinor), 0);
    const terms = rules.find(rule => rule.accountId === account.id);
    const passbook = imports?.batches.filter(batch => batch.preview.status === 'committed' && batch.request.kind === 'epf' &&
      batch.request.accountId === account.id && batch.request.asOfOn <= asOfOn).sort((a, b) => b.request.asOfOn.localeCompare(a.request.asOfOn))[0];
    const months = passbook?.request.payload.months as { month: string; employeeClosingMinor: number; employerClosingMinor: number; epsMinor?: number }[] | undefined;
    return { id: account.id, kind: account.kind === 'bank' ? 'savings' : account.kind, balanceMinor: account.balanceMinor, asOf: account.asOf,
      openingMinor, openedOn: movements[0]?.on ?? null, grade: account.grade, movementsComplete: true,
      movements: movements.filter(row => row.on >= fromOn), terms: terms ? { ...terms } : null,
      epfPassbook: passbook && months ? { asOfOn: passbook.request.asOfOn, grade: 'reported',
        months: months.map(row => ({ month: row.month, employeeClosingMinor: row.employeeClosingMinor, employerClosingMinor: row.employerClosingMinor, epsMinor: row.epsMinor })) } : null,
      posted: entries.filter(entry => entry.accountId === account.id && entry.kind === 'income' && /\binterest\b/i.test(entry.merchantText))
        .map(entry => ({ on: entry.valueOn, amountMinor: entry.amountMinor, source: 'Synthetic recorded interest' })) };
  }) };
}

export function demoEssentialsSummary(state: MoneySnapshot): MoneyEssentialsSummary {
  const asOfOn = moneyToday(state.settings.timeZone), cutoff = asOfOn.slice(0, 7);
  const from = new Date(`${cutoff}-01T00:00:00Z`); from.setUTCFullYear(from.getUTCFullYear() - 1);
  const essential = new Set(state.categories.filter(category => category.essential).map(category => category.id));
  const months = new Map<string, { amountMinor: number; entryCount: number }>();
  for (const entry of state.entries) {
    if (entry.status === 'draft' || !['expense', 'reversal'].includes(entry.kind) || entry.valueOn < from.toISOString().slice(0, 10) || entry.valueOn.slice(0, 7) >= cutoff) continue;
    const amount = entry.splits.length
      ? -Math.sign(entry.amountMinor) * entry.splits.filter(split => essential.has(split.categoryId)).reduce((sum, split) => minor(sum + split.amountMinor), 0)
      : entry.categoryId && essential.has(entry.categoryId) ? -entry.amountMinor : 0;
    if (!amount) continue;
    const key = entry.valueOn.slice(0, 7), row = months.get(key) ?? { amountMinor: 0, entryCount: 0 };
    row.amountMinor = minor(row.amountMinor + amount); row.entryCount++; months.set(key, row);
  }
  if (months.size < 3) return emptyMoneyEssentialsSummary(asOfOn);
  const values = [...months.values()].map(row => Math.max(0, row.amountMinor)).sort((a, b) => a - b), middle = Math.floor(values.length / 2);
  const medianMinor = values.length % 2 ? values[middle] : moneyRound(values[middle - 1] / 2 + values[middle] / 2);
  return { asOfOn, months: [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, row]) => ({ month, ...row, amountMinor: Math.max(0, row.amountMinor) })), medianMinor, grade: 'reported' };
}
