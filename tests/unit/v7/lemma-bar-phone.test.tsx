// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import SearchSheet from '../../../src/app/v7/SearchSheet';
import {publishAuth} from '../../../src/data/authBoundary';
import {readSearchHistory} from '../../../src/features/search/history';

vi.mock('../../../src/data/search/searchEverything', () => ({searchEverything: async () => []}));
vi.mock('../../../src/data/hooks', () => ({useHome: () => ({data: {projects: [], due: 0}}), useAtlas: () => ({})}));
vi.mock('../../../src/data/money/queries', () => ({useMoneySnapshot: () => ({})}));
vi.mock('../../../src/features/money/appLock', () => ({useMoneyLocked: () => false}));
vi.mock('../../../src/features/money/amountReveal', () => ({useAmountsRevealed: () => false}));

const tab = {kind: 'tab', title: 'Garden tab', url: 'https://example.test/garden'};
const bookmark = {kind: 'bookmark', title: 'Garden bookmark', url: 'https://example.test/bookmark'};
const nativePromise = vi.fn(async (_plugin: string, method: string, _request: unknown) => {
  if (method === 'browserSearchLocal') return {ok: true, results: [tab, bookmark]};
  if (method === 'browserSuggest') return {ok: true, suggestions: ['garden design']};
  return {ok: true};
});
const pick = vi.fn();
let host: HTMLDivElement, root: Root, client: QueryClient;

function bridge(methods: string[]) {
  vi.stubGlobal('androidBridge', {postMessage: vi.fn()});
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => true, getPlatform: () => 'android', nativePromise,
    PluginHeaders: [{name: 'LemmaLife', methods: methods.map(name => ({name, rtype: 'promise'}))}],
  });
}

async function mount(query: string) {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <SearchSheet onPick={pick} initial={{query, activeId: null, expanded: []}}/>
  </QueryClientProvider>));
}

const button = (title: string) => [...host.querySelectorAll('button')].find(row => row.textContent === title);
const rows = () => [...host.querySelectorAll<HTMLButtonElement>('[role="option"]')];

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  window.history.replaceState(null, '', '/lemma/?flags=universalSearch');
  publishAuth({id: 'a23-fixture-owner'});
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  client = new QueryClient();
});

afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  publishAuth(null);
  window.history.replaceState(null, '', '/lemma/');
  vi.unstubAllGlobals();
});

it('uses the Android Browser scope, opens Search settings, and opens bookmarks without recording them', async () => {
  bridge(['browserSearchLocal', 'browserSuggest', 'browserSettingsOpen', 'browserOpenTab']);
  await mount('garden');
  expect(host.querySelector('[role="group"][aria-label="Saved links, 1 result"]')?.textContent).toContain(bookmark.title);
  expect(rows().some(row => row.textContent?.includes('garden design'))).toBe(true);

  const settings = button('Search settings');
  expect(settings).toBeDefined();
  await act(async () => settings!.click());
  expect(nativePromise).toHaveBeenCalledWith('LemmaLife', 'browserSettingsOpen', {});

  const scope = button('Browser');
  expect(scope).toBeDefined();
  await act(async () => scope!.click());
  expect(scope?.getAttribute('aria-pressed')).toBe('true');
  expect(rows().map(row => row.dataset.group).filter(group => group !== 'Ask')).toEqual(['Browser', 'Browser']);
  const result = rows().find(row => row.textContent?.includes(bookmark.title))!;
  expect(result.textContent).toContain('Bookmark · on this phone');
  await act(async () => result.click());
  expect(nativePromise).toHaveBeenCalledWith('LemmaLife', 'browserOpenTab', {url: bookmark.url});
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(pick).not.toHaveBeenCalled();
  expect(readSearchHistory()).toEqual({recents: [], pins: [], openCounts: {}});
});

it('shows only scoped phone tabs for the @tabs shortcut and hides unavailable Search settings', async () => {
  bridge(['browserSearchLocal']);
  await mount('@tabs garden');
  expect(button('Tabs')?.getAttribute('aria-pressed')).toBe('true');
  expect(button('Search settings')).toBeUndefined();
  expect(rows().map(row => row.getAttribute('aria-label'))).toEqual(['Garden tab: Tab · on this phone']);
  expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserSearchLocal', {q: 'garden', limit: 50});
});
