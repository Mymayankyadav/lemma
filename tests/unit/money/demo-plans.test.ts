import { describe, expect, it } from 'vitest';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import { makeMoneyCommand, moneyToday } from '../../../src/data/money/value';

const leg = { symbol: 'TEST', exchange: 'NSE', side: 'SELL', quantity: 2, priceMinor: 10_000 };

describe('reviewed synthetic investment plans', () => {
  it('preserves the reported tax basis and a separate rebuy review through acceptance without changing holdings', async () => {
    const api = createDemoMoneyApi(), before = await api.snapshot(), today = moneyToday(before.settings.timeZone);
    const scheduledRebuyOn = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10);
    const basis = { calculatedOn: today, legs: [{ estimatedGainMinor: -1_000, estimatedTaxMinor: null,
      chargesMinor: 30, exitLoadMinor: 0, source: 'Reported FIFO calculation' }], estimatedRebuyChargeMinor: 30,
      calendarSource: 'Reviewed exchange calendar' };
    const command = makeMoneyCommand('invest_plans', 'create', { kind: 'harvest_loss', legs: [leg], scheduledRebuyOn, basis });
    expect((await api.command(command)).status).toBe('applied');
    expect((await api.command(makeMoneyCommand('invest_plans', 'accept', {}, command.target.id, 1))).status).toBe('applied');
    const after = await api.snapshot(), plan = after.investPlans.find(row => row.id === command.target.id)!;
    expect(plan).toMatchObject({ status: 'accepted', version: 2, scheduledRebuyOn, basis });
    expect(after.holdings).toEqual(before.holdings);
    expect(after.entries).toEqual(before.entries);
    expect(after.watermark).toBe(before.watermark);
  });

  it('atomically rejects mixed, duplicate and automatic-rebuy harvesting legs', async () => {
    const api = createDemoMoneyApi(), before = await api.snapshot();
    for (const legs of [[leg, leg], [leg, { ...leg, side: 'BUY' }], [leg, { assetClass: 'cash', amountMinor: 1_000 }]]) {
      const receipt = await api.command(makeMoneyCommand('invest_plans', 'create', { kind: 'harvest_loss', legs }));
      expect(receipt.status).toBe('rejected');
    }
    expect((await api.snapshot()).investPlans).toEqual(before.investPlans);
  });
});
