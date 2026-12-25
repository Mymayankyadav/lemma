import { describe, expect, it } from 'vitest';
import type { Entry, MoneySnapshot } from '../../../src/data/money/contract';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import { moneyFact } from '../../../src/data/money/value';
import { parseMoneyIntent } from '../../../src/features/search/moneyIntent';
import { moneyProvider } from '../../../src/features/search/moneyProvider';

const today = '2026-12-08';
const asOf = `${today}T12:00:00Z`;
const november = { fromOn: '2026-11-01', toOn: '2026-11-30', label: 'November 2026' };

function entry(id: string, merchantText: string, amountMinor: number, valueOn: string, categoryId: string,
  overrides: Partial<Entry> = {}): Entry {
  return { id, merchantText, amountMinor, valueOn, categoryId, version: 1, accountId: 'bank', currency: 'INR',
    kind: amountMinor > 0 ? 'income' : 'expense', status: 'posted', noteText: '', grade: 'reported', createdAt: `${valueOn}T10:00:00Z`,
    reversesEntryId: null, postings: [], splits: [], ...overrides };
}

async function snapshot(): Promise<MoneySnapshot> {
  const base = await createDemoMoneyApi().snapshot();
  return { ...base, asOf, settings: { ...base.settings, blurAmounts: false, timeZone: 'Asia/Kolkata' },
    availableNow: moneyFact(150_000, asOf), safeToSpend: moneyFact(100_000, asOf),
    categories: [{ id: 'food', label: 'Food', essential: true, kind: 'expense' }, { id: 'travel', label: 'Travel', essential: false },
      { id: 'salary', label: 'Salary', essential: false, kind: 'income' }],
    obligations: [
      { id: 'bill-a', version: 1, label: 'Electricity', dueOn: '2026-12-10', amountMinor: 120_000,
        accountId: null, kind: 'bill', status: 'scheduled', autopay: false, seriesId: null, grade: 'reported' },
      { id: 'bill-b', version: 1, label: 'Credit card', dueOn: '2026-12-11', amountMinor: 130_000,
        accountId: null, kind: 'card_due', status: 'scheduled', autopay: false, seriesId: null, grade: 'reported' },
    ],
    entries: [entry('a', 'Swiggy', -386_00, '2026-11-28', 'food'), entry('b', 'Uber', -200_00, '2026-11-24', 'travel'),
      entry('c', 'Zomato', -249_00, '2026-11-26', 'travel', { splits: [{ categoryId: 'food', amountMinor: -149_00 }, { categoryId: 'travel', amountMinor: -100_00 }] }),
      entry('d', 'Employer', 40_000_00, '2026-11-28', 'salary'), entry('e', 'Swiggy', -500_00, '2026-11-29', 'food', { status: 'reversed' }),
      entry('f', 'Swiggy', -50_00, '2026-12-01', 'food'), entry('g', 'Uber Eats', -100_00, '2026-11-20', 'food')],
  };
}

describe('Money query patterns', () => {
  it('parses expense and income periods and distinguishes a category from a payee', () => {
    expect(parseMoneyIntent('how much did I spend on food in november', today)).toEqual({ kind: 'activity', flow: 'expense', period: november,
      filter: { kind: 'category-or-payee', text: 'food' } });
    expect(parseMoneyIntent('spent at Uber in the last 30 days', today)).toMatchObject({ kind: 'activity', flow: 'expense',
      period: { fromOn: '2026-11-09', toOn: today }, filter: { kind: 'payee', text: 'Uber' } });
    expect(parseMoneyIntent('total income last month', today)).toMatchObject({ kind: 'activity', flow: 'income', period: november });
    expect(parseMoneyIntent('income from Employer in November', today)).toMatchObject({ kind: 'activity', flow: 'income', filter: { kind: 'payee', text: 'Employer' } });
    expect(parseMoneyIntent('spent on food since Diwali', today)).toMatchObject({ kind: 'activity', period: { fromOn: '2026-11-08', toOn: today } });
    expect(parseMoneyIntent('spent on food since Diwali 2034', today)).toBeNull();
  });
  it('parses balance, safe-to-spend, upcoming bills, last payment and purchase checks', () => {
    expect(parseMoneyIntent('what is my balance', today)).toMatchObject({ kind: 'balance' });
    expect(parseMoneyIntent('balance in cash', today)).toEqual({ kind: 'balance', account: 'cash' });
    expect(parseMoneyIntent('safe to spend', today)).toEqual({ kind: 'safe-to-spend' });
    expect(parseMoneyIntent('what are my next bills?', today)).toEqual({ kind: 'bills' });
    expect(parseMoneyIntent('when was my last payment to Uber', today)).toEqual({ kind: 'last-payment', payee: 'Uber' });
    expect(parseMoneyIntent('can I afford ₹2,000 headphones?', today)).toEqual({ kind: 'afford', amountMinor: 200_000, item: 'headphones' });
  });
});

describe('Money snapshot answers', () => {
  it('totals matching posted entries and only the relevant category splits', async () => {
    const access = { enabled: true, locked: false, snapshot: await snapshot() };
    const query = moneyProvider('how much did I spend on food in november', access, true).rows;
    expect(query[0]).toMatchObject({ group: 'Money', title: '₹635 spent on Food', subtitle: 'November 2026 · 3 entries', intent: true });
    expect(query.slice(1).map(row => row.title)).toEqual(['Swiggy', 'Zomato', 'Uber Eats']);
    expect(query[2].subtitle).toContain('₹149');
    expect(moneyProvider('income from employer last month', access, true).rows[0].title).toBe('₹40,000 received from employer');
    expect(moneyProvider('spent at uber last month', access, true).rows[0].title).toBe('₹300 spent at uber');
  });
  it('uses the current balances and bills and hands off affordability without URL query text', async () => {
    const access = { enabled: true, locked: false, snapshot: await snapshot() };
    const forQuery = (query: string) => moneyProvider(query, access, true).rows;
    expect(forQuery('my balance')[0].title).toBe('Available balance · ₹1,500');
    expect(forQuery('safe to spend')[0].title).toBe('Safe to spend · ₹1,000');
    expect(forQuery('next bills')[0]).toMatchObject({ title: 'Electricity · ₹1,200', subtitle: 'Next due Thu, 10 Dec 2026' });
    expect(forQuery('last payment to uber')[0]).toMatchObject({ title: 'Last payment to Uber · ₹200', action: { to: '/money/spend/e/b' } });
    expect(forQuery('can I afford ₹2,000 headphones')[0]).toMatchObject({ title: 'Check whether you can afford headphones',
      action: { to: '/money/ask', state: { text: 'Can I afford ₹2000 headphones', decisionKind: 'purchase' } }, remember: false });
    expect(forQuery('estimate a future budget')[0]).toMatchObject({ action: { to: '/money/ask' } });
  });
  it('takes bills from the complete list when the snapshot page is full', async () => {
    const data = await snapshot(), [later] = data.obligations;
    const obligations = Array.from({ length: 50 }, (_, i) => ({ ...later, id: `paid${i}`, dueOn: '2026-10-01', status: 'paid' as const }));
    const access = { enabled: true, locked: false, snapshot: { ...data, mode: 'live' as const, obligations } };
    const title = (extra: object) => moneyProvider('next bills', { ...access, ...extra }, true).rows[0].title;
    expect(title({ bills: [...obligations, later] })).toBe('Electricity · ₹1,200');
    expect(title({ bills: obligations })).toBe('No upcoming bills');
    expect(title({})).toBe('No upcoming bills in the available snapshot');
    expect(title({ snapshot: { ...access.snapshot, obligations: obligations.slice(1) } })).toBe('No upcoming bills');
    expect(moneyProvider('electricity', { ...access, bills: [later] }, false).privateMatch).toBe(true);
  });
  it('masks visible amounts and does not expose locked snapshot data or claim truncated totals', async () => {
    const data = await snapshot();
    const access = { enabled: true, locked: false, snapshot: data, hidden: true };
    const masked = moneyProvider('spent on food last month', access, true).rows;
    expect(masked[0].title).toBe('₹ ••••• spent on Food');
    expect(masked[1].subtitle).toMatch(/^₹ •••••/);
    expect(moneyProvider('my balance', { ...access, locked: true }, true).rows).toEqual([]);
    expect(moneyProvider('my balance', { ...access, enabled: false }, true).rows).toEqual([]);
    const entries = Array.from({ length: 50 }, (_, i) => entry(`partial${i}`, 'Swiggy', -100_00, '2026-11-02', 'food'));
    const partial = moneyProvider('spent on food last month', { ...access, hidden: false, snapshot: { ...data, mode: 'live', entries } }, true).rows;
    expect(partial[0]).toMatchObject({ title: 'At least ₹5,000 spent on Food', subtitle: 'November 2026 · 50 entries in the available snapshot' });
  });
});
