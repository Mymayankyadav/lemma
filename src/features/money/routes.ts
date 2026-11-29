import { isFlagOn } from '../../flags';
import { createLazyModule } from '../../app/lazyModule';
import { lazyRoute } from '../../app/lazyRoute';

/** Optional Library detail screens are separate from the established study route inventory. */
export function moneyRoutes() {
  return isFlagOn('money') ? [lazyRoute('/money/*', createLazyModule(() => import('./Page')))] : [];
}
