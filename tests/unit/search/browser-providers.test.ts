// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {
  browserSearchProviders, hasBrowserSearch, hasBrowserSearchSettings, hasBrowserSuggestions,
} from '../../../src/features/search/browserProviders';
import {parseSearchIntent} from '../../../src/features/search/intent';
import type {SearchScope} from '../../../src/features/search/types';
import {looksLikeBrowserSearchSecret} from '../../../src/platform/browser';

const [local, suggestions] = browserSearchProviders;
const browserMethods = ['browserSearchLocal', 'browserSuggest', 'browserSettingsOpen'];
const garden = 'https://example.test/garden';
const tab = {kind: 'tab', title: 'Open garden tab', url: garden};
const bookmark = {kind: 'bookmark', title: 'Garden books', url: `${garden}/bookmarked`};
const history = {kind: 'history', title: 'Garden visits', url: `${garden}/visited`};
const personal = {ok: true, results: [tab, bookmark, history]};
const searchEngines = {ok: true, suggestions: ['garden design', 'garden plants']};
const signal = new AbortController().signal;

function phone(methods = browserMethods, platform = 'android') {
  const nativePromise = vi.fn<(plugin: string, method: string, options: unknown) => Promise<unknown>>(async (_plugin, method) =>
    method === 'browserSearchLocal' ? personal : searchEngines);
  vi.stubGlobal('androidBridge', {postMessage: vi.fn()});
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => platform !== 'web', getPlatform: () => platform, nativePromise,
    PluginHeaders: [{name: 'LemmaLife', methods: methods.map(name => ({name, rtype: 'promise'}))}],
  });
  return nativePromise;
}

function search(query: string, scope: SearchScope = 'all') {
  const intent = parseSearchIntent(query, scope);
  return Promise.all([local.search(intent, signal), suggestions.search(intent, signal)]);
}

beforeEach(() => {
  window.history.replaceState(null, '', '/lemma/?flags=universalSearch');
  localStorage.clear();
});
afterEach(() => {
  window.history.replaceState(null, '', '/lemma/');
  vi.unstubAllGlobals();
});

it('groups Personal tabs and history as Browser, joins bookmarks to Saved links, and keeps results transient', async () => {
  const nativePromise = phone();
  expect(hasBrowserSearch()).toBe(true);
  expect(hasBrowserSuggestions()).toBe(true);
  expect(hasBrowserSearchSettings()).toBe(true);
  const [rows, web] = await search('garden');
  expect(rows).toMatchObject([
    {group: 'Browser', title: tab.title, subtitle: 'Tab · on this phone', action: {type: 'browser', url: tab.url}, remember: false},
    {group: 'Saved links', title: bookmark.title, subtitle: 'Bookmark · on this phone', action: {type: 'browser', url: bookmark.url}, remember: false},
    {group: 'Browser', title: history.title, subtitle: 'History · on this phone', action: {type: 'browser', url: history.url}, remember: false},
  ]);
  expect(web).toMatchObject([
    {group: 'Web', title: 'garden design', action: {type: 'web', query: 'garden design'}, remember: false},
    {group: 'Web', title: 'garden plants', action: {type: 'web', query: 'garden plants'}, remember: false},
  ]);
  expect(nativePromise.mock.calls).toEqual([
    ['LemmaLife', 'browserSearchLocal', {q: 'garden', limit: 50}],
    ['LemmaLife', 'browserSuggest', {q: 'garden'}],
  ]);
  expect(localStorage.length).toBe(0);
});

it('searches the native collection for the Browser chip and narrows @tabs to open tabs', async () => {
  const nativePromise = phone();
  const [browser, web] = await search('garden', 'browser');
  const [tabs, tabWeb] = await search('@tabs garden');
  expect(browser.map(row => [row.group, row.title])).toEqual([
    ['Browser', tab.title], ['Browser', bookmark.title], ['Browser', history.title],
  ]);
  expect(tabs.map(row => row.title)).toEqual([tab.title]);
  expect(web).toEqual([]);
  expect(tabWeb).toEqual([]);
  expect(nativePromise.mock.calls).toEqual([
    ['LemmaLife', 'browserSearchLocal', {q: 'garden', limit: 50}],
    ['LemmaLife', 'browserSearchLocal', {q: 'garden', limit: 50}],
  ]);
});

it('never requests a Private profile and discards unexpected Private rows or unsafe browser addresses', async () => {
  const nativePromise = phone(['browserSearchLocal']);
  nativePromise.mockResolvedValueOnce({ok: true, results: [
    tab,
    {...tab, title: 'Private marker', private: true},
    {...history, title: 'Private profile', profile: 'private'},
    {...bookmark, title: 'Unknown kind', kind: 'private'},
    {...history, title: 'Unsafe URL', url: 'javascript:alert(1)'},
    {...history, title: 'Credential-bearing URL', url: 'https://user@example.test/'},
  ]});
  const [rows] = await search('garden');
  expect(rows.map(row => row.title)).toEqual([tab.title]);
  expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserSearchLocal', {q: 'garden', limit: 50});
});

it('renders no suggestions when the setting is disabled on the phone', async () => {
  const nativePromise = phone(['browserSuggest']);
  nativePromise.mockResolvedValueOnce({ok: true, suggestions: []});
  await expect(search('garden')).resolves.toEqual([[], []]);
  expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserSuggest', {q: 'garden'});
});

it.each(['web', 'ios', 'android'])('contributes no rows on %s without the Android capabilities', async platform => {
  const nativePromise = phone(platform === 'android' ? [] : browserMethods, platform);
  expect(hasBrowserSearch()).toBe(false);
  expect(hasBrowserSuggestions()).toBe(false);
  expect(hasBrowserSearchSettings()).toBe(false);
  await expect(search('garden')).resolves.toEqual([[], []]);
  expect(nativePromise).not.toHaveBeenCalled();
});

it('drops independent bridge refusals and rejections without throwing', async () => {
  const nativePromise = phone();
  nativePromise.mockRejectedValueOnce(new Error('Database closed')).mockResolvedValueOnce({ok: false, error: 'unavailable'});
  await expect(search('garden')).resolves.toEqual([[], []]);
  expect(nativePromise).toHaveBeenCalledTimes(2);
});

it('makes no A23 calls if universalSearch is off', async () => {
  window.history.replaceState(null, '', '/lemma/?flags=-universalSearch');
  const nativePromise = phone();
  expect(hasBrowserSearch()).toBe(false);
  expect(hasBrowserSuggestions()).toBe(false);
  expect(hasBrowserSearchSettings()).toBe(false);
  await expect(search('garden')).resolves.toEqual([[], []]);
  expect(nativePromise).not.toHaveBeenCalled();
});

it.each([
  'reference 1234567', 'OTP 1234', '12345', '123 456', 'verification code: 12 34',
  '4111-1111-1111-1111', '4111 1111 1111 1111', '4111.1111.1111.1111', 'OTP: １２３４', '1234 ٥٦٧٨ 90123',
  'Your OTP is 1', 'otp1234', 'CVV: 9',
  '2FA code: 1234', 'verification-code: 12 34', 'one-time-code: 12 34', 'card-number: 12',
  'two-factor-code: 12', 'security_code: 12', 'verification/code: 12',
])('blocks secret-looking text before the suggestion call (%s)', async secret => {
  const nativePromise = phone(['browserSuggest']);
  expect(looksLikeBrowserSearchSecret(secret)).toBe(true);
  await expect(suggestions.search({query: secret, scope: 'all', kind: 'text', privateMoney: false}, signal)).resolves.toEqual([]);
  expect(nativePromise).not.toHaveBeenCalled();
});

it.each(['garden from 2026', 'chapter 12'])('still suggests for ordinary queries containing short numbers (%s)', async q => {
  const nativePromise = phone(['browserSuggest']);
  expect(looksLikeBrowserSearchSecret(q)).toBe(false);
  const [, rows] = await search(q);
  expect(rows).toHaveLength(2);
  expect(nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserSuggest', {q});
});
