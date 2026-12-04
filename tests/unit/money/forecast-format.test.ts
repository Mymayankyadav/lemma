import { describe, expect, it } from 'vitest';
import { forecastDailyCeiling } from '../../../src/features/money/forecastPresentation';
import { forecastEstimateText, moneyText, spendingCeilingMinor, spendingCeilingText } from '../../../src/features/money/format';

describe('Cash forecasts in whole rupees', () => {
  it('rounds simulated values to tens below ₹10,000 and hundreds from ₹10,000', () => {
    expect(forecastEstimateText(5_915_904)).toBe('≈ ₹59,200');
    expect(forecastEstimateText(7_512_144)).toBe('≈ ₹75,100');
    expect(forecastEstimateText(-259_040)).toBe('≈ −₹2,590');
    expect(forecastEstimateText(123_499)).toBe('≈ ₹1,230');
    expect(forecastEstimateText(123_500)).toBe('≈ ₹1,240');
    expect(forecastEstimateText(1_004_999)).toBe('≈ ₹10,000');
    expect(forecastEstimateText(1_005_000)).toBe('≈ ₹10,100');
    expect(forecastEstimateText(6_200_000, true)).toBe('+₹62,000');
    expect(forecastEstimateText(Number.MAX_SAFE_INTEGER)).toBe('≈ ₹9,00,71,99,25,47,400');
    expect(moneyText(-259_040, { detail: true })).toBe('−₹2,590.40');
  });

  it('floors the headline ceiling, including sub-unit values', () => {
    for (const [raw, displayed] of [[335_000, 330_000], [335_099, 330_000], [9_999, 9_000], [149, 100], [99, 0], [0, 0]]) {
      expect(spendingCeilingMinor(raw)).toBe(displayed);
      expect(displayed).toBeLessThanOrEqual(raw);
    }
    expect(spendingCeilingText(335_000)).toBe('≈ ₹3,300');
    expect(spendingCeilingText(149)).toBe('≈ ₹1');
    expect(spendingCeilingText(99)).toBe('≈ ₹0');
    expect(spendingCeilingText(0)).toBe('₹0');
    expect(spendingCeilingText(null)).toBe('—');
  });

  it('floors the daily ceiling after dividing the full allowance into civil days', () => {
    for (const [total, days, expected] of [[335_099, 6, 55_000], [70_000, 4, 17_000], [199, 2, 0], [599, 3, 100], [0, 2, 0]]) {
      const daily = forecastDailyCeiling(total, days);
      expect(spendingCeilingMinor(daily, true)).toBe(expected);
      expect(expected * days).toBeLessThanOrEqual(total);
    }
    expect(forecastDailyCeiling(335_099, 0)).toBeUndefined();
  });
});
