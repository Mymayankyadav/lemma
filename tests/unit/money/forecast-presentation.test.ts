import { describe, expect, it } from 'vitest';
import { normalizeMoneySnapshot } from '../../../src/data/money/api';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import { buildMoneyPersona, moneyId } from '../../../src/data/money/persona';
import { makeMoneyCommand, moneyFact } from '../../../src/data/money/value';
import { chartFromSnapshot, forecastCommitments, reserveDecision } from '../../../src/features/money/forecastPresentation';

describe('Money forecast display', () => {
  it('keeps the forecast selector, reserve annotation and exact breakdown in agreement', () => {
    const snapshot = buildMoneyPersona();
    const allowances = [375_000, 334_000, 0];
    for (const [index, certainty] of ([90, 95, 99] as const).entries()) {
      const annotation = chartFromSnapshot(snapshot, certainty)!;
      const minimum = annotation.decision!;
      expect(minimum.amountMinor).toBe(allowances[index]);
      expect(Math.max(0, minimum.minimumMinor - annotation.reserveMinor)).toBe(allowances[index]);
      const calculation = reserveDecision(snapshot, certainty, allowances[index])!;
      const { startingMinor, incomeMinor, scheduledMinor, essentialsMinor, uncoveredMinor, minimumMinor } = calculation.basis;
      expect(startingMinor + incomeMinor - scheduledMinor - essentialsMinor - uncoveredMinor).toBe(minimumMinor);
      expect(calculation.decision).toEqual(minimum);
      if (certainty === snapshot.settings.certainty) expect(snapshot.safeToSpend?.value).toBe(minimum.amountMinor);
    }
    expect(forecastCommitments(snapshot)).toMatchObject({ amount: 1_558_900, count: 3 });
  });

  it('retains distinct delayed end-of-horizon values and confidence-selected ranges', () => {
    const snapshot = buildMoneyPersona();
    const relaxedEnd = chartFromSnapshot(snapshot, 90)!.points.at(-1)!;
    const strictEnd = chartFromSnapshot(snapshot, 99)!.points.at(-1)!;
    expect(strictEnd.date).toBe(snapshot.forecast?.horizonOn);
    expect(strictEnd.delayed).toBeLessThan(0);
    expect(strictEnd.expected).toBeGreaterThan(5_000_000);
    expect(strictEnd.delayedRange?.highMinor).toBeLessThan(strictEnd.range!.lowMinor);
    expect(strictEnd.range!.lowMinor).toBeLessThan(relaxedEnd.range!.lowMinor);
    expect(strictEnd.range!.highMinor).toBeGreaterThan(relaxedEnd.range!.highMinor);
    expect(chartFromSnapshot(snapshot, 99)?.decision?.reason).toBe('timing');
  });

  it('shows the latest exact card due as a reminder without subtracting it again', () => {
    const snapshot = buildMoneyPersona();
    const original = chartFromSnapshot(snapshot)!;
    const row = { ...snapshot.obligations[0], accountId: moneyId(2), kind: 'card_due' as const, amountMinor: 621_000 };
    snapshot.obligations.push({ ...row, id: moneyId(401), statementOn: '2026-11-12', dueOn: '2026-11-30' },
      { ...row, id: moneyId(402), statementOn: '2026-11-20', dueOn: '2026-12-02' });
    const chart = chartFromSnapshot(snapshot)!;
    expect(chart.points).toEqual(original.points);
    expect(chart.decision).toEqual(original.decision);
    expect(chart.events.filter(event => event.cardDue)).toEqual([{
      id: moneyId(402), label: row.label, date: '2026-12-02', amountMinor: -621_000, cardDue: true,
    }]);
  });

  it('keeps a current fallback calculation separate from a stale chart', () => {
    const snapshot = buildMoneyPersona();
    snapshot.forecast!.grade = 'stale';
    snapshot.safeToSpend = { ...moneyFact(230_000, snapshot.asOf, 'estimated'), cashBreakdown: {
      startOn: '2026-11-28', minimumOn: '2026-11-30', startingMinor: 1_720_000,
      scheduledMinor: 300_000, essentialsMinor: 190_000, incomeMinor: 0, uncoveredMinor: 0, minimumMinor: 1_230_000,
    } };
    const live = normalizeMoneySnapshot(snapshot);
    expect(chartFromSnapshot(live)).toBeNull();
    expect(reserveDecision(live, 95, 230_000)?.decision.minimumMinor).toBe(1_230_000);
    expect(reserveDecision(live, 95, 334_000)).toBeUndefined();
  });

  it('persists a new default confidence in the demo without losing the sample forecast', async () => {
    const api = createDemoMoneyApi();
    const before = await api.snapshot();
    const receipt = await api.command(makeMoneyCommand('money_settings', 'update', { certainty: 99 }, undefined, before.settings.version));
    expect(receipt.status).toBe('applied');
    const after = await api.snapshot();
    expect(after.settings.certainty).toBe(99);
    expect(after.safeToSpend?.value).toBe(0);
    expect(after.forecast?.points).toEqual(before.forecast?.points);
    expect(chartFromSnapshot(after)?.decision).toMatchObject({ amountMinor: 0, reason: 'timing' });
  });
});
