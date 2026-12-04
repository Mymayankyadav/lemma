import { afterEach, describe, expect, it, vi } from 'vitest';
import * as flags from '../../../src/flags';
import { moneyRoutes } from '../../../src/features/money/routes';

describe('optional Money routes', () => {
  afterEach(() => vi.restoreAllMocks());
  it('registers no Money screen while the feature is disabled', () => {
    vi.spyOn(flags, 'isFlagOn').mockReturnValue(false);
    expect(moneyRoutes()).toEqual([]);
  });
  it('registers the lazy Library detail route when Money is enabled', () => {
    vi.spyOn(flags, 'isFlagOn').mockReturnValue(true);
    const routes = moneyRoutes();
    expect(routes).toHaveLength(1);
    expect(routes[0].path).toBe('/money/*');
    expect(routes[0].errorElement).toBeTruthy();
  });
});
