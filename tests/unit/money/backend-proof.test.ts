import { describe, expect, it } from 'vitest';
import { buildMoneyProof, type MoneyEvaluationContext } from '../../../supabase/functions/_shared/money/proof';
import { evaluateTransport } from '../../../supabase/functions/_shared/money/options';

const context = (parts: Partial<MoneyEvaluationContext> = {}): MoneyEvaluationContext => ({
  input: { amountMinor: 45000, safeToSpendMinor: 100000 }, title: 'Pens', facts: [], grade: 'estimated',
  asOf: '2026-11-29T01:00:00Z', expiresAt: '2026-11-29T01:10:00Z', watermark: 'known', stock: null,
  ...parts,
});

describe('shared Money decision proofs', () => {
  it('uses the owner duplicate threshold and only clears it for an explicit replacement', () => {
    const request = { kind: 'purchase', title: 'Pens', amountMinor: 45000 } as const;
    const state = context({ stock: { quantity: 5, dailyRate: .1, ageDays: 0, minimum: 4, grade: 'reported' } });
    expect(buildMoneyProof(request, state).verdict).toBe('wait');
    expect(buildMoneyProof({ ...request, replacement: true }, state).verdict).toBe('buy');
    expect(buildMoneyProof({ ...request, usableCount: 3 }, state).verdict).toBe('buy');
    expect(buildMoneyProof({ ...request, usableCount: 4 }, state).verdict).toBe('wait');
  });

  it('requires cook-specific stock evidence and arrival inputs for a hard deadline', () => {
    const meal = { kind: 'meal', title: 'Lunch', amountMinor: 1000,
      options: [{ key: 'cook', label: 'Cook', amountMinor: 1000, minutes: 15 }] } as const;
    expect(buildMoneyProof({ ...meal, options: [...meal.options] }, context({
      stock: { quantity: 20, dailyRate: 1, ageDays: 0, minimum: 1, grade: 'reported' },
    })).verdict).toBe('needs_input');
    expect(buildMoneyProof({ ...meal, options: [{ ...meal.options[0], stockConfirmed: true }] }, context()).verdict).toBe('buy');
    const trip = { kind: 'transport', title: 'Train', amountMinor: 2000, deadlineMinute: 120,
      deadlineKind: 'hard', options: [{ key: 'train', label: 'Train', amountMinor: 2000, minutes: 30, departureMinute: 45 }] } as const;
    expect(buildMoneyProof({ ...trip, options: [...trip.options] }, context()).verdict).toBe('needs_input');
    expect(buildMoneyProof({ ...trip, options: [{ ...trip.options[0], bufferMinutes: 25 }] }, context()).verdict).toBe('buy');
    expect(buildMoneyProof({ ...trip, options: [{ ...trip.options[0], bufferMinutes: 60 }] }, context()).verdict).toBe('blocked');
  });

  it('ranks non-dominated transport before preferences and withholds oversized utility values', () => {
    const proof = buildMoneyProof({ kind: 'transport', title: 'Trip', amountMinor: 500, options: [
      { key: 'early', label: 'Early route', amountMinor: 500, minutes: 20 },
      { key: 'late', label: 'Late route', amountMinor: 700, minutes: 60 },
    ] }, context({
      preference: { weights: [0, -1, 0, 0], precision: [1, 1, 1, 1], observations: 10 },
      optionPolicy: { timeValueMinor: 900_000_000_000_000 },
    }));
    expect(proof.summary).toBe('Choose Early route.');
    expect(proof.options.find(row => row.key === 'early')).toMatchObject({ feasible: true, utility: null });
    expect(proof.options.find(row => row.key === 'late')).toMatchObject({ feasible: true, utility: null });
  });

  it('detects stochastic dominance when two routes have the same median', () => {
    const proof = evaluateTransport([
      { id: 'direct', departureMinute: 0, fareMinor: 500, legs: [{ type: 'ride', mean: 10, sd: 0 }] },
      { id: 'variable', departureMinute: 0, fareMinor: 500, legs: [{ type: 'wait', headway: 0, empirical: [10, 10, 10, 40] }] },
    ], { deadlineMinute: 90, deadline: 'flexible', seed: 'fixture', paths: 600 });
    expect(proof.evaluated.find(row => row.option.id === 'variable')).toMatchObject({ dominated: true, arrival50: 10 });
    expect(proof.backup).toBeNull();
  });
});
