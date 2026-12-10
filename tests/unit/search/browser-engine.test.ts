// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import type {SearchDocument} from '../../../src/data/search/searchEverything';
import {browserSearchProviders, hasBrowserSearch, hasBrowserSuggestions} from '../../../src/features/search/browserProviders';
import {startSearch} from '../../../src/features/search/engine';
import {groupSearchRows} from '../../../src/features/search/ranking';
import type {SearchOptions, SearchRow} from '../../../src/features/search/types';

const accountSearch = vi.hoisted(() => vi.fn<(query: string) => Promise<SearchDocument[]>>());
vi.mock('../../../src/data/search/searchEverything', async importOriginal => ({
  ...await importOriginal<typeof import('../../../src/data/search/searchEverything')>(),
  searchEverything: accountSearch,
}));

const tab = {kind: 'tab', title: 'On-device garden tab', url: 'https://example.test/open'};
const bookmark = {kind: 'bookmark', title: 'On-device garden bookmark', url: 'https://example.test/bookmarked'};
const localReply = {ok: true, results: [tab, bookmark]};
const suggested = 'garden design';
const suggestReply = {ok: true, suggestions: [suggested]};
const stopSearches: Array<() => void> = [];

function phone(localMs: number, suggestMs: number, includeMethods = true) {
  const nativePromise = vi.fn(async (_plugin: string, method: string) => method === 'browserSearchLocal'
    ? after(localMs, localReply)
    : after(suggestMs, suggestReply));
  const methods = includeMethods ? ['browserSearchLocal', 'browserSuggest'] : [];
  vi.stubGlobal('androidBridge', {postMessage: vi.fn()});
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => true, getPlatform: () => 'android', nativePromise,
    PluginHeaders: [{name: 'LemmaLife', methods: methods.map(name => ({name, rtype: 'promise'}))}],
  });
  return nativePromise;
}

function after<T>(ms: number, result: T): Promise<T> {
  return new Promise(resolve => setTimeout(() => resolve(result), ms));
}

function observe(query: string, overrides: Partial<SearchOptions> = {}) {
  let visible: readonly SearchRow[] = [];
  const stop = startSearch(query, {
    scope: 'all', session: 'demo:default', providers: browserSearchProviders,
    webFirst: hasBrowserSearch() || hasBrowserSuggestions(), ...overrides,
  }, next => { visible = next; });
  stopSearches.push(stop);
  return () => visible;
}

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState(null, '', '/lemma/?flags=universalSearch');
  accountSearch.mockReset().mockResolvedValue([]);
});

afterEach(() => {
  for (const stop of stopSearches.splice(0)) stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/lemma/');
});

it('silently discards browser and suggestion results that miss 50 ms and 300 ms respectively', async () => {
  const nativePromise = phone(51, 301);
  const visible = observe('garden');
  await vi.advanceTimersByTimeAsync(305);
  expect(nativePromise).toHaveBeenCalledTimes(2);
  expect(visible().some(row => row.title === tab.title || row.title === bookmark.title || row.title === suggested)).toBe(false);
  expect(visible().some(row => row.action.type === 'web')).toBe(true);
});

it('appends late suggestions after visible rows and retains Ask at the end', async () => {
  phone(49, 299);
  const visible = observe('garden');
  await vi.advanceTimersByTimeAsync(55);
  expect(visible().some(row => row.title === tab.title)).toBe(true);
  expect(visible().some(row => row.title === suggested)).toBe(false);
  const published = visible().filter(row => row.group !== 'Ask').map(row => row.id);

  await vi.advanceTimersByTimeAsync(245);
  const nonAsk = visible().filter(row => row.group !== 'Ask');
  expect(nonAsk.slice(0, published.length).map(row => row.id)).toEqual(published);
  expect(nonAsk.at(-1)).toMatchObject({title: suggested, group: 'Web'});
  expect(visible().at(-1)?.group).toBe('Ask');
});

it('merges a fast phone bookmark and late account links once without sending phone content to account search (S-14)', async () => {
  const nativePromise = phone(15, 290);
  const accountRows: Array<Omit<SearchDocument, 'host' | 'updated_at' | 'score'>> = [
    {kind: 'collection_row', title: 'Garden collection item', snippet: 'Saved in the Gardening collection', url: 'https://example.test/collection', ref_id: 'collection-row'},
    {kind: 'capture', title: 'Garden capture', snippet: 'Captured on Today', url: 'https://example.test/capture', ref_id: 'capture'},
    {kind: 'activity', title: 'Garden web activity', snippet: 'Saved from web activity', url: 'https://example.test/activity', ref_id: 'activity'},
  ];
  const accountLinks = accountRows.map(row => ({...row, host: 'example.test', updated_at: '2026-12-06T00:00:00Z', score: .7}));
  accountSearch.mockImplementationOnce(() => after(180, accountLinks));
  const visible = observe('garden');
  await vi.advanceTimersByTimeAsync(60);
  expect(visible().some(row => row.title === tab.title)).toBe(true);
  expect(visible().filter(row => row.group === 'Saved links').map(row => row.title)).toEqual([bookmark.title]);
  const published = visible().filter(row => row.group !== 'Ask').map(row => row.id);

  await vi.advanceTimersByTimeAsync(130);
  const groups = groupSearchRows(visible()).filter(group => group.name === 'Saved links');
  expect(visible().slice(0, published.length).map(row => row.id)).toEqual(published);
  expect(groups).toHaveLength(1);
  const links = groups.flatMap(group => group.rows);
  expect(links).toHaveLength(4);
  expect(links.map(row => row.title)).toEqual(expect.arrayContaining([bookmark.title, ...accountLinks.map(row => row.title)]));
  expect(links.find(row => row.title === bookmark.title)).toMatchObject({subtitle: 'Bookmark · on this phone', remember: false});
  expect(links.every(row => Boolean(row.subtitle))).toBe(true);
  expect(accountSearch.mock.calls.map(([q]) => q)).toEqual(['garden']);
  expect(nativePromise).toHaveBeenCalledWith('LemmaLife', 'browserSearchLocal', {q: 'garden', limit: 50});
});

it('has the same results as the base Lemma bar if neither native provider is advertised', async () => {
  const nativePromise = phone(0, 0, false);
  const absent = observe('garden');
  const base = observe('garden', {providers: [], webFirst: false});
  await vi.advanceTimersByTimeAsync(300);
  expect(absent()).toEqual(base());
  expect(nativePromise).not.toHaveBeenCalled();
});

it.each(['garden', '@tabs garden', '@browser garden'])('searches local phone data for %s while the initial Money snapshot loads', async query => {
  const nativePromise = phone(10, 10);
  const visible = observe(query, {deferExternal: true, money: {enabled: true, locked: false}});
  await vi.advanceTimersByTimeAsync(30);
  expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserSearchLocal', {q: 'garden', limit: 50});
  expect(visible().some(row => row.title === tab.title)).toBe(true);
  if (query === 'garden') expect(visible().some(row => row.title === bookmark.title && row.group === 'Saved links')).toBe(true);
  expect(visible().some(row => row.group === 'Web' || row.group === 'Ask')).toBe(false);
  expect(accountSearch).not.toHaveBeenCalled();
});

it('still keeps recognized Money text out of phone providers while offline', async () => {
  const nativePromise = phone(10, 10);
  const visible = observe('@tabs current balance in Cash', {deferExternal: true, money: {enabled: true, locked: false}});
  await vi.advanceTimersByTimeAsync(30);
  expect(nativePromise).not.toHaveBeenCalled();expect(accountSearch).not.toHaveBeenCalled();
  expect(visible()).toEqual([]);
});
