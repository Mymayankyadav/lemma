// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {act, StrictMode, useEffect} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {createHashRouter, RouterProvider, useLocation} from 'react-router';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {useLemmaBarShortcut} from '../../../src/app/routes';
import fixture from '../../fixtures/android/a23-search.json';

let host: HTMLDivElement;
let root: Root;
let router: ReturnType<typeof createHashRouter> | undefined;
const open = vi.fn<(query: string, routerSearch: string) => void>();

function SearchListener() {
  const location = useLocation();
  useEffect(() => {
    const listener = (event: Event) => open((event as CustomEvent<{query: string}>).detail.query, location.search);
    window.addEventListener('v7:search', listener);
    return () => window.removeEventListener('v7:search', listener);
  }, [location]);
  useLemmaBarShortcut();
  return null;
}

async function mount(address: string) {
  window.history.replaceState({idx: 0, key: 'a23-fixture', usr: {from: 'shortcut'}}, '', address);
  const view = createHashRouter([{path: '*', Component: SearchListener}]);
  router = view;
  await act(async () => root.render(<StrictMode><RouterProvider router={view}/></StrictMode>));
  return view;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  router?.dispose();
  router = undefined;
  host.remove();
  window.history.replaceState(null, '', '/lemma/');
  vi.unstubAllGlobals();
});

it.each(fixture.shortcut.coreRoutes)('opens the pinned A23 shortcut $route and consumes it once', async ({route, query}) => {
  const length = window.history.length;
  const view = await mount(`/lemma/?flags=universalSearch#${route}&other=kept`);
  expect(open).toHaveBeenCalledExactlyOnceWith(query, '?other=kept');
  expect(window.location.hash).toBe('#/?other=kept');
  expect(window.history.length).toBe(length);
  expect(view.state.location.state).toEqual({from: 'shortcut'});

  await act(async () => { await view.navigate('/'); });
  expect(open).toHaveBeenCalledTimes(1);
});

it('handles a cold launch with an ordinary URL query and preserves other URL fields', async () => {
  await mount('/lemma/?flags=universalSearch&lemmaBar=empty%20spaces&other=kept#/');
  expect(open).toHaveBeenCalledExactlyOnceWith('empty spaces', '');
  expect(window.location.search).toBe('?flags=universalSearch&other=kept');
  expect(window.location.hash).toBe('#/');
});

it('opens a second shortcut on the mounted router with the new query', async () => {
  const view = await mount('/lemma/?flags=universalSearch#/');
  await act(async () => { await view.navigate('/?lemmaBar=second'); });
  expect(open).toHaveBeenCalledExactlyOnceWith('second', '');
  expect(window.location.hash).toBe('#/');
});

it('ignores the shortcut and leaves both URL parameters present with the flag off', async () => {
  const address = '/lemma/?flags=-universalSearch&lemmaBar=outside#/?lemmaBar=inside';
  await mount(address);
  expect(open).not.toHaveBeenCalled();
  expect(window.location.pathname + window.location.search + window.location.hash).toBe(address);
});

it('ignores the route parameter away from Today', async () => {
  await mount('/lemma/?flags=universalSearch#/cards?lemmaBar=inside');
  expect(open).not.toHaveBeenCalled();
  expect(window.location.hash).toBe('#/cards?lemmaBar=inside');
});
