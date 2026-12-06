import {Navigate, type LoaderFunctionArgs} from 'react-router';
import {isFlagOn} from '../../../flags';
import {useSurfaceBeta} from '../../../app/surfaceBeta';
import {createLazyModule} from '../../../app/lazyModule';
import {lazyRoute} from '../../../app/lazyRoute';

export function readerRoutes() {
  const route = lazyRoute('/read/:book/:section?', createLazyModule(() => import('./Page')));
  const Reader = route.Component!;
  const enabled = () => isFlagOn('reader');
  return [{
    ...route,
    Component() {
      useSurfaceBeta();
      return enabled() ? <Reader/> : <Navigate to="/" replace/>;
    },
    loader(args: LoaderFunctionArgs) {
      return enabled() && typeof route.loader === 'function' ? route.loader(args) : null;
    },
  }];
}
