import { describe, expect, it, vi } from 'vitest';
import { createDemoMoneyApi } from '../../../../src/data/money/demo';
import { makeMoneyCommand } from '../../../../src/data/money/value';
import { buildMoneyProof, type MoneyEvaluationContext } from '../../../../supabase/functions/_shared/money/proof';
import type { TransportLeg } from '../../../../supabase/functions/_shared/money/options';
import { learnTransportLegs, summarizeRouteArrivalCalibration } from '../../../../supabase/functions/_shared/money/transport-learning';
import { learnMoneyPreferences } from '../../../../supabase/functions/money-engine/preferences';

const prior: MoneyEvaluationContext = {
  input: { amountMinor: 0, safeToSpendMinor: 20_000 }, title: 'Trip', facts: [], grade: 'estimated',
  asOf: '2026-11-30T12:00:00Z', expiresAt: '2026-11-30T12:10:00Z', watermark: 'fixture', stock: null,
};

describe('transport learning from reported trip evidence', () => {
  const wait: TransportLeg = { type: 'wait', headway: 10 };
  const ride: TransportLeg = { type: 'ride', mean: 30, sd: 2, delayProbability: .2, delayMean: 10 };
  const learnedTrips = Array.from({ length: 10 }, (_, index) => ({ durationMinutes: 50,
    legs: [{ index: 0, minutes: 14 + index % 3 }, { index: 1, minutes: 40 }] }));

  it('learns only sufficiently observed legs and excludes whole-trip reports', () => {
    const totals = learnedTrips.map(({ durationMinutes }) => ({ durationMinutes, legs: [] }));
    expect(learnTransportLegs([wait, ride], totals)).toEqual({ legs: [wait, ride], learnedCount: 0 });
    expect(learnTransportLegs([wait, ride], learnedTrips.slice(0, 9)).learnedCount).toBe(0);
    const result = learnTransportLegs([wait, ride], learnedTrips);
    expect(result.learnedCount).toBe(2);
    expect(result.legs[0]).toMatchObject({ empirical: learnedTrips.map(row => row.legs[0].minutes) });
    expect(result.legs[1]).not.toHaveProperty('delayProbability');
    expect(learnTransportLegs([wait], learnedTrips.map((row, index) => ({
      durationMinutes: index === 9 ? 720 : row.durationMinutes,
      legs: [{ index: 0, minutes: index === 9 ? 720 : row.legs[0].minutes }],
    }))).learnedCount).toBe(1);
  });

  it('uses attributed ride delay separately from the baseline duration', () => {
    const reports = Array.from({ length: 10 }, (_, index) => {
      const delayMinutes = index < 4 ? 10 : 0;
      return { legs: [{ index: 0, minutes: 30 + delayMinutes, delayMinutes }] };
    });
    expect(learnTransportLegs([ride], reports).legs[0]).toMatchObject({ mean: 30, delayProbability: .25, delayMean: 10 });
  });

  it('scores complete whole-trip arrivals against reported prelogged probabilities without fitting any legs', () => {
    const reports = [{ durationMinutes: 30, arrivedLate: false, predictedLate: .2 },
      { durationMinutes: 50, arrivedLate: true, predictedLate: .8 },
      { durationMinutes: 40, arrivedLate: true, predictedLate: null },
      { durationMinutes: 10, arrivedLate: null, predictedLate: .1 }];
    const calibration = summarizeRouteArrivalCalibration(reports);
    expect(calibration).toMatchObject({ trips: 2, predictedLateRate: .5, observedLateRate: .5 });
    expect(calibration?.brier).toBeCloseTo(.04);
    expect(calibration?.byDecile.map(bin => [bin.decile, bin.trips])).toEqual([[2, 1], [8, 1]]);
    expect(learnTransportLegs([wait], reports).learnedCount).toBe(0);
  });

  it('applies trip observations only to a trusted saved preset with proof identity', () => {
    const saved = { key: 'saved-route', label: 'Saved train', amountMinor: 6000, presetVersion: 3, departureMinute: 500,
      legs: [wait, ride], routeSamples: learnedTrips };
    const proof = buildMoneyProof({ kind: 'transport', title: 'Trip', amountMinor: 0 }, { ...prior, savedOptions: [saved] });
    expect(proof.options[0]).toMatchObject({ travel: { presetVersion: 3, legKinds: ['wait', 'ride'] },
      reasons: expect.arrayContaining(['Measured trips inform 2 legs.']) });
    const manual = buildMoneyProof({ kind: 'transport', title: 'Trip', amountMinor: 0, options: [saved] }, prior);
    expect(manual.options[0].travel).not.toHaveProperty('presetVersion');
    expect(manual.options[0].reasons).not.toContain('Measured trips inform 2 legs.');
  });
});

it('uses the explicitly stated priority order before the first learned choice', () => {
  const statedOrder = [1, 2, 3, 0];
  expect(learnMoneyPreferences([], statedOrder)).toEqual({ weights: [.2, .8, .6, .4], precision: [1, 1, 1, 1], observations: 0 });
  expect(() => learnMoneyPreferences([], [1, 2, 2, 0])).toThrow('Invalid stated preference ordering');
  const request = { kind: 'meal', title: 'Lunch', amountMinor: 0, options: [
    { key: 'slow', type: 'nearby', label: 'Slow café', amountMinor: 0, minutes: 60 },
    { key: 'fast', type: 'delivery', label: 'Fast delivery', amountMinor: 10000, minutes: 5 },
  ] } as const;
  expect(buildMoneyProof({ ...request, options: [...request.options] }, prior).summary).toContain('Slow café');
  const proof = buildMoneyProof({ ...request, options: [...request.options] }, { ...prior,
    preference: { ...learnMoneyPreferences([], statedOrder), statedOrder } });
  expect(proof.summary).toMatch(/^Choose Fast delivery/);
});

it('scores a repeated trip interval once, using the most recently corrected demo report', async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-11-30T01:00:00Z'));
    const api = createDemoMoneyApi();
    const route = await api.saveDecisionOption({ kind: 'route', label: 'Train', amountMinor: 0, minutes: 10,
      legs: [{ type: 'wait', headway: 10 }] });
    const request = { kind: 'transport', title: 'Trip', amountMinor: 0, savedOptionIds: [route.id], departureMinute: 480,
      neededOn: '2026-11-30', deadlineKind: 'soft' } as const;
    const evaluate = (deadlineMinute: number) => api.evaluate({ ...request, savedOptionIds: [route.id], deadlineMinute });
    const first = await evaluate(500), second = await evaluate(480);
    for (const proof of [first, second]) {
      expect((await api.command(makeMoneyCommand('money_decisions', 'choose', { chosenKey: `saved-${route.id}` }, proof.id, proof.version))).status).toBe('applied');
    }
    const trip = { departedAt: '2026-11-30T02:30:00Z', arrivedAt: '2026-11-30T02:45:00Z' };
    vi.setSystemTime(new Date('2026-11-30T03:00:00Z'));
    const firstReport = await api.saveTravelOutcome(first.id, trip);
    vi.setSystemTime(new Date('2026-11-30T03:01:00Z'));
    await api.saveTravelOutcome(second.id, trip);
    expect((await evaluate(500)).options[0].travel?.arrivalCalibration).toMatchObject({ trips: 1, predictedLateRate: 1 });
    vi.setSystemTime(new Date('2026-11-30T03:02:00Z'));
    await api.saveTravelOutcome(first.id, trip, firstReport.version);
    expect((await evaluate(500)).options[0].travel?.arrivalCalibration).toMatchObject({ trips: 1, predictedLateRate: 0 });
  } finally {
    vi.useRealTimers();
  }
});

it('does not rank or learn lateness against an invented deadline', () => {
  const proof = buildMoneyProof({ kind: 'transport', title: 'Trip', amountMinor: 0, deadlineKind: 'soft', options: [
    { key: 'later', label: 'Later quote', amountMinor: 1000, departureMinute: 1435, minutes: 60 },
    { key: 'earlier', label: 'Earlier quote', amountMinor: 2000, departureMinute: 1300, minutes: 60 },
  ] }, { ...prior, optionPolicy: { penaltyMinor: 1000 } });
  expect(proof.summary).toMatch(/^Choose Later quote/);
  expect(proof.options[0]).toMatchObject({ travel: { deadlineMinute: null, probabilityLate: null },
    learningVector: [-.1, -1, 0, 0] });
});
