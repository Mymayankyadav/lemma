import {Navigate, useLocation, useParams, type LoaderFunctionArgs} from 'react-router';
import {isFlagOn} from '../../../flags';
import {useSurfaceBeta} from '../../../app/surfaceBeta';
import {createLazyModule} from '../../../app/lazyModule';
import {lazyRoute} from '../../../app/lazyRoute';

export function legacyAskTarget(book: string, section: string | undefined, search: string, v8: boolean) {
  const query = new URLSearchParams(search);
  if (v8) query.set('ask', '1');
  const suffix = query.toString();
  return '/read/' + encodeURIComponent(book) + (section ? '/' + encodeURIComponent(section) : '') + (suffix ? '?' + suffix : '');
}

function LegacyAsk() {
  useSurfaceBeta();
  const {book = '', section} = useParams();
  const location = useLocation();
  return <Navigate to={isFlagOn('reader') ? legacyAskTarget(book, section, location.search, isFlagOn('v8Look')) : '/'}
    state={location.state} replace/>;
}

export function readerRoutes() {
  const route = lazyRoute('/read/:book/:section?', createLazyModule(() => import('./Page')));
  const Reader = route.Component!;
  const enabled = () => isFlagOn('reader');
  return [
    ...['/read/:book/ask', '/read/:book/ask-reply', '/read/:book/:section/ask', '/read/:book/:section/ask-reply']
      .map(path => ({path, Component: LegacyAsk})),
    {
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
