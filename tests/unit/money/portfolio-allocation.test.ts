import { expect, it } from 'vitest';
import { buildMoneyPersona } from '../../../src/data/money/persona';
import { allocationInput, portfolioShares } from '../../../src/features/money/portfolioAllocation';

it('rounds the audited allocation to exactly one hundred percent', () => {
  const input = allocationInput(buildMoneyPersona());
  const shares = portfolioShares(input.data.map(row => row.valueMinor));
  expect(shares).toEqual([30.3, 67.9, 1.8, 0]);
  expect(shares.reduce((total, share) => total + Math.round(share * 10), 0)).toBe(1000);
  expect(input.data.find(row => row.asset === 'debt')?.lockedMinor).toBe(62_820_000);
  expect(portfolioShares(input.data.map(row => row.valueMinor - row.lockedMinor))).toEqual([81.5, 13.5, 5, 0]);
});

it('uses stable remainders near the safe-integer boundary and keeps zero-value classes at zero', () => {
  const third = Math.floor(Number.MAX_SAFE_INTEGER / 3);
  expect(portfolioShares([third, third, third, 0])).toEqual([33.4, 33.3, 33.3, 0]);
  expect(portfolioShares([0, 0])).toEqual([0, 0]);
});
