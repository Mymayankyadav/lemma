import {Navigate, type LoaderFunctionArgs, type RouteObject} from 'react-router';
import {isFlagOn} from '../../../flags';
import {useSurfaceBeta} from '../../../app/surfaceBeta';
import {createLazyModule} from '../../../app/lazyModule';
import {lazyRoute} from '../../../app/lazyRoute';

function gated(route: RouteObject) {
  const Reader = route.Component!;
  const enabled = () => isFlagOn('reader');
  return {
    ...route,
    Component() {
      useSurfaceBeta();
      return enabled() ? <Reader/> : <Navigate to="/" replace/>;
    },
    loader(args: LoaderFunctionArgs) {
      return enabled() && typeof route.loader === 'function' ? route.loader(args) : null;
    },
  };
}

export function readerRoutes() {
  const routes = [gated(lazyRoute('/read/:book/:section?', createLazyModule(() => import('./Page'))))];
  // The full Library registers /read when it is present. Standalone Reader builds can still show saved layer coverage.
  if (!Object.keys(import.meta.glob('../library/Page.tsx')).length) {
    routes.push(gated(lazyRoute('/read', createLazyModule(() => import('../library/PreparationPage')))));
  }
  return routes;
}
