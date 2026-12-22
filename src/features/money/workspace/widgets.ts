import type { MoneySnapshot, Obligation } from '../../../data/money/contract';
import type { WidgetId } from '../../../data/money/workspace';
import { localWallParts } from '../../time-log/local-time';
import { moneyClock, moneyDate, moneyText, moneyViewDate } from '../format';
import { investments, snapshotRows, spending, weeklyCash } from '../../../data/money/workspace-projections';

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

export function widgetCard(snapshot: MoneySnapshot, id: WidgetId, hidden: boolean, knownCash?: ReturnType<typeof weeklyCash>, invest = true,
  commitments?: readonly Obligation[]): Card {
  const today = moneyViewDate(snapshot);
  const accounts = snapshot.accounts.filter(a => !a.archived);
  const to = ['available', 'investments'].includes(id) ? '/money?view=' + id : routes[id];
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
      const cash = knownCash ?? weeklyCash(snapshot, today);
      return make(amountText(cash.remaining), 'Spendable accounts', firstDate(cash.accounts.map(row => row.account.asOf)),
        cash.accounts.some(row => row.account.grade === 'stale'));
    }
    case 'spending':
      return make(amountText(spending(snapshot, today).monthMinor), 'Entries this month', snapshot.asOf);
    case 'inventory':
      return make(supplies.length ? String(supplies.length) + (supplies.length === 1 ? ' item' : ' items') : undefined,
        'Tracked supplies', firstDate(supplies.map(s => s.observedOn)), supplies.some(s => s.grade === 'stale'));
    case 'investments': {
      if (!invest) return { value: 'Access removed', source: 'Investments', to: '/money', missing: true };
      const market = investments(snapshot);
      return make(amountText(market.market), 'Market value', market.asOf, market.rows.some(h => h.grade === 'stale'));
    }
    case 'deposits': {
      // This count is specifically the number of deposit accounts. The details
      // combine accounts with the independent holdings feed by instrument.
      const deposits = accounts.filter(a => a.kind === 'fd' || a.kind === 'rd');
      return make(deposits.length ? String(deposits.length) + (deposits.length === 1 ? ' deposit' : ' deposits') : undefined,
        'Deposit accounts', firstDate(deposits.map(a => a.asOf)));
    }
    case 'accounts':
      return make(String(accounts.length) + (accounts.length === 1 ? ' account' : ' accounts'), 'Balances', firstDate(accounts.map(a => a.asOf)));
    case 'bills': {
      // A full snapshot page can leave out bills. Count the complete list, without inferred dates.
      const listed = commitments ?? (snapshot.mode === 'demo' || snapshot.obligations.length < snapshotRows ? snapshot.obligations : []);
      const bills = listed.filter(b => b.version > 0 && b.kind !== 'income' && b.status === 'scheduled');
      return make(bills.length ? String(bills.length) + ' scheduled' : undefined, 'Bills and commitments', snapshot.asOf);
    }
  }
}
