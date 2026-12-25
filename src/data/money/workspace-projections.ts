import { addDays, dayNumber, weekday } from '../../../supabase/functions/_shared/money/stats.ts';
import type { Account, Entry, Holding, MoneySnapshot, Obligation } from './contract';

// These selectors stay inside the trusted Money host. The public result at the
// bottom of this file deliberately omits rows, labels, account IDs and proofs.
function latest<T extends { id: string; version: number }>(items: readonly T[]) {
  const byId = new Map<string, T>();
  for (const row of items) if (!byId.has(row.id) || byId.get(row.id)!.version < row.version) byId.set(row.id, row);
  return [...byId.values()];
}
function total(values: readonly (number | null)[]): number | null {
  if (values.some(value => value === null || !Number.isSafeInteger(value))) return null;
  const sum = Number(values.reduce<bigint>((n, value) => n + BigInt(value!), 0n));
  return Number.isSafeInteger(sum) ? sum : null;
}

export function civilDay(source: string, zone: string) {
  if (Number.isFinite(dayNumber(source))) return source;
  const date = new Date(source);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
function postedThrough(snapshot: MoneySnapshot, today: string) {
  const entries = latest(snapshot.entries).filter(e => e.valueOn <= today);
  // A reversal may have already marked the original row reversed. Keep the
  // pair in the movement replay so it nets to zero across a balance snapshot.
  const reversed = reversedIds(entries.filter(e => e.status === 'posted'));
  return entries.filter(e => e.status === 'posted' || e.status === 'reversed' && reversed.has(e.id));
}
const reversedIds = (entries: Entry[]) => new Set(entries.filter(e => e.kind === 'reversal').map(e => e.reversesEntryId));
/** Each list in a live snapshot stops at this many rows. A full one can leave rows out. */
export const snapshotRows = 50;
const complete = (snapshot: MoneySnapshot, listed: readonly unknown[]) => snapshot.mode !== 'live' || listed.length < snapshotRows;
const liquid = (account: Account) => !account.archived && account.includeInAvailable && account.liquidity === 'instant' &&
  ['bank', 'cash', 'upi_lite', 'wallet'].includes(account.kind);

function movement(entry: Entry, account: Account) {
  if (entry.postings.length) return total(entry.postings.filter(row => row.accountId === account.id).map(row => row.amountMinor));
  if (entry.accountId !== account.id) return 0;
  return entry.kind === 'transfer' ? null : entry.amountMinor;
}
function updatedBalance(account: Account, entries: Entry[], zone: string, mode: MoneySnapshot['mode']) {
  if (account.grade === 'missing' || !civilDay(account.asOf, zone)) return null;
  const balance = account.availableMinor ?? account.balanceMinor;
  // The snapshot RPC includes posted movements and pending holds in availableMinor.
  // There balanceIncludesEntries only says whether any were added since the balance.
  // Only replay newer movements when another source explicitly excludes the ledger.
  if (mode === 'live' || account.balanceIncludesEntries !== false || account.balanceSource === 'ledger') return total([balance]);
  const day = civilDay(account.asOf, zone);
  const later = entries.filter(e => e.kind !== 'opening' && !(e.grade === 'reported' && account.balanceIncludesManual) &&
    (e.valueOn > day || e.valueOn === day && Date.parse(e.createdAt) > Date.parse(account.asOf)));
  return total([balance, ...later.map(e => movement(e, account))]);
}
function uncovered(bill: Obligation, entries: Entry[], reversed: Set<string | null>) {
  if (bill.grade === 'missing') return null;
  const matched = bill.entryId && !reversed.has(bill.entryId) ? entries.find(e => e.id === bill.entryId) : undefined;
  const payment = matched && (matched.kind === 'expense' || matched.kind === 'transfer') ? Math.abs(matched.amountMinor) : 0;
  return Math.max(0, Math.abs(bill.amountMinor) - payment);
}
export function weeklyCash(snapshot: MoneySnapshot, today: string, obligations: readonly Obligation[] = snapshot.obligations,
  incomplete = false) {
  const through = addDays(today, (7 - weekday(today)) % 7);
  const posted = postedThrough(snapshot, today);
  const reversed = reversedIds(posted);
  const accounts = latest(snapshot.accounts).filter(liquid).map(account => ({ account,
    availableMinor: updatedBalance(account, posted, snapshot.settings.timeZone, snapshot.mode) }));
  const holds = snapshot.totals?.holds ?? latest(snapshot.reservations).filter(row => row.status === 'active');
  const spendable = accounts.length && (snapshot.totals || complete(snapshot, snapshot.reservations)) ?
    total([...accounts.map(row => row.availableMinor), ...holds.map(row => -row.amountMinor)]) : null;
  const bills = latest(obligations).filter(row => row.kind !== 'income' && row.status === 'scheduled' && row.dueOn <= through)
    .map(bill => ({ bill, uncoveredMinor: uncovered(bill, posted, reversed) }));
  const unpaid = incomplete ? null : total(bills.map(row => row.uncoveredMinor));
  const reserve = Number.isSafeInteger(snapshot.settings.reserveMinor) && snapshot.settings.reserveMinor >= 0 ?
    snapshot.settings.reserveMinor : null;
  const calculated = spendable === null || unpaid === null || reserve === null ? null : total([spendable, -unpaid, -reserve]);
  const proof = snapshot.safeToSpend?.cashBreakdown;
  const forecastMatches = !!(proof && snapshot.safeToSpend?.grade !== 'missing' && snapshot.safeToSpend?.grade !== 'stale' &&
    snapshot.forecast?.horizonOn === through && snapshot.forecast.watermark === snapshot.watermark &&
    snapshot.forecast.grade !== 'missing' && snapshot.forecast.grade !== 'stale' && proof.startOn === today &&
    proof.startingMinor === spendable && proof.incomeMinor === 0 && proof.essentialsMinor === 0 &&
    proof.scheduledMinor + proof.uncoveredMinor === unpaid && snapshot.safeToSpend?.value === calculated);
  const remaining = forecastMatches ? snapshot.safeToSpend!.value : calculated;
  const cause = remaining !== null && remaining < 0 ? spendable! < 0 ? 'accounts' : unpaid! > spendable! ? 'bills' : 'buffer' : null;
  return { today, through, accounts, holds, spendable, bills, unpaid, reserve, remaining, cause, forecastMatches };
}

export function spending(snapshot: MoneySnapshot, today: string) {
  if (snapshot.spending?.on === today) {
    const { todayMinor, sevenDayMinor, monthMinor } = snapshot.spending;
    return { todayMinor, sevenDayMinor, monthMinor };
  }
  const month = today.slice(0, 8) + '01';
  const partial = !complete(snapshot, snapshot.entries);
  const entries = postedThrough(snapshot, today);
  const reversed = reversedIds(entries);
  const expenses = entries.filter(row => row.kind === 'expense' && !reversed.has(row.id));
  const spent = (from: string) => {
    if (partial || snapshot.mode === 'live' && from < month) return null;
    const rows = expenses.filter(row => row.valueOn >= from);
    return rows.length ? total(rows.map(row => row.grade === 'missing' ? null : Math.abs(row.amountMinor))) : null;
  };
  return { todayMinor: spent(today), sevenDayMinor: spent(addDays(today, -6)), monthMinor: spent(month) };
}

export function investments(snapshot: MoneySnapshot) {
  const rows = latest(snapshot.holdings).filter(h => h.kind !== 'fd');
  const known = rows.length > 0 && complete(snapshot, snapshot.holdings);
  const whole = snapshot.totals?.portfolio ?? { holdings: rows.length,
    valueMinor: known ? total(rows.map(row => row.grade === 'missing' ? null : row.valueMinor)) : null,
    costMinor: known ? total(rows.map(row => row.costKnown === false ? null : row.costMinor)) : null,
    asOf: rows.map(row => row.asOf).filter(Boolean).sort()[0], stale: rows.some(row => row.grade === 'stale') };
  const market = whole.valueMinor, cost = whole.costMinor;
  const change = market === null || cost === null ? null : total([market, -cost]);
  return { rows, count: whole.holdings, market, cost, change, asOf: whole.asOf ?? undefined, stale: whole.stale };
}

export interface DepositRow {
  account?: Account;
  holding?: Holding;
  principal: number | null;
  maturity: string | null;
  available: number | null;
  asOf: string;
}
export function deposits(snapshot: MoneySnapshot, today: string, includeHoldings: boolean) {
  const records = latest(snapshot.accounts);
  const spendable = records.filter(liquid);
  const { totals } = snapshot;
  const holdings = includeHoldings ? latest(totals?.deposits ?? snapshot.holdings).filter(h => h.kind === 'fd') : [];
  const known = !includeHoldings || !!totals || complete(snapshot, snapshot.holdings);
  const used = new Set<string>();
  const posted = postedThrough(snapshot, today);
  const reversed = reversedIds(posted);
  const rows: DepositRow[] = [];
  for (const account of records.filter(a => !a.archived && (a.kind === 'fd' || a.kind === 'rd'))) {
    const linked = holdings.filter(h => h.accountId === account.id || h.instrumentId === account.id);
    for (const h of linked) used.add(h.id);
    const holding = linked.sort((a, b) => b.asOf.localeCompare(a.asOf))[0];
    const principal = account.grade === 'missing' ? null : account.balanceMinor;
    const transfers = posted.filter(row => row.kind === 'transfer' && !reversed.has(row.id) &&
      row.postings.some(p => p.accountId === account.id && p.amountMinor < 0));
    const listed = total(transfers.map(row => {
      const debit = total(row.postings.filter(p => p.accountId === account.id && p.amountMinor < 0).map(p => -p.amountMinor));
      const credit = total(row.postings.filter(p => p.amountMinor > 0 && spendable.some(a => a.id === p.accountId &&
        a.grade !== 'missing' && (a.balanceIncludesEntries === true || a.balanceSource === 'ledger' ||
          a.balanceIncludesEntries === false || Date.parse(a.asOf) >= Date.parse(row.createdAt)))).map(p => p.amountMinor));
      return debit === null || credit === null ? null : Math.min(debit, credit);
    }));
    // A live snapshot lists only this month's entries, so there the server adds up what was repaid.
    const received = totals ? totals.repaid.find(row => row.accountId === account.id)?.amountMinor ?? null :
      snapshot.mode === 'live' ? null : listed;
    const original = principal === 0 && received && received > 0 ? received : principal;
    rows.push({ account, holding, principal: original, maturity: holding?.lockedUntil ?? null,
      available: received === null || original === null ? null : Math.min(original, received), asOf: account.asOf });
  }
  const instruments = new Set<string>();
  for (const holding of holdings.sort((a, b) => b.asOf.localeCompare(a.asOf))) {
    const identity = holding.accountId + '/' + (holding.instrumentId || holding.id);
    if (used.has(holding.id) || instruments.has(identity)) continue;
    instruments.add(identity);
    const principal = holding.grade === 'missing' || holding.costKnown === false ? null : holding.costMinor;
    rows.push({ holding, principal, maturity: holding.lockedUntil ?? null,
      available: principal === null ? null : 0, asOf: holding.asOf });
  }
  const next = rows.filter(row => row.maturity && row.maturity >= today).sort((a, b) => a.maturity!.localeCompare(b.maturity!))[0];
  // Repaid principal is cash. It stays on its own row and out of the total.
  const held = rows.map(row => row.principal !== null && row.account ? row.account.balanceMinor : row.principal);
  return { rows, known, next: known ? next?.maturity ?? null : null, principal: rows.length && known ? total(held) : null,
    available: rows.length && known ? total(rows.map(row => row.available)) : null };
}

/** Aggregate handoff for OS-L102. Its caller must separately enforce a current
 * grant for this placement, owner and measure. No row escapes the selector. */
export function trustedWorkspaceTotals(snapshot: MoneySnapshot, today: string,
  access: { granted: boolean; hidden: boolean; locked: boolean; invest: boolean },
  commitments?: { needs: readonly Obligation[]; other: readonly Obligation[]; incomplete: boolean }) {
  if (!access.granted) return { state: 'Access removed' } as const;
  if (access.locked || access.hidden) return { state: 'Amount hidden' } as const;
  // Live snapshots are bounded. Use the same full, owner-bound projection as
  // Money home before making a spendable figure available to another host.
  const cash = weeklyCash(snapshot, today, commitments ? [...commitments.needs, ...commitments.other] : snapshot.obligations,
    commitments?.incomplete ?? (snapshot.mode === 'live'));
  const spend = spending(snapshot, today);
  const investmentsView = access.invest ? investments(snapshot) : null;
  const depositsView = deposits(snapshot, today, access.invest);
  const measure = (minor: number | null, from: string, through: string, dates: string[], exclusions: string[], stale = false) => ({
    minor, unit: 'INR_minor' as const, from, through, version: snapshot.watermark,
    asOf: dates.filter(Boolean).sort()[0] ?? null,
    freshness: minor === null ? 'missing' : stale || dates.some(at => civilDay(at, snapshot.settings.timeZone) < today) ? 'stale' : 'current',
    exclusions,
  });
  return { state: 'available', cash: measure(cash.remaining, today, cash.through, cash.accounts.map(a => a.account.asOf),
    ['locked deposits', 'investments', 'expected income'], cash.accounts.some(row => row.account.grade === 'stale') ||
      cash.bills.some(row => row.bill.grade === 'stale')),
    spend: measure(spend.sevenDayMinor, addDays(today, -6), today, [snapshot.asOf], ['transfers', 'reversals']),
    portfolio: investmentsView && measure(investmentsView.market, today, today, [investmentsView.asOf ?? ''], ['deposits'],
      investmentsView.stale),
    deposits: measure(depositsView.principal, today, today, depositsView.rows.map(row => row.asOf), ['uncredited interest'],
      depositsView.rows.some(row => (row.account ?? row.holding)?.grade === 'stale')),
  } as const;
}
