import { createElement as el } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeMoneySnapshot } from '../../../src/data/money/api';
import type { Account, Entry, Holding, MoneySnapshot } from '../../../src/data/money/contract';
import { buildMoneyPersona, emptyMoneySnapshot } from '../../../src/data/money/persona';
import { civilDay, deposits, investments, spending, trustedWorkspaceTotals, weeklyCash } from '../../../src/data/money/workspace-projections';
import { MoneyPrivacyProvider } from '../../../src/features/money/components';
import { ExplanationPage } from '../../../src/features/money/workspace/Explanations';
import { widgetCard } from '../../../src/features/money/workspace/widgets';
import { productCandidates } from '../../../src/data/money/terms';
import recorded from './fixtures/live-snapshot.json';

const today = '2026-12-16', at = today + 'T03:50:00.000Z';
function bank(patch: Partial<Account> = {}): Account {
  return { id: 'a', label: 'River', version: 1, mask: '0042', kind: 'bank', currency: 'INR', balanceMinor: 1_880_000,
    availableMinor: 1_880_000, includeInAvailable: true, liquidity: 'instant', grade: 'confirmed', archived: false,
    balanceSource: 'statement', balanceIncludesEntries: false, coverage: 'statement', asOf: at, ...patch };
}
function fixture(): MoneySnapshot {
  const snapshot = emptyMoneySnapshot('demo', at);
  snapshot.accounts = [bank()];
  snapshot.settings.reserveMinor = 500_000;
  snapshot.obligations = [{ id: 'bill', version: 1, accountId: 'a', amountMinor: 950_000, dueOn: '2026-12-20',
    kind: 'bill', label: 'Rent', grade: 'confirmed', status: 'scheduled', autopay: true, seriesId: null }];
  return snapshot;
}
function entry(patch: Partial<Entry> = {}): Entry {
  return { id: 'purchase', accountId: 'a', version: 1, valueOn: today, grade: 'confirmed', currency: 'INR',
    amountMinor: -18_600, kind: 'expense', status: 'posted', merchantText: 'Market', noteText: '', categoryId: null,
    createdAt: today + 'T04:00:00.000Z', reversesEntryId: null, postings: [], splits: [], ...patch };
}
function holding(patch: Partial<Holding> = {}): Holding {
  return { id: 'fund', accountId: 'broker', version: 1, instrumentId: 'index', label: 'Index fund',
    kind: 'mutual_fund', assetClass: 'equity', units: '1', price: '84600', valueMinor: 8_460_000,
    costMinor: 8_000_000, grade: 'confirmed', asOf: '2026-12-14T11:00:00Z', ...patch };
}
const access = { granted: true, locked: false, hidden: false, invest: true };
const render = (snapshot: MoneySnapshot, hidden: boolean, id: 'available' | 'investments' = 'available') =>
  renderToStaticMarkup(el(MemoryRouter, {}, el(MoneyPrivacyProvider, { blur: hidden, children: el(ExplanationPage,
    { snapshot, cash: weeklyCash(snapshot, today), invest: true, id }) })));

describe('Available this week', () => {
  it('counts the new debit once, even across an updated snapshot and duplicate delivery', () => {
    const s = fixture();
    expect(weeklyCash(s, today)).toMatchObject({ through: '2026-12-20', spendable: 1_880_000,
      unpaid: 950_000, reserve: 500_000, remaining: 430_000 });
    s.entries = [entry(), entry()];
    expect(weeklyCash(s, today).remaining).toBe(411_400);
    s.accounts = [bank({ balanceMinor: 1_861_400, availableMinor: 1_861_400, balanceIncludesEntries: true })];
    expect(weeklyCash(s, today).remaining).toBe(411_400);
    s.accounts = [bank({ balanceMinor: 1_861_400, availableMinor: 1_861_400, asOf: today + 'T04:01:00Z' })];
    expect(weeklyCash(s, today).remaining).toBe(411_400);
  });
  it('uses available funds after holds, active reserves, the newest version and only the uncovered bill', () => {
    const s = fixture();
    s.accounts.push(bank({ version: 2, availableMinor: 1_870_000 }), bank({ id: 'out', includeInAvailable: false }),
      bank({ id: 'locked', liquidity: 'locked' }), bank({ id: 'delayed', liquidity: 'delayed' }));
    s.reservations = [{ id: 'hold', version: 1, status: 'active', dueOn: today, decisionId: null, amountMinor: 50_000, label: 'Reserved' }];
    s.entries = [entry({ amountMinor: -200_000 })];
    s.obligations[0].entryId = 'purchase';
    s.obligations.push({ ...s.obligations[0] }, { ...s.obligations[0], id: 'later', dueOn: '2026-12-21' },
      { ...s.obligations[0], id: 'paid', status: 'paid' }, { ...s.obligations[0], id: 'pay', kind: 'income' });
    expect(weeklyCash(s, today)).toMatchObject({ spendable: 1_620_000, unpaid: 750_000, remaining: 370_000 });
  });
  it('does not replay included manual entries, drafts or a reconciled transfer as spending', () => {
    const s = fixture();
    s.accounts = [bank({ balanceIncludesManual: true }), bank({ id: 'b', balanceMinor: 0, availableMinor: 0 })];
    s.entries = [entry({ id: 'manual', grade: 'reported' }), entry({ id: 'draft', status: 'draft' }),
      entry({ id: 'transfer', kind: 'transfer', postings: [
        { accountId: 'a', amountMinor: -18_600, id: 'debit', entryId: 'transfer', bucket: null, currency: 'INR' },
        { accountId: 'b', amountMinor: 18_600, id: 'credit', entryId: 'transfer', bucket: null, currency: 'INR' },
      ] })];
    expect(weeklyCash(s, today).remaining).toBe(430_000);
    expect(spending(s, today).todayMinor).toBe(18_600);
  });
  it('counts split purchases once and removes a reversed purchase without counting its reversal as income', () => {
    const s = fixture();
    s.entries = [entry({ id: 'before', amountMinor: -16_000 }), entry({ id: 'older', amountMinor: -96_000, valueOn: '2026-12-11' })];
    expect(spending(s, today)).toMatchObject({ todayMinor: 16_000, sevenDayMinor: 112_000 });
    const purchase = entry({ splits: [{ categoryId: 'x', amountMinor: 10_000 }, { categoryId: 'y', amountMinor: 8_600 }] });
    s.entries.push(purchase, purchase);
    expect(spending(s, today)).toMatchObject({ todayMinor: 34_600, sevenDayMinor: 130_600 });
    s.entries.push(entry({ id: 'cancel', kind: 'reversal', reversesEntryId: purchase.id, amountMinor: 18_600 }));
    expect(spending(s, today).todayMinor).toBe(16_000);
    expect(weeklyCash(s, today).remaining).toBe(414_000);
    purchase.status = 'reversed';
    expect(weeklyCash(s, today).remaining).toBe(414_000);
  });
  it('keeps missing data distinct from a real shortfall and leaves out an incomplete bar', () => {
    const s = fixture();
    s.accounts = [bank({ grade: 'missing' })];
    expect(weeklyCash(s, today).remaining).toBeNull();
    expect(render(s, false)).toContain('Check inputs');
    expect(render(s, false)).not.toContain('role="img"');
    s.accounts = [bank({ availableMinor: 500_000 })];
    expect(weeklyCash(s, today).cause).toBe('bills');
    expect(render(s, false)).toContain('Shortfall ₹9,500');
    expect(render(s, false)).toContain('Causes shortfall');
    expect(weeklyCash(s, today, s.obligations, true).remaining).toBeNull();
  });
  it('dates the calculation by the owner calendar and hides both bar and figures', () => {
    const s = fixture();
    expect(civilDay('2026-12-15T19:00:00Z', 'Asia/Kolkata')).toBe(today);
    const html = render(s, false);
    expect(html).toContain('Through Sunday · 20 Dec');
    expect(html).toContain('Spendable accounts ₹18,800. Unpaid bills ₹9,500, Your buffer ₹5,000, Remaining ₹4,300');
    expect(html).toContain('River ••42');
    expect(html).toContain('09:20');
    expect(html).not.toContain('0042');
    expect(render(s, true)).not.toMatch(/₹|River|09:20|role="img"/);
    expect(widgetCard(s, 'available', false).value).toBe('₹4,300');
  });
});

describe('Assets are distinct from spendable cash', () => {
  it('names the quote date and keeps valuation and missing cost separate', () => {
    const s = fixture();
    s.holdings = [holding({ grade: 'stale' })];
    expect(investments(s)).toMatchObject({ market: 8_460_000, cost: 8_000_000, change: 460_000 });
    expect(widgetCard(s, 'investments', false).stale).toBe(true);
    const html = render(s, false, 'investments');
    expect(html).toContain('14 Dec');
    expect(html).toContain('Update');
    expect(html).toContain('₹4,600');
    s.holdings[0].costKnown = false;
    expect(investments(s)).toMatchObject({ market: 8_460_000, cost: null, change: null });
    expect(render(s, false, 'investments')).toContain('Add cost to see this');
    s.holdings[0].grade = 'missing';
    expect(investments(s).market).toBeNull();
    expect(render(s, false, 'investments')).toContain('Missing price');
  });
  it('counts one ₹25,000 fixed deposit in two feeds and keeps even matured principal out of cash until repayment', () => {
    const s = fixture();
    s.accounts.push(bank({ id: 'fd', kind: 'fd', balanceMinor: 2_500_000, availableMinor: 2_500_000, liquidity: 'locked' }));
    s.holdings = [holding(), holding({ id: 'deposit', kind: 'fd', accountId: 'fd', costMinor: 2_500_000,
      valueMinor: 2_500_000, lockedUntil: '2026-12-15' })];
    const view = deposits(s, today, true);
    expect(view.rows).toHaveLength(1);
    expect(view.principal).toBe(2_500_000);
    expect(view.available).toBe(0);
    expect(weeklyCash(s, today).remaining).toBe(430_000);
    expect(investments(s).market).toBe(8_460_000);
    s.entries.push(entry({ id: 'repay', kind: 'transfer', amountMinor: 2_500_000, postings: [
      { id: 'out', accountId: 'fd', amountMinor: -2_500_000, bucket: null, entryId: 'repay', currency: 'INR' },
      { id: 'in', accountId: 'a', amountMinor: 2_500_000, bucket: null, entryId: 'repay', currency: 'INR' },
    ] }));
    expect(deposits(s, today, true).available).toBe(2_500_000);
    expect(weeklyCash(s, today).remaining).toBe(2_930_000);
    expect(spending(s, today).todayMinor).toBeNull();
  });
  it('requires current live commitments and keeps a same-day stale grade on the aggregate', () => {
    const s = fixture();
    s.mode = 'live';
    s.accounts[0].grade = 'stale';
    s.holdings = [holding({ grade: 'stale', asOf: at })];
    const commitments = { needs: s.obligations, other: [], incomplete: false };
    expect(trustedWorkspaceTotals(s, today, access).cash).toMatchObject({ minor: null, freshness: 'missing' });
    expect(trustedWorkspaceTotals(s, today, access, { ...commitments, incomplete: true }).cash?.minor).toBeNull();
    const complete = trustedWorkspaceTotals(s, today, access, commitments);
    expect(complete.cash).toMatchObject({ minor: 430_000, freshness: 'stale' });
    expect(complete.portfolio).toMatchObject({ minor: 8_460_000, freshness: 'stale' });
  });
  it('uses distinct IDs for equal principals, and never exposes records through the aggregate handoff', () => {
    const s = fixture();
    s.holdings = [holding({ id: 'one', instrumentId: 'one', kind: 'fd' }), holding({ id: 'two', instrumentId: 'two', kind: 'fd' })];
    expect(deposits(s, today, true).rows).toHaveLength(2);
    expect(deposits(s, today, false).rows).toEqual([]);
    const aggregates = trustedWorkspaceTotals(s, today, access);
    expect(JSON.stringify(aggregates)).not.toMatch(/River|0042|Market|Rent|accountId|instrumentId/);
    expect(aggregates.cash).toMatchObject({ minor: 430_000, unit: 'INR_minor', through: '2026-12-20' });
    expect(trustedWorkspaceTotals(s, today, { ...access, hidden: true })).toEqual({ state: 'Amount hidden' });
    expect(trustedWorkspaceTotals(s, today, { ...access, locked: true })).toEqual({ state: 'Amount hidden' });
    expect(trustedWorkspaceTotals(s, today, { ...access, granted: false })).toEqual({ state: 'Access removed' });
    expect(trustedWorkspaceTotals(s, today, { ...access, invest: false }).portfolio).toBeNull();
    expect(buildMoneyPersona().holdings.some(h => h.kind === 'fd')).toBe(true);
  });
});

// Recorded from money_snapshot; tests/mcp/sql/os-l105-money-figures.mjs keeps its shape current.
describe('A live snapshot', () => {
  const day = recorded.spending.on;
  const live = (patch: Record<string, unknown> = {}) => normalizeMoneySnapshot({ ...structuredClone(recorded), ...patch });
  const payments = (count: number) => Array.from({ length: count }, (_, i) =>
    ({ ...recorded.entries[0], id: 'payment-' + i, amountMinor: -10_000, postings: [], splits: [] }));
  const commitments = { needs: [], other: [], incomplete: false };
  beforeEach(() => { vi.useFakeTimers({ now: new Date(recorded.asOf), toFake: ['Date'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('counts a statement payment once when the balance already includes it', () => {
    const s = live();
    expect(s.entries.map(row => row.amountMinor)).toEqual([-18_600]);
    expect(weeklyCash(s, day, [], false)).toMatchObject({ spendable: 411_400, remaining: 411_400 });
    expect(trustedWorkspaceTotals(s, day, access, commitments).cash).toMatchObject({ minor: 411_400, freshness: 'current' });
    expect(widgetCard(s, 'available', false, weeklyCash(s, day, [], false)).value).toBe('₹4,114');
  });
  it('shows the complete spending total beyond the 50 listed entries', () => {
    const s = live({ entries: payments(50), spending: { on: day, todayMinor: 600_000, sevenDayMinor: 600_000, monthMinor: 600_000 } });
    expect(spending(s, day)).toEqual({ todayMinor: 600_000, sevenDayMinor: 600_000, monthMinor: 600_000 });
    expect(widgetCard(s, 'spending', false).value).toBe('₹6,000');
    expect(trustedWorkspaceTotals(s, day, access, commitments).spend?.minor).toBe(600_000);
  });
  it('gives no total when the listed entries can be incomplete', () => {
    const full = live({ entries: payments(50), spending: undefined });
    expect(spending(full, day)).toEqual({ todayMinor: null, sevenDayMinor: null, monthMinor: null });
    expect(widgetCard(full, 'spending', false)).toMatchObject({ value: 'Check inputs', missing: true });
    // A total from another day is not reused, and fewer than 50 entries are complete.
    const short = live({ entries: payments(49), spending: { ...recorded.spending, on: '2026-12-21' } });
    expect(spending(short, day).monthMinor).toBe(490_000);
    // Listed entries start with the month, so a week that begins earlier has no total.
    const early = live({ entries: payments(1).map(row => ({ ...row, valueOn: '2026-12-02' })), spending: undefined });
    expect(spending(early, '2026-12-02')).toEqual({ todayMinor: 10_000, sevenDayMinor: null, monthMinor: 10_000 });
  });
  it('counts scheduled bills from the complete list, not from a full page', () => {
    const bill = { version: 1, accountId: null, amountMinor: 1_000, dueOn: '2026-11-01', kind: 'bill', label: 'Rent',
      grade: 'reported', status: 'paid', autopay: false, seriesId: null };
    const paid = Array.from({ length: 50 }, (_, i) => ({ ...bill, id: 'paid-' + i }));
    const s = live({ obligations: paid });
    expect(widgetCard(s, 'bills', false).value).toBe('Check inputs');
    const listed = live({ obligations: [...paid, { ...bill, id: 'one', status: 'scheduled', dueOn: '2026-12-24' },
      { ...bill, id: 'two', status: 'scheduled', dueOn: '2027-01-24' }, { ...bill, id: 'pay', kind: 'income', status: 'scheduled' },
      { ...bill, id: 'inferred', version: 0, status: 'scheduled' }] }).obligations;
    expect(widgetCard(s, 'bills', false, undefined, true, listed).value).toBe('2 scheduled');
    expect(widgetCard(live({ obligations: [{ ...bill, id: 'one', status: 'scheduled' }] }), 'bills', false).value).toBe('1 scheduled');
  });
  it('takes off a hold that the 50 listed reservations leave out', () => {
    const released = Array.from({ length: 50 }, (_, i) => ({ id: 'hold-' + i, version: 2, label: 'Reserved', amount_minor: 1_000,
      due_on: '2026-12-01', status: 'released', decision_id: null }));
    const held = { id: 'held', version: 1, label: 'Reserved', amountMinor: 40_000, dueOn: '2026-12-24', status: 'active', decisionId: null };
    const s = live({ reservations: released, totals: { ...recorded.totals, holds: [held] } });
    expect(weeklyCash(s, day, [], false)).toMatchObject({ spendable: 371_400, remaining: 371_400, holds: [{ amountMinor: 40_000 }] });
    expect(widgetCard(s, 'available', false, weeklyCash(s, day, [], false)).value).toBe('₹3,714');
    expect(trustedWorkspaceTotals(s, day, access, commitments).cash?.minor).toBe(371_400);
    const cash = weeklyCash(live({ reservations: released, totals: undefined }), day, [], false);
    expect(cash).toMatchObject({ spendable: null, remaining: null });
    expect(widgetCard(s, 'available', false, cash)).toMatchObject({ value: 'Check inputs', missing: true });
    expect(weeklyCash(live({ reservations: released.slice(1), totals: undefined }), day, [], false).remaining).toBe(411_400);
  });
  it('values every holding, and says when the list is shorter than the total', () => {
    const priced = (id: string, kind: string) => ({ id, version: 1, account_id: 'broker', instrument_id: id, label: 'Fund ' + id, kind,
      asset_class: 'equity', units: '1', price: '1000', value_minor: 100_000, cost_minor: 90_000, cost_known: true, grade: 'confirmed',
      as_of: recorded.asOf, locked_until: kind === 'fd' ? '2026-12-25' : null });
    const listed = Array.from({ length: 50 }, (_, i) => priced(String(i), 'mutual_fund'));
    const portfolio = { holdings: 60, valueMinor: 6_000_000, costMinor: 5_400_000, asOf: recorded.asOf, stale: true };
    const s = live({ holdings: listed, totals: { ...recorded.totals, portfolio, deposits: [priced('deposit', 'fd')] } });
    expect(investments(s)).toMatchObject({ count: 60, market: 6_000_000, cost: 5_400_000, change: 600_000, stale: true });
    expect(widgetCard(s, 'investments', false)).toMatchObject({ value: '₹60,000', stale: true });
    expect(trustedWorkspaceTotals(s, day, access, commitments).portfolio).toMatchObject({ minor: 6_000_000, freshness: 'stale' });
    expect(render(s, false, 'investments')).toContain('Showing 50 of 60 holdings.');
    expect(render(s, false, 'investments')).not.toContain('role="img"');
    expect(deposits(s, day, true)).toMatchObject({ principal: 2_590_000, available: 0, next: '2026-12-25' });
    const older = live({ holdings: listed, totals: undefined });
    expect(investments(older)).toMatchObject({ market: null, cost: null, change: null });
    expect(widgetCard(older, 'investments', false)).toMatchObject({ value: 'Check inputs', missing: true });
    expect(deposits(older, day, true)).toMatchObject({ principal: null, available: null, next: null });
    expect(investments(live({ holdings: listed.slice(1), totals: undefined })).market).toBe(4_900_000);
    expect(render(live({ holdings: listed.slice(1), totals: undefined }), false, 'investments')).not.toContain('Showing');
  });
  it('keeps a fixed deposit as a deposit with its principal and terms', () => {
    const s = live();
    expect(s.accounts.map(row => row.kind)).toEqual(['bank', 'fd']);
    expect(deposits(s, day, true)).toMatchObject({ principal: 2_500_000, available: 0, rows: [{ principal: 2_500_000 }] });
    expect(widgetCard(s, 'deposits', false).value).toBe('1 deposit');
    expect(productCandidates(s.accounts, 'my lake deposit').map(row => row.label)).toContain('Lake deposit');
    expect(weeklyCash(s, day, [], false).accounts).toHaveLength(1);
  });
});
