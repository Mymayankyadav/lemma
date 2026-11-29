import { describe, expect, it } from 'vitest';
import { buildMoneyProof, type MoneyEvaluationContext } from '../../../supabase/functions/_shared/money/proof';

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
});
