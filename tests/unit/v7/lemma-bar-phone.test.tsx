// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import SearchSheet from '../../../src/features/search/SearchSheet';
import {publishAuth} from '../../../src/data/authBoundary';
import {readSearchHistory} from '../../../src/features/search/history';
import {setBrowserLinkPreference} from '../../../src/features/mini/browserPreferences';
import {MiniBrowserPrompt} from '../../../src/features/mini/MiniBrowserPrompt';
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
  if (method === 'lifeCapabilities') return {ok: true, bridgeVersion: 4, enabled: true,
    capabilities: {miniBrowser: {available: true, permission: 'not-needed'}}};
  if (method === 'browserPeek') return {shown: true, tabId: 'peek-tab'};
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
    <MiniBrowserPrompt/>
    <SearchSheet onPick={pick} initial={{query, activeId: null, expanded: []}}/>
  </QueryClientProvider>));
}

const button = (title: string) => [...host.querySelectorAll('button')].find(row => row.textContent === title);
const rows = () => [...host.querySelectorAll<HTMLButtonElement>('[role="option"]')];
const methodCalls = (method: string) => nativePromise.mock.calls.filter(([,called]) => called === method);

function enableMiniBrowser(...methods: string[]) {
  window.history.replaceState(null, '', '/lemma/?flags=universalSearch,miniBrowser');
  bridge(['lifeCapabilities', 'browserPeek', ...methods]);
}

const pressEnter = (altKey = false) => act(async () => {
  host.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', altKey, bubbles: true, cancelable: true}));
});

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

it('announces a split set of saved links once and keeps keyboard focus on the same option', async () => {
  bridge(['browserSearchLocal', 'browserOpenTab']);
  let finish!: (docs: SearchDocument[]) => void;
  accountSearch.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
  vi.useFakeTimers();
  try {
    await mount('garden');
    await act(() => vi.advanceTimersByTimeAsync(55));
    const field = host.querySelector('input')!;
    const early = rows().filter(row => row.dataset.group !== 'Ask');
    expect(early.map(row => row.dataset.group)).toContain('Saved links');
    await act(async () => field.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true})));
    const active = field.getAttribute('aria-activedescendant');
    await act(async () => finish([
      {kind:'card', ref_id:'card', title:'Garden card', url:'/cards/4', host:null, snippet:'', score:1, updated_at:''},
      {kind:'collection_row', ref_id:'link', title:'Garden reference', url:'https://example.test/reference',
        host:'example.test', snippet:'Reading', score:.5, updated_at:''},
    ]));
    expect(rows().slice(0, early.length)).toEqual(early);
    expect(field.getAttribute('aria-activedescendant')).toBe(active);
    expect(host.querySelectorAll('[role="group"][aria-label="Saved links, 2 results"]')).toHaveLength(1);
    expect([...host.querySelectorAll('h3')].filter(h => h.textContent === 'Saved links2')).toHaveLength(1);
    expect(rows().filter(row => row.dataset.group === 'Saved links')).toHaveLength(2);
  } finally { vi.useRealTimers(); }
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

it('uses Alt+Enter for a floating result and ordinary Enter follows the full browser preference', async () => {
  enableMiniBrowser('browserOpenTab');
  setBrowserLinkPreference('full');
  await mount('arxiv.org');
  expect(rows().filter(row => row.getAttribute('aria-label')?.startsWith('Go to arxiv.org'))).toHaveLength(1);
  await pressEnter(true);
  expect(methodCalls('browserPeek')).toEqual([
    ['LemmaLife', 'browserPeek', {url: 'https://arxiv.org/', mode: 'float', from: 'search'}],
  ]);
  expect(methodCalls('browserOpenTab')).toHaveLength(0);
  await pressEnter();
  expect(methodCalls('browserOpenTab')).toEqual([['LemmaLife', 'browserOpenTab', {url: 'https://arxiv.org/'}]]);
  expect(methodCalls('browserPeek')).toHaveLength(1);
});

it('waits for the explicit mini-browser choice after long-pressing a phone bookmark', async () => {
  enableMiniBrowser('browserSearchLocal', 'browserOpenTab');
  await mount('garden');
  const result = rows().find(row => row.textContent?.includes(bookmark.title))!;
  expect(result).toBeTruthy();
  vi.useFakeTimers();
  try {
    await act(async () => {
      result.dispatchEvent(new MouseEvent('pointerdown', {button: 0, bubbles: true}));
      await vi.advanceTimersByTimeAsync(500);
      result.dispatchEvent(new MouseEvent('pointerup', {button: 0, bubbles: true}));
      result.click();
    });
    expect(methodCalls('browserPeek')).toHaveLength(0);
    expect(methodCalls('browserOpenTab')).toHaveLength(0);
    expect(button('Open in mini browser')).toBeDefined();
    await act(async () => button('Open in mini browser')!.click());
    expect(methodCalls('browserPeek')).toEqual([
      ['LemmaLife', 'browserPeek', {url: bookmark.url, mode: 'float', from: 'search'}],
    ]);
    expect(methodCalls('browserPeekContext')).toHaveLength(0);
  } finally {
    vi.useRealTimers();
  }
});

it('keeps an explicit pin action for a saved link alongside its mini-browser action', async () => {
  enableMiniBrowser('browserOpenTab');
  const url = 'https://example.test/reference';
  accountSearch.mockResolvedValue([{kind:'collection_row',ref_id:'owner:collection:4:reference',title:'Topology reference',
    snippet:'Reading · Reference',url,host:'example.test',updated_at:'2026-12-08T00:00:00Z',score:.8}]);
  await mount('topology');
  const row=rows().find(result=>result.dataset.group==='Saved links')!;
  await act(async()=>row.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})));
  expect(button('Open in mini browser')).toBeDefined();
  expect(button('Pin result')).toBeDefined();
  await act(async()=>button('Pin result')!.click());
  expect(readSearchHistory().pins.map(result=>result.action)).toEqual([{type:'browser',url}]);
  expect(methodCalls('browserPeek')).toHaveLength(0);
});

it('does not send a private Money query through the new browser shortcuts', async () => {
  enableMiniBrowser('browserSearchLocal', 'browserSuggest', 'browserOpenTab');
  window.history.replaceState(null, '', '/lemma/?flags=universalSearch,miniBrowser,money');
  await mount('spent on travel this month');
  await pressEnter(true);
  await act(async () => host.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',ctrlKey:true,bubbles:true,cancelable:true})));
  expect(nativePromise.mock.calls.filter(([,method])=>method!=='lifeCapabilities')).toEqual([]);
  expect(accountSearch).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('Money searches stay on this device.');
});

it('records a saved link only after the Owner chooses a browser in the Ask prompt', async () => {
  enableMiniBrowser('browserOpenTab');
  setBrowserLinkPreference('ask');
  const url='https://example.test/reference';
  accountSearch.mockResolvedValue([{kind:'collection_row',ref_id:'owner:collection:4:reference',title:'Topology reference',
    snippet:'Reading · Reference',url,host:'example.test',updated_at:'2026-12-08T00:00:00Z',score:.8}]);
  await mount('topology');
  const savedLink=()=>rows().find(row=>row.dataset.group==='Saved links')!;
  await act(async()=>savedLink().click());
  expect(button('Cancel')).toBeDefined();
  await act(async()=>button('Cancel')!.click());
  expect(methodCalls('browserPeek')).toHaveLength(0);
  expect(methodCalls('browserOpenTab')).toHaveLength(0);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(readSearchHistory()).toEqual({recents:[],pins:[],openCounts:{}});

  await act(async()=>savedLink().click());
  await act(async()=>button('Mini browser')!.click());
  expect(methodCalls('browserPeek')).toEqual([['LemmaLife','browserPeek',{url,mode:'float',from:'search'}]]);
  expect(readSearchHistory().recents.map(row=>row.action)).toEqual([{type:'browser',url}]);
  expect(Object.values(readSearchHistory().openCounts)).toEqual([1]);
});
