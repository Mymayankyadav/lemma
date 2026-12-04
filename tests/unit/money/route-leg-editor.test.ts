import { describe, expect, it } from 'vitest';
import { readRouteLeg, routeLegDraft } from '../../../src/features/money/RouteLegEditor';

describe('saved route leg editing', () => {
  it('preserves the supplied timing information when editing an existing route', () => {
    const walk = { type: 'walk', mean: 8, sd: 2, delayProbability: 0.1, delayMean: 3 } as const;
    const wait = { type: 'wait', headway: 12, empirical: [1, 5, 10] } as const;
    const ride = { type: 'ride', mean: 20, sd: 4, delayProbability: 0.15, delayMean: 5 } as const;
    expect(readRouteLeg(routeLegDraft(0, walk))).toEqual(walk);
    expect(readRouteLeg(routeLegDraft(1, wait))).toEqual(wait);
    expect(readRouteLeg(routeLegDraft(2, ride))).toEqual(ride);
  });

  it('round-trips a saved log-normal model as a duration variation percentage', () => {
    const driver = { type: 'drive', median: 21, logSd: 0.35 } as const;
    const draft = routeLegDraft(0, driver);
    expect(Number(draft.spread)).toBeGreaterThan(35);
    const saved = readRouteLeg(draft);
    expect(saved?.type).toBe('drive');
    if (saved?.type === 'drive') expect(saved.logSd).toBeCloseTo(driver.logSd);
    expect(readRouteLeg({ ...draft, spread: '800' })).toBeNull();
  });
});
