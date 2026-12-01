import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseMoneyCapture } from '../../../src/data/money/capture';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import { buildMoneyPersona, moneyId } from '../../../src/data/money/persona';
import { makeMoneyCommand, minor, parseMoney } from '../../../src/data/money/value';
import { isOfflineKey, scrubOfflineData } from '../../../src/lib/offline-cache';
import { routeShare } from '../../../src/platform/share';
import { normalizeMoneySnapshot } from '../../../src/data/money/api';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-28T12:25:00Z')); });
afterEach(() => vi.useRealTimers());

describe('exact money boundaries', () => {
  it.each([
    ['0.29', 29], ['₹450', 45000], ['Rs. 1,234.56', 123456], ['INR 1,00,000', 10000000],
    ['1.25k', 125000], ['1.5 lakh', 15000000], ['2 cr', 2000000000], ['-9.99', -999],
  ])('parses %s without floating point multiplication', (value, expected) => expect(parseMoney(value)).toBe(expected));
  it.each(['1.234', '1,2', 'NaN', 'Infinity', '900719925474099.99', '1e4'])('rejects ambiguous or unsafe %s', value => expect(() => parseMoney(value)).toThrow());
  it('rejects fractional, unsafe and nonnumeric paise', () => {
    for (const value of [1.2, Number.MAX_SAFE_INTEGER + 1, '12.4', null]) expect(() => minor(value)).toThrow();
  });
});

describe('local capture with editable inferences', () => {
  const persona = buildMoneyPersona();
  const examples: [string, number | null][] = [
    ['₹450 gel pens', -45000], ['Rs 120 chai cash', -12000], ['INR 80 metro', -8000], ['120 ki chai cash', -12000],
    ['₹१२० चाय नकद', -12000], ['₹५०० दूध', -50000], ['₹1,200 groceries UPI', -120000], ['2 pens for ₹50', -5000],
    ['2026-11-27 ₹150 bus', -15000], ['₹80 bus 2026-11-27', -8000], ['paid 250 for lunch', -25000], ['spent 450 pens', -45000],
    ['received 200 refund', 20000], ['salary ₹62,000 credited', 6200000], ['refund Rs. 999.90', 99990], ['₹40 वापस मिले', 4000],
    ['got 500 from Rahul', 50000], ['got Rs. 500 from Rahul', 50000], ['got 2 pens from Rahul for 50', -5000],
    ['1.5k books', -150000], ['2 lakh rent', -20000000], ['₹0.29 tea', -29], ['₹5,50,000 laptop', -55000000],
    ['₹450 pens **1234', -45000], ['₹450 pens xxxx1234', -45000], ['**1234 ₹75 snack', -7500], ['2026-11-28 120 cash', -12000],
    ['2 pens 450', null], ['₹100 or ₹200', null], ['₹120 Rs 500', null], ['₹1.234 chai', null], ['₹1,2 milk', null],
    ['2 pens 120/-', -12000], ['2 pens 120 rs', -12000],
    ['a pen', null], ['120 ki coffee', -12000], ['₹120 kg rice', -12000], ['₹120 litre milk', -12000],
    ['₹2.5k headphones', -250000], ['₹90 yesterday auto', -9000], ['Rs.80 bus', -8000], ['INR80 tea', -8000],
    ['cash 60 coffee', -6000], ['paid 2.5k credit card', -250000], ['₹-40 refund', 4000], ['₹900719925474099.99 pen', null],
  ];
  it.each(examples)('%s', (text, expected) => expect(parseMoneyCapture(text, persona.accounts, persona.categories, '2026-11-28').amountMinor).toBe(expected));
  it('does not silently decide the meaning of कल or an ambiguous account', () => {
    const capture = parseMoneyCapture('₹120 कल chai', persona.accounts, persona.categories, '2026-11-28');
    expect(capture.valueOn).toBe('2026-11-28'); expect(capture.accountId).toBeNull();
    expect(capture.warnings.some(message => message.includes('कल'))).toBe(true);
  });
  it('prefers the specific live category and preserves the received counterparty', () => {
    const categories = [
      { id: 'food', label: 'Food', essential: true, kind: 'expense' as const },
      { id: 'chai', label: 'Chai & snacks', essential: false, kind: 'expense' as const },
      { id: 'delivery', label: 'Delivery', essential: false, kind: 'expense' as const },
      { id: 'transport', label: 'Transport', essential: true, kind: 'expense' as const },
      { id: 'auto', label: 'Auto & cab', essential: false, kind: 'expense' as const },
    ];
    const parse = (text: string) => parseMoneyCapture(text, persona.accounts, categories, '2026-11-28');
    expect(parse('₹120 chai cash')).toMatchObject({ amountMinor: -12000, categoryId: 'chai', accountId: moneyId(3) });
    expect(parse('paid 450 swiggy upi')).toMatchObject({ amountMinor: -45000, categoryId: 'delivery', accountId: moneyId(1) });
    expect(parse('auto 60')).toMatchObject({ amountMinor: -6000, categoryId: 'auto' });
    expect(parse('got 500 from Rahul')).toMatchObject({ amountMinor: 50000, income: true, noteText: 'Rahul' });
  });
});

describe('demo command economic invariants', () => {
  it('starts with the supplied persona and balanced postings', () => {
    const state = buildMoneyPersona();
    expect(state.accounts.reduce((sum, row) => sum + row.balanceMinor, 0)).toBe(1720000);
    expect(state.holdings.reduce((sum, row) => sum + row.valueMinor, 0)).toBe(99938000);
    for (const entry of state.entries) expect(entry.postings.reduce((sum, post) => sum + post.amountMinor, 0)).toBe(0);
  });
  it('replays the same operation once and rejects changed reuse', async () => {
    const api = createDemoMoneyApi(), initial = await api.snapshot();
    const command = makeMoneyCommand('money_entries', 'create_manual', { accountId: moneyId(1), amountMinor: -45000, merchantText: 'Pens', valueOn: '2026-11-28' });
    const first = await api.command(command); expect(first.status).toBe('applied');
    expect(await api.command(command)).toEqual(first);
    expect((await api.command({ ...command, patch: { ...command.patch, amountMinor: -50000 } })).status).toBe('conflict');
    expect((await api.snapshot()).availableNow.value).toBe(initial.availableNow.value - 45000);
  });
  it('keeps original history and adds one equal opposite transfer reversal', async () => {
    const api = createDemoMoneyApi(), initial = await api.snapshot();
    const command = makeMoneyCommand('money_entries', 'create_transfer', { fromAccountId: moneyId(1), toAccountId: moneyId(3), amountMinor: 50000, valueOn: '2026-11-27' });
    expect((await api.command(command)).status).toBe('applied');
    expect((await api.snapshot()).availableNow.value).toBe(initial.availableNow.value);
    expect((await api.command(makeMoneyCommand('money_entries', 'reverse', { reason: 'Wrong transfer' }, command.target.id, 1))).status).toBe('applied');
    const state = await api.snapshot(), original = state.entries.find(row => row.id === command.target.id)!;
    const reversal = state.entries.find(row => row.reversesEntryId === original.id)!;
    expect(original.valueOn).toBe('2026-11-27'); expect(original.amountMinor).toBe(-50000); expect(reversal.valueOn).toBe('2026-11-28');
    expect(reversal.postings.map(post => post.amountMinor)).toEqual(original.postings.map(post => -post.amountMinor));
    expect(state.accounts.map(row => row.balanceMinor)).toEqual(initial.accounts.map(row => row.balanceMinor));
  });
  it('uses version checks and refuses direct posted amount edits', async () => {
    const api = createDemoMoneyApi(), state = await api.snapshot(), entry = state.entries.find(row => row.kind === 'expense')!;
    expect((await api.command(makeMoneyCommand('money_entries', 'update', { amountMinor: -1 }, entry.id, entry.version))).status).toBe('rejected');
    expect((await api.command(makeMoneyCommand('money_entries', 'classify', { noteText: 'Reviewed' }, entry.id, 99))).status).toBe('conflict');
    expect((await api.getEntry(entry.id))?.amountMinor).toBe(entry.amountMinor);
  });
  it('allows waiting despite a protected purchase limit and atomically saves the wishlist', async () => {
    const api = createDemoMoneyApi(), proof = await api.evaluate({ kind: 'purchase', title: 'Expensive item', amountMinor: 10000000 });
    expect(proof.verdict).toBe('blocked');
    expect((await api.command(makeMoneyCommand('money_decisions', 'choose', { chosenKey: 'buy' }, proof.id, proof.version))).status).toBe('rejected');
    expect((await api.command(makeMoneyCommand('money_decisions', 'choose', { chosenKey: 'wait', saveWishlist: true }, proof.id, proof.version))).status).toBe('applied');
    expect((await api.snapshot()).wishlist.some(row => row.title === 'Expensive item')).toBe(true);
  });
  it('rejects choosing a proof after its inputs change', async () => {
    const api = createDemoMoneyApi(), proof = await api.evaluate({ kind: 'purchase', title: 'Tea', amountMinor: 1000 });
    await api.command(makeMoneyCommand('money_entries', 'create_manual', { accountId: moneyId(1), amountMinor: -10000, valueOn: '2026-11-28' }));
    const result = await api.command(makeMoneyCommand('money_decisions', 'choose', { chosenKey: 'buy' }, proof.id, proof.version));
    expect(result.status).toBe('rejected'); expect(result.message).toContain('stale');
  });
  it('records a card opening as a liability and does not invent reconciliation entries', async () => {
    const api = createDemoMoneyApi({ firstUse: true });
    const create = makeMoneyCommand('money_accounts', 'create', { kind: 'credit_card', label: 'Card', openingBalanceMinor: 100000 });
    expect((await api.command(create)).status).toBe('applied');
    const state = await api.snapshot(); expect(state.availableNow.value).toBe(-100000);
    expect((await api.command(makeMoneyCommand('money_accounts', 'observe_balance', { ledgerMinor: -50000 }, create.target.id, 1))).status).toBe('applied');
    expect((await api.snapshot()).entries).toHaveLength(1);
    expect((await api.snapshot()).accounts[0].balanceMinor).toBe(-100000);
  });
});

describe('money privacy and share routing', () => {
  it('opens an empty live snapshot without converting missing evidence into a zero balance', () => {
    const snapshot = normalizeMoneySnapshot({ asOf: '2026-11-28T12:25:00Z', availableNow: { value: null, grade: 'missing', basis: ['no-accounts'] }, investmentValue: { value: null, grade: 'missing' } });
    expect(snapshot.availableNow.value).toBeNull(); expect(snapshot.availableNow.grade).toBe('missing');
    expect(snapshot.availableNow.basis).toEqual(['no-accounts']); expect(snapshot.settings.blurAmounts).toBe(true);
    const unavailable = normalizeMoneySnapshot({ accounts: [{ id: moneyId(1), label: 'New bank', kind: 'bank', balanceMinor: null }] }).accounts[0];
    expect(unavailable.grade).toBe('missing'); expect(unavailable.availableMinor).toBeNull();
  });
  it('excludes standalone and nested money records from the study offline cache', () => {
    expect(isOfflineKey(['money', 'owner', 'snapshot'])).toBe(false);
    expect(scrubOfflineData({ due: 3, money: { availableNow: 100000 }, nested: { money_snapshot: { payee: 'secret' }, title: 'Study' } }))
      .toEqual({ due: 3, nested: { title: 'Study' } });
  });
  it('leaves an ambiguous PDF destination to the user and sends CSV to Money only when enabled', () => {
    const pdf = { kind: 'file' as const, files: [{ path: 'cache/a.pdf', name: 'a.pdf', mime: 'application/pdf', size: 100 }] };
    const csv = { kind: 'file' as const, files: [{ path: 'cache/a.csv', name: 'a.csv', mime: 'text/csv', size: 100 }] };
    expect(routeShare(pdf).kind).toBe('new-path'); expect(routeShare(pdf, { money: true }).kind).toBe('money-share');
    expect(routeShare(csv).kind).toBe('unsupported'); expect(routeShare(csv, { money: true }).kind).toBe('money-share');
    const receipt = { kind: 'file' as const, files: [{ path: '/receipt.png', name: 'receipt.png', mime: 'image/png', size: 100 }] };
    expect(routeShare(receipt).kind).toBe('unsupported'); expect(routeShare(receipt, { money: true }).kind).toBe('money-share');
  });
});
