import { afterEach, describe, expect, it } from 'vitest';
import { buildMoneyPersona } from '../../../src/data/money/persona';
import { approveVersion, datedEstimate, estimateInput, previewVersion, productCandidates, ratePpm, readTerms, validRule,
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
