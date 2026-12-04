import { describe, expect, it } from 'vitest';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import { makeMoneyCommand, moneyToday } from '../../../src/data/money/value';

describe('Money demo budget and reserve parity', () => {
  it('counts global split spending in weekly envelopes and refunds without counting transfers', async () => {
    const api = createDemoMoneyApi({ firstUse: true });
    let snapshot = await api.snapshot();
    const bank = crypto.randomUUID(), envelope = crypto.randomUUID(), category = snapshot.categories[0].id;
    const second = snapshot.categories[1].id, on = moneyToday(snapshot.settings.timeZone);
    await api.command(makeMoneyCommand('money_accounts', 'create', { label: 'Bank', kind: 'bank', openingBalanceMinor: 500_000, openingOn: on }, bank));
    expect((await api.snapshot()).safeToSpend).toBeNull();
    await api.command(makeMoneyCommand('money_envelopes', 'create', { label: 'All weekly spending', period: 'week', categoryId: null, budgetMinor: 10_000, hard: true }, envelope));
    const expense = crypto.randomUUID();
    await api.command(makeMoneyCommand('money_entries', 'create_manual', { accountId: bank, amountMinor: -8_000, valueOn: on,
      splits: [{ categoryId: category, amountMinor: 5_000 }, { categoryId: second, amountMinor: 3_000 }] }, expense));
    snapshot = await api.snapshot();
    expect(snapshot.envelopes[0].spentMinor).toBe(8_000);
    const proof = await api.evaluate({ kind: 'purchase', title: 'Extra purchase', amountMinor: 3_000, categoryId: category });
    expect(proof.rules.some(rule => rule.hard && !rule.passed)).toBe(true);
    await api.command(makeMoneyCommand('money_entries', 'reverse', { reason: 'Refund' }, expense, 1));
    expect((await api.snapshot()).envelopes[0].spentMinor).toBe(0);
  });

  it('subtracts active holds and every card liability once, excluding card settlement from future spending', async () => {
    const api = createDemoMoneyApi({ firstUse: true });
    const on = moneyToday(), bank = crypto.randomUUID(), card = crypto.randomUUID(), hold = crypto.randomUUID();
    await api.command(makeMoneyCommand('money_accounts', 'create', { label: 'Bank', kind: 'bank', openingBalanceMinor: 5_000_000, openingOn: on }, bank));
    await api.command(makeMoneyCommand('money_accounts', 'create', { label: 'Card', kind: 'credit_card', openingBalanceMinor: 200_000, includeInAvailable: false, openingOn: on }, card));
    await api.command(makeMoneyCommand('money_reservations', 'create', { label: 'Reserved', amountMinor: 100_000, dueOn: on }, hold));
    expect((await api.snapshot()).availableNow.value).toBe(4_700_000);
    const before = (await api.snapshot()).safeToSpend?.value;
    await api.command(makeMoneyCommand('money_obligations', 'create', { label: 'Card settlement', amountMinor: 200_000, dueOn: on, kind: 'card_due', accountId: card }));
    expect((await api.snapshot()).safeToSpend?.value).toBe(before);
    await api.command(makeMoneyCommand('money_reservations', 'release', {}, hold, 1));
    expect((await api.snapshot()).availableNow.value).toBe(4_800_000);
  });
});
