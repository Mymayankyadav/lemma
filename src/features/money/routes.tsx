import { Navigate, type LoaderFunctionArgs } from 'react-router';
import { isFlagOn } from '../../flags';
import { createLazyModule } from '../../app/lazyModule';
import { lazyRoute } from '../../app/lazyRoute';
import { useSurfaceBeta } from '../../app/surfaceBeta';

/** Match Money after an opt-in without rebuilding the router or loading it while unavailable. */
export function moneyRoutes() {
  if (!isFlagOn('v7Shell') && !isFlagOn('money')) return [];
  const path = '/money/*';
  const money = lazyRoute(path, createLazyModule(() => import('./Page')));
  const missing = lazyRoute(path, createLazyModule(() => import('../../app/v7/NotFoundV7')));
  const Money = money.Component, Missing = missing.Component;

  function MoneyRoute() {
    useSurfaceBeta();
    if (isFlagOn('money') && Money) return <Money/>;
    return isFlagOn('v7Shell') && Missing ? <Missing/> : <Navigate to="/" replace/>;
  }

  function loader(args: LoaderFunctionArgs) {
    const route = isFlagOn('money') ? money : missing;
    return typeof route.loader === 'function' ? route.loader(args) : null;
  }

  return [{...money, Component: MoneyRoute, loader}];
}
