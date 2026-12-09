// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import SearchSheet from '../../../src/app/v7/SearchSheet';
import {publishAuth} from '../../../src/data/authBoundary';
import {readSearchHistory} from '../../../src/features/search/history';
import type {SearchDocument} from '../../../src/data/search/searchEverything';

const accountSearch = vi.hoisted(() => vi.fn<(query: string) => Promise<SearchDocument[]>>());
const money = vi.hoisted(() => ({ locked: false }));
vi.mock('../../../src/data/search/searchEverything', () => ({searchEverything: accountSearch}));
vi.mock('../../../src/data/hooks', () => ({useHome: () => ({data: {projects: [], due: 0}}), useAtlas: () => ({})}));
vi.mock('../../../src/data/money/queries', () => ({useMoneySnapshot: () => ({})}));
vi.mock('../../../src/features/money/appLock', () => ({useMoneyLocked: () => money.locked}));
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
  accountSearch.mockReset().mockResolvedValue([]);
  nativePromise.mockClear();
  money.locked = false;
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

it('labels, opens and pins each matching destination in a multi-link collection row', async () => {
  bridge(['browserOpenTab']);
  const url = 'https://reference.example/sarracenia?token=synthetic';
  const reference: SearchDocument = {
    kind: 'collection_row', ref_id: 'owner:collection:3:reference', title: 'Phalaenopsis Orchard',
    snippet: 'Typed nursery links · Reference', url, host: 'reference.example',
    updated_at: '2026-12-08T00:00:00Z', score: 0.8,
  };
  const product: SearchDocument = {
    ...reference, ref_id: 'owner:collection:3:product', url: 'https://vendor.example/55',
    snippet: 'Typed nursery links · Product page', host: 'vendor.example',
  };
  accountSearch.mockImplementation(async query => [query === 'sarracenia' ? reference : product]);
  await mount('sarracenia');
  const result = rows().find(row => row.dataset.group === 'Saved links');
  expect(result?.getAttribute('aria-label')).toContain('Saved in Typed nursery links · Reference · reference.example');
  await act(async () => result!.click());
  expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserOpenTab', {url});
  const pin = (row: HTMLButtonElement) => row.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true}));
  await act(async () => pin(result!));
  const field = host.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'vendor');
    field.dispatchEvent(new Event('input', {bubbles: true}));
  });
  const productRow = rows().find(row => row.dataset.group === 'Saved links')!;
  expect(productRow.getAttribute('aria-label')).toContain('Saved in Typed nursery links · Product page · vendor.example');
  expect(productRow.querySelector('[aria-label="Pinned"]')).toBeNull();
  await act(async () => pin(productRow));
  expect(readSearchHistory().pins.map(row => row.action)).toEqual([
    {type: 'browser', url: product.url}, {type: 'browser', url},
  ]);
});

it.each(['locked', 'unavailable'] as const)('keeps phone bookmarks and web suggestions in All when Money is %s', async state => {
  window.history.replaceState(null, '', '/lemma/?flags=universalSearch,money');
  money.locked = state === 'locked';
  bridge(['browserSearchLocal', 'browserSuggest']);
  await mount('garden');
  expect(host.querySelector('[role="group"][aria-label="Saved links, 1 result"]')?.textContent).toContain(bookmark.title);
  expect(rows().some(row => row.textContent?.includes('garden design'))).toBe(true);
  expect(nativePromise).toHaveBeenCalledWith('LemmaLife', 'browserSearchLocal', {q: 'garden', limit: 50});
  expect(nativePromise).toHaveBeenCalledWith('LemmaLife', 'browserSuggest', {q: 'garden'});
  expect(accountSearch).toHaveBeenCalledExactlyOnceWith('garden', expect.anything());
});
