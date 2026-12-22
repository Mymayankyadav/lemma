import { afterEach, describe, expect, it } from 'vitest';
import { buildMoneyPersona } from '../../../src/data/money/persona';
import type { MoneyAccrualAccount } from '../../../src/data/money/accrual-inputs';
import { addDays } from '../../../src/lib/calendar';
import { approveVersion, datedEstimate, estimateInput, otherSources, previewVersion, productCandidates, ratePpm, readTerms, validRule,
  type EstimateInput, type ProductRule, type TermVersion } from '../../../src/data/money/terms';

const accountId = 'savings';
const rule = (changes: Partial<ProductRule> = {}): ProductRule => ({
  issuer: 'River', product: 'Personal savings', page: 3, documentOn: '2026-12-01', retrievedOn: '2026-12-03',
  from: '2026-12-01', until: null, validThrough: null, eligibility: 'closing', method: 'whole',
  cadence: 'quarterly', dayCount: 'actual/365', rounding: 'daily', slabs: [{ lowerMinor: 0, ratePpm: ratePpm('3.65') }],
  replaces: [], ...changes,
});
const version = (changes: Partial<ProductRule> = {}, revision = 1): TermVersion => ({
  id: String(revision), revision, accountId, approvedAt: '2026-12-16T00:00:00Z', rule: rule(changes),
});
const vector: EstimateInput = {
  accountId, asOf: '2026-12-16', closedOn: null,
  days: [14, 15, 16].map(n => ({ on: '2026-12-' + n, closingMinor: 1_000_000, principalMinor: null })),
  credits: [],
};
const revision = version({ from: '2026-12-15', slabs: [{ lowerMinor: 0, ratePpm: ratePpm('4.38') }], replaces: ['1'] }, 2);

describe('Dated account terms', () => {
  afterEach(() => sessionStorage.removeItem('lemma.money.terms.default'));
  it('matches owner accounts without inventing a product from a name or picking an ambiguous bank', () => {
    const snapshot = buildMoneyPersona(), before = structuredClone(snapshot);
    expect(productCandidates(snapshot.accounts, 'I have a HDFC account')).toHaveLength(1);
    expect(productCandidates(snapshot.accounts, 'Another bank')).toEqual([]);
    expect(productCandidates([...snapshot.accounts, { ...snapshot.accounts[0], id: 'two' }], 'HDFC')).toHaveLength(2);
    expect(snapshot).toEqual(before);
    expect(validRule(rule({ product: '' }))).toBe(false);
    expect(validRule(rule({ page: 0 }))).toBe(false);
    expect(validRule(rule({ documentOn: '2026-12-07' }))).toBe(false);
    expect(() => ratePpm('3.12345')).toThrow();
  });
  it('reproduces the exact mid-month vector and counts the matching credit as one movement', () => {
    const original = [version()];
    const before = datedEstimate(vector, original);
    expect(before.estimatedMinor).toBe(300);
    const input = { ...vector, credits: [{ on: vector.asOf, amountMinor: 340 }] };
    const after = datedEstimate(input, [...original, revision]);
    expect(after.rows.map(r => r.dailyMinor)).toEqual([100, 120, 120]);
    expect(after).toMatchObject({ estimatedMinor: 340, creditedMinor: 340, outstandingMinor: 0, versions: ['1', '2'] });
    expect(after.credits).toHaveLength(1);
    expect(datedEstimate(after.inputs, [...original, revision])).toEqual(after);
    expect(datedEstimate(vector, original)).toEqual(before);
    expect(input.credits).toEqual([{ on: vector.asOf, amountMinor: 340 }]);
  });
  it('keeps different banks and credit cycles separate from daily accrual', () => {
    const monthly = { ...version({ issuer: 'Harbour', cadence: 'monthly' }), accountId: 'other-bank' };
    const history = [version(), monthly];
    expect(datedEstimate(vector, history).estimatedMinor).toBe(300);
    const other = datedEstimate({ ...vector, accountId: 'other-bank' }, history);
    expect(other.estimatedMinor).toBe(300);
    expect(other.credits).toEqual([]);
    expect(monthly.rule.cadence).toBe('monthly');
    expect(history[0].rule.cadence).toBe('quarterly');
  });
  it('excludes missing days, groups gaps and never fills a missing balance with zero', () => {
    const gap = datedEstimate(vector, [version({ from: '2026-12-16' })]);
    expect(gap.estimatedMinor).toBe(100);
    expect(gap.skipped).toEqual([{ from: '2026-12-14', until: '2026-12-15', reason: 'missing' }]);
    const absent = datedEstimate({ ...vector, days: vector.days.map(day => ({ ...day, closingMinor: null })) }, [version()]);
    expect(absent.estimatedMinor).toBeNull();
    expect(absent.skipped[0].reason).toBe('balance');
    expect(datedEstimate(vector, []).estimatedMinor).toBeNull();
  });
  it('suspends conflicting or stale rules and resolves an approved bounded correction only inside its dates', () => {
    const conflict = datedEstimate(vector, [version(), version({ issuer: 'Other issuer' }, 2)]);
    expect(conflict.estimatedMinor).toBeNull();
    expect(conflict.skipped[0].reason).toBe('conflict');
    expect(datedEstimate(vector, [version({ validThrough: '2026-12-15' })]).estimatedMinor).toBeNull();
    const bounded = { ...revision, rule: { ...revision.rule, until: '2026-12-15' } };
    expect(datedEstimate(vector, [version(), bounded]).rows.map(day => day.version)).toEqual(['1', '2', '1']);
  });
  it('distinguishes a whole-balance rate from a marginal tier on the exact slab boundary', () => {
    const slabs = [{ lowerMinor: 0, ratePpm: 36500 }, { lowerMinor: 1_000_000, ratePpm: 73000 }];
    expect(datedEstimate(vector, [version({ slabs, method: 'whole' })]).estimatedMinor).toBe(600);
    expect(datedEstimate(vector, [version({ slabs, method: 'marginal' })]).estimatedMinor).toBe(300);
    expect(validRule(rule({ slabs: slabs.slice(1) }))).toBe(false);
  });
  it('handles leap days, the chosen rounding interval, and early deposit closure', () => {
    const leap = { ...vector, asOf: '2028-03-01', closedOn: '2028-03-01',
      days: ['2028-02-28', '2028-02-29', '2028-03-01'].map(on => ({ on, closingMinor: null, principalMinor: 3_660_000 })) };
    const schedule = version({ eligibility: 'principal', dayCount: 'actual/actual', cadence: 'maturity' });
    const result = datedEstimate(leap, [schedule]);
    expect(result.rows.map(r => r.dailyMinor)).toEqual([365, 365]);
    expect(result.estimatedMinor).toBe(730);
    const fractional = { ...vector, days: vector.days.map(row => ({ ...row, closingMinor: 5000 })) };
    expect(datedEstimate(fractional, [version({ rounding: 'period' })]).estimatedMinor).toBe(2);
    expect(datedEstimate(fractional, [version()]).estimatedMinor).toBe(0);
  });
  it('uses a dated observation only on its civil day and never changes the source ledger', () => {
    const snapshot = buildMoneyPersona(), original = structuredClone(snapshot);
    const known = estimateInput(snapshot.accounts[0], snapshot, '2026-11-28');
    expect(known.days[0].closingMinor).toBe(snapshot.accounts[0].balanceMinor);
    const next = estimateInput(snapshot.accounts[0], snapshot, '2026-11-29');
    expect(next.days[0].closingMinor).toBeNull();
    expect(snapshot).toEqual(original);
  });
  it('previews and approves immutably, deduplicates a lost response, and rejects an older review', async () => {
    const first = previewVersion([], accountId, rule(), vector.asOf);
    expect(await readTerms('demo')).toEqual([]);
    const approved = await approveVersion('demo', first);
    expect(await approveVersion('demo', first)).toEqual(approved);
    expect(() => previewVersion(approved, accountId, rule(), vector.asOf)).toThrow('Already recorded');
    const pending = previewVersion(approved, accountId, revision.rule, vector.asOf);
    expect(datedEstimate(vector, await readTerms('demo')).estimatedMinor).toBe(300);
    expect(datedEstimate(vector, [...approved, pending]).estimatedMinor).toBe(340);
    const newer = await approveVersion('demo', pending);
    expect(newer[0]).toEqual(approved[0]);
    expect(datedEstimate(vector, newer).estimatedMinor).toBe(340);
    await expect(approveVersion('demo', { ...pending, id: 'another' })).rejects.toThrow('Review newer terms');
  });
});

it('derives the covered daily closing balances from complete movements and stops on the closure day', () => {
  const snapshot = buildMoneyPersona(), account = snapshot.accounts[0];
  const input = estimateInput(account, snapshot, '2026-12-16', {
    fromOn: '2026-12-14', asOfOn: '2026-12-16', rates: [],
    accounts: [{ id: account.id, kind: 'savings', openedOn: null, asOf: '2026-12-16', openingMinor: 1_000_000,
      grade: 'confirmed', balanceMinor: 1_025_000, movementsComplete: true, terms: null, epfPassbook: null, posted: [],
      movements: [{ on: '2026-12-15', amountMinor: 25_000 }] }],
  }, '2026-12-16');
  expect(input.days.map(d => d.closingMinor)).toEqual([1_000_000, 1_025_000, 1_025_000]);
  expect(datedEstimate(input, [{ ...version(), accountId: account.id }]).rows).toHaveLength(2);
});

/** Complete reconciled movements for one account, as money_accrual_inputs sends them. */
const ledger = (id: string, asOf: string, movements: { on: string; amountMinor: number }[], patch: Partial<MoneyAccrualAccount> = {}) => ({
  fromOn: '2025-04-01', asOfOn: asOf, rates: [],
  accounts: [{ id, kind: 'savings', openedOn: '2026-04-01', asOf, openingMinor: 0, grade: 'reported' as const, movementsComplete: true, terms: null,
    epfPassbook: null, posted: [], balanceMinor: movements.reduce((sum, row) => sum + row.amountMinor, 0), movements, ...patch }],
});
describe('Credits count only on the days the terms cover', () => {
  const snapshot = buildMoneyPersona(), account = snapshot.accounts[0], asOf = '2026-07-20';
  const terms = (changes: Partial<ProductRule>, id = 1) => ({ ...version({ documentOn: '2026-06-01', retrievedOn: '2026-06-02', from: '2026-07-01', ...changes }, id), accountId: account.id });
  const estimate = (credits: { on: string; amountMinor: number }[], versions = [terms({})], closedOn: string | null = null) => {
    const paid = credits.reduce((sum, row) => sum + row.amountMinor, 0);
    const data = ledger(account.id, asOf, [{ on: '2026-04-01', amountMinor: 1_010_000 - paid }, ...credits],
      { posted: credits.map(row => ({ ...row, source: 'reported' })), credits });
    return datedEstimate(estimateInput(account, snapshot, asOf, data, closedOn), versions);
  };
  it.each([1_000, 10_000])('leaves %s paise of interest from before the terms out of the estimate', amountMinor => {
    const result = estimate([{ on: '2026-06-30', amountMinor }]);
    expect(result).toMatchObject({ estimatedMinor: 2020, creditedMinor: 0, outstandingMinor: 2020, checkCredits: false });
    expect(result.credits).toEqual([{ on: '2026-06-30', amountMinor }]);
  });
  it('takes both ends of the range, and neither day beside it', () => {
    const bounded = [terms({ until: '2026-07-10' })];
    const credited = (on: string, versions = bounded) => estimate([{ on, amountMinor: 1 }], versions).creditedMinor;
    expect(['2026-06-30', '2026-07-01', '2026-07-10', '2026-07-11'].map(on => credited(on))).toEqual([0, 1, 1, 0]);
    // A gap between two versions is not covered. Adjoining versions leave no gap.
    const later = (from: string) => [...bounded, terms({ from }, 2)];
    expect([credited('2026-07-11', later('2026-07-13')), credited('2026-07-13', later('2026-07-13'))]).toEqual([0, 1]);
    expect([credited('2026-07-10', later('2026-07-11')), credited('2026-07-11', later('2026-07-11'))]).toEqual([1, 1]);
  });
  it('counts the credit of the closure day and none after it', () => {
    expect(estimate([{ on: '2026-07-10', amountMinor: 5 }], undefined, '2026-07-10').creditedMinor).toBe(5);
    expect(estimate([{ on: '2026-07-11', amountMinor: 5 }], undefined, '2026-07-10').creditedMinor).toBe(0);
  });
  it('gives no outstanding figure when some credits may be missing', () => {
    const daily = Array.from({ length: 111 }, (_, i) => ({ on: addDays('2026-04-01', i), amountMinor: 1 }));
    const live = { ...snapshot, mode: 'live' as const };
    const data = (patch: Partial<MoneyAccrualAccount>) => ledger(account.id, asOf, daily, { posted: daily.slice(0, 100).map(row => ({ ...row, source: 'reported' })), ...patch });
    const result = (patch: Partial<MoneyAccrualAccount>) => datedEstimate(estimateInput(account, live, asOf, data(patch)), [terms({ slabs: [{ lowerMinor: 0, ratePpm: 1_000_000 }] })]);
    expect(result({ credits: daily })).toMatchObject({ creditedMinor: 20, outstandingMinor: expect.any(Number) });
    expect(result({}).outstandingMinor).toBeNull();
  });
});
describe('A deposit is estimated from its first day', () => {
  const snapshot = buildMoneyPersona(), asOf = '2026-12-16';
  const account = { ...snapshot.accounts[0], id: 'fd', kind: 'fd' as const, balanceMinor: 1_000_000, grade: 'reported' as const, asOf: asOf + 'T04:00:00Z' };
  const recorded = { id: 'rule', version: 1, annualRate: 0.0365, compounding: 'simple' as const, dayCount: 'actual_365' as const,
    startedOn: '2026-12-10', maturityOn: '2027-12-10', principalMinor: 900_000 };
  const estimate = (patch: Partial<MoneyAccrualAccount>, kind: 'fd' | 'rd' = 'fd', openedOn = '2026-12-14') => datedEstimate(estimateInput({ ...account, kind }, snapshot, asOf,
    ledger('fd', asOf, [{ on: openedOn < '2025-04-01' ? '2025-04-01' : openedOn, amountMinor: 1_000_000 }], { kind, openedOn, ...patch })),
    [{ ...version({ from: '2025-01-01', eligibility: 'principal' }), accountId: 'fd' }]);
  it('uses the complete ledger without recorded dates, and the recorded principal inside them', () => {
    expect(estimate({}).rows.map(row => [row.on, row.balanceMinor])).toEqual([14, 15, 16].map(n => ['2026-12-' + n, 1_000_000]));
    const dated = estimate({ terms: recorded });
    expect([dated.rows.length, dated.rows[0], dated.skipped]).toEqual([7, { on: '2026-12-10', version: '1', balanceMinor: 900_000, dailyMinor: 90 }, []]);
    expect(estimate({ terms: { ...recorded, maturityOn: '2026-12-15' } }).skipped).toEqual([{ from: '2026-12-16', until: '2026-12-16', reason: 'balance' }]);
  });
  it('names the days a ledger cannot show, and takes instalments from the ledger alone', () => {
    const monthly = estimate({ terms: recorded }, 'rd');
    expect(monthly.rows.map(row => row.balanceMinor)).toEqual([1_000_000, 1_000_000, 1_000_000]);
    expect(monthly.skipped).toEqual([{ from: '2026-12-10', until: '2026-12-13', reason: 'balance' }]);
    expect(estimate({}, 'fd', '2025-03-30').skipped).toEqual([{ from: '2025-03-30', until: '2025-03-31', reason: 'balance' }]);
    expect(estimate({ movementsComplete: false })).toMatchObject({ estimatedMinor: null, skipped: [{ from: '2026-12-14', until: asOf, reason: 'balance' }] });
    expect(estimateInput({ ...account, grade: 'confirmed' }, snapshot, asOf).days).toEqual([{ on: asOf, closingMinor: null, principalMinor: null }]);
  });
});
describe('Two sources', () => {
  const river = previewVersion([], accountId, rule(), '2026-12-16');
  const other = rule({ issuer: 'Another source', slabs: [{ lowerMinor: 0, ratePpm: ratePpm('7.3') }] });
  it('stay beside each other unless the owner says that the new one replaces the old one', () => {
    expect(otherSources([river], accountId, other)).toEqual([river]);
    const beside = previewVersion([river], accountId, other, '2026-12-16');
    expect(beside.rule.replaces).toEqual([]);
    expect(datedEstimate(vector, [river, beside])).toMatchObject({ estimatedMinor: null, skipped: [{ reason: 'conflict' }] });
    expect(() => previewVersion([river, beside], accountId, other, '2026-12-16')).toThrow('Already recorded');
    const settled = previewVersion([river, beside], accountId, other, '2026-12-16', true);
    expect(settled.rule.replaces).toEqual([river.id, beside.id]);
    expect(datedEstimate(vector, [river, beside, settled]).estimatedMinor).toBe(600);
    expect(otherSources([river, beside, settled], accountId, rule({ issuer: 'another  Source' }))).toEqual([]);
  });
  it('ask only while the other terms still apply on some day of the new ones', () => {
    expect(otherSources([river], accountId, rule({ product: 'Salary account' }))).toEqual([river]);
    expect(otherSources([river], accountId, rule({ issuer: 'RIVER' }))).toEqual([]);
    expect(previewVersion([river], accountId, rule({ issuer: 'RIVER', from: '2026-12-15' }), '2026-12-16').rule.replaces).toEqual([river.id]);
    expect(otherSources([river], accountId, rule({ issuer: 'Another source', from: '2026-11-01', until: '2026-11-30' }))).toEqual([]);
    const month = previewVersion([river], accountId, { ...other, until: '2026-12-31' }, '2026-12-16', true);
    expect(otherSources([river, month], accountId, { ...other, until: '2026-12-31' })).toEqual([]);
    expect(otherSources([river, month], accountId, other)).toEqual([river]);
  });
});

it('locks local candidate text and approval buttons behind the existing amount mask', async () => {
  const { createElement: el } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MemoryRouter } = await import('react-router');
  const { CheckTerms, ProductDraft } = await import('../../../src/features/money/terms/CheckTerms');
  const { MoneyPrivacyProvider } = await import('../../../src/features/money/components');
  const snapshot = buildMoneyPersona(), account = snapshot.accounts[0];
  const screen = (blur: boolean) => renderToStaticMarkup(el(MemoryRouter, {},
    el(MoneyPrivacyProvider, { blur, children: el('section', {}, el(ProductDraft, { snapshot }), el(CheckTerms, { snapshot, account })) })));
  expect(screen(true)).not.toMatch(/Bank or product|Check terms|HDFC|₹|Export account terms/);
  expect(screen(false)).toContain('Bank or product');
  expect(screen(false)).toContain('Check terms');
  expect(screen(false)).toContain('Export account terms');
});
