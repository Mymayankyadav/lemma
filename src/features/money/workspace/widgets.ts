import type { MoneySnapshot } from '../../../data/money/contract';
import type { WidgetId } from '../../../data/money/workspace';
import { localWallParts } from '../../time-log/local-time';
import { moneyClock, moneyDate, moneyText, moneyViewDate } from '../format';
import { moneyOverviewFigures } from '../overviewPresentation';

export const inventoryLabel = 'Inventory';
export const names: Record<WidgetId, string> = {
  available: 'Available this week', spending: 'Spending', inventory: inventoryLabel,
  investments: 'Investments', deposits: 'Deposits', bills: 'Bills', accounts: 'Accounts',
};
export const routes: Record<WidgetId, string> = {
  available: '/money/forecast', spending: '/money/spend', inventory: '/money/supplies',
  investments: '/money/invest', deposits: '/money/accounts', bills: '/money/bills', accounts: '/money/accounts',
};
export function amountText(minor: number | null | undefined) {
  if (minor == null || !Number.isSafeInteger(minor)) return 'Check inputs';
  return (minor < 0 ? 'Shortfall ' : '') + moneyText(Math.abs(minor), { detail: minor % 100 !== 0 });
}

export interface Card {
  value: string;
  source: string;
  to: string;
  stamp?: string;
  stale?: boolean;
  missing?: boolean;
}

export function widgetCard(snapshot: MoneySnapshot, id: WidgetId, hidden: boolean): Card {
  const today = moneyViewDate(snapshot);
  const accounts = snapshot.accounts.filter(a => !a.archived);
  const to = routes[id];
  const supplies = snapshot.supplies.filter(item => !item.archived);
  const firstDate = (dates: string[]) => dates.filter(Boolean).sort()[0];
  const make = (text: string | undefined, source: string, asOf: string | undefined, stale = false, repair = to): Card => {
    if (!text || text === 'Check inputs') return { value: 'Check inputs', source, to: repair, missing: true };
    if (hidden) return { value: 'Amount hidden', source, to };
    const day = asOf && asOf.includes('T') ? localWallParts(asOf, snapshot.settings.timeZone).day : asOf;
    const old = stale || !!(day && day < today);
    const when = day && day !== today ? moneyDate(day) : asOf?.includes('T') ? moneyClock(asOf) : moneyDate(day);
    return { value: text, source, to, stale: old, stamp: (old ? 'as of ' : 'updated ') + when };
  };
  if (!accounts.length && ['available', 'accounts'].includes(id)) {
    return { value: 'Add an account', source: 'Balances', to: '/money/accounts/new', missing: true };
  }
  switch (id) {
    case 'available': {
      const figures = moneyOverviewFigures(snapshot);
      return make(amountText(figures.safeToSpendMinor), 'Cash forecast', snapshot.safeToSpend?.asOf,
        snapshot.safeToSpend?.grade === 'stale', '/money/accounts');
    }
    case 'spending': {
      const reversed = new Set(snapshot.entries.filter(e => e.status === 'posted' && e.kind === 'reversal').map(e => e.reversesEntryId));
      const expenses = snapshot.entries.filter(e => e.kind === 'expense' && e.status === 'posted' &&
        !reversed.has(e.id) && e.valueOn.startsWith(today.slice(0, 7)) && e.valueOn <= today);
      return make(expenses.length ? amountText(expenses.reduce((sum, e) => sum + Math.abs(e.amountMinor), 0)) : undefined,
        'Entries this month', snapshot.asOf);
    }
    case 'inventory':
      return make(supplies.length ? String(supplies.length) + (supplies.length === 1 ? ' item' : ' items') : undefined,
        'Tracked supplies', firstDate(supplies.map(s => s.observedOn)), supplies.some(s => s.grade === 'stale'));
    case 'investments':
      return make(snapshot.holdings.length && snapshot.investmentValue.grade !== 'missing' ? amountText(snapshot.investmentValue.value) : undefined,
        'Market value', snapshot.investmentValue.asOf, snapshot.investmentValue.grade === 'stale');
    case 'deposits': {
      const deposits = accounts.filter(a => a.kind === 'fd' || a.kind === 'rd');
      return make(deposits.length ? String(deposits.length) + (deposits.length === 1 ? ' deposit' : ' deposits') : undefined,
        'Deposit accounts', firstDate(deposits.map(a => a.asOf)));
    }
    case 'accounts':
      return make(String(accounts.length) + (accounts.length === 1 ? ' account' : ' accounts'), 'Balances', firstDate(accounts.map(a => a.asOf)));
    case 'bills': {
      const bills = snapshot.obligations.filter(b => b.kind !== 'income' && b.status === 'scheduled');
      return make(bills.length ? String(bills.length) + ' scheduled' : undefined, 'Bills and commitments', snapshot.asOf);
    }
  }
}
