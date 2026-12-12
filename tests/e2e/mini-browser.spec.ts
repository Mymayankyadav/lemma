import {resolve, sep} from 'node:path';
import {expect, test, type Locator, type Page} from '@playwright/test';
import {buildMoneyPersona, moneyId} from '../../src/data/money/persona';
import {demoMoneyStorage} from '../fixtures/os-f6-money';
import {setBetaTesting} from './helpers/beta';

type MiniHost = {
  calls: {method: string; options: unknown}[];
  dock: (layout: 'dock-bottom' | 'dock-side' | 'none') => void;
};
type MiniWindow = Window & {__miniHost: MiniHost};

async function fakeNativeHost(page: Page) {
  // Serve the built app at the actual trusted Capacitor origin. No bridge
  // security guard is disabled to make the fixture work.
  const dist = resolve('dist');
  await page.route('https://localhost/lemma/**', async route => {
    const path = new URL(route.request().url()).pathname.slice('/lemma/'.length);
    const file = resolve(dist, path || 'index.html');
    if (!file.startsWith(dist + sep)) return route.abort();
    await route.fulfill({path: file});
  });
  await page.addInitScript(() => {
    localStorage.setItem('lemma.android.welcomeSeen', 'true');
    const calls: {method: string; options: unknown}[] = [];
    let state: Record<string, unknown> | null = null;
    const publish = () => window.dispatchEvent(new CustomEvent('browserPeekState', {detail: state ??
      {mode: null, tabId: null, title: null, url: null, loading: false, claude: 'none'}}));
    Object.assign(window, {
      androidBridge: {postMessage: () => undefined},
      Capacitor: {
        isNativePlatform: () => true, getPlatform: () => 'android',
        PluginHeaders: [{name: 'LemmaLife', methods: [
          ...['lifeCapabilities', 'browserOpen', 'browserPeek', 'browserPeekSet', 'browserPeekClose', 'browserPeekContext', 'browserSettingsOpen'].map(name => ({name, rtype: 'promise'})),
        ]}],
        nativePromise: async (_plugin: string, method: string, options: Record<string, unknown>) => {
          calls.push({method, options});
          if (method === 'lifeCapabilities') return {ok: true, bridgeVersion: 4, enabled: true,
            capabilities: {miniBrowser: {available: true, permission: 'not-needed'}}};
          if (method === 'browserPeek') {
            state = {mode: options.mode, tabId: 'fixture-tab', title: 'Reference page', url: options.url, loading: false, claude: 'none'};
            publish(); return {ok: true, shown: true, tabId: 'fixture-tab'};
          }
          if (method === 'browserPeekContext') return {title: 'Reference page', url: 'https://arxiv.org/', selection: 'A selected phrase'};
          return {ok: true};
        },
      },
      __miniHost: {
        calls,
        dock: (layout: 'dock-bottom' | 'dock-side' | 'none') => {
          document.documentElement.style.setProperty('--lemma-peek', layout);
          state = layout === 'none' ? null : {mode: 'dock', tabId: 'fixture-tab', title: 'Reference page', url: 'https://arxiv.org/', loading: false, claude: 'none'};
          publish();
        },
      },
    });
  });
}

async function openWebResult(page: Page, opener: Locator, title = 'Search') {
  await opener.click();
  const search = page.getByRole('dialog', {name: title, exact: true});
  const input = search.getByRole('combobox', {name: 'Search', exact: true});
  await expect(input).toBeFocused();
  await input.fill('arxiv.org');
  await expect(search.getByRole('option', {name: title === 'Lemma bar' ? 'Go to arxiv.org: Go' : 'Go to arxiv.org', exact: true})).toBeVisible();
  await input.press('Alt+Enter');
  await expect.poll(() => page.evaluate(() => (window as MiniWindow).__miniHost.calls.filter(call => call.method === 'browserPeek'))).toEqual([
    {method: 'browserPeek', options: {url: 'https://arxiv.org/', mode: 'float', from: 'search'}},
  ]);
  return {search, input};
}

test.use({serviceWorkers: 'block'});

test('Beta Settings search opens Browser preferences and waits for a tap before opening native settings', async ({page}) => {
  await fakeNativeHost(page);
  await setBetaTesting(page);
  await page.goto('https://localhost/lemma/?demo=1&flags=v7Shell,v6Shell,osNav,v8Look,miniBrowser#/settings');
  await page.getByRole('searchbox', {name: 'Search settings'}).fill('Open links from Lemma in');
  await page.getByRole('link', {name: /Open links from Lemma in/}).click();
  await expect(page).toHaveURL(/section=browser/);
  const openSettings = page.getByRole('button', {name: /Open browser settings/i});
  await expect(openSettings).toBeVisible();
  const settingsCalls = () => page.evaluate(() => (window as MiniWindow).__miniHost.calls.filter(call => call.method === 'browserSettingsOpen'));
  expect(await settingsCalls()).toEqual([]);
  await openSettings.click();
  await expect.poll(settingsCalls).toEqual([{method: 'browserSettingsOpen', options: {}}]);
});

test('the Browser dock resumes the last tab and its destination keeps the mini-browser Search action', async ({page}) => {
  await fakeNativeHost(page);
  await setBetaTesting(page);
  // V12: this spec tests the v8 look with Beta testing on, so it pins -v12Look (as OS-L50 pinned -v8Look).
  const flags = 'v7Shell,v6Shell,osNav,v8Look,-v12Look,miniBrowser,browserLinks,-universalSearch';
  await page.goto(`https://localhost/lemma/?demo=1&flags=${flags}#/review`);
  await page.getByRole('navigation', {name: 'Main navigation'}).getByRole('link', {name: 'Browser', exact: true}).click();
  const nativeOpens = () => page.evaluate(() => (window as MiniWindow).__miniHost.calls.filter(call => call.method === 'browserOpen'));
  await expect.poll(nativeOpens).toEqual([{method: 'browserOpen', options: {}}]);
  await expect(page).toHaveURL(/#\/review$/);

  await page.evaluate(() => { location.hash = '/browser'; });
  const opener = page.getByRole('button', {name: 'Search Lemma or the web…', exact: true});
  const {search} = await openWebResult(page, opener);
  await expect(search.getByRole('button', {name: 'Search the web', exact: true})).toBeVisible();
  expect(await nativeOpens()).toEqual([{method: 'browserOpen', options: {}}]);
  await expect(page).toHaveURL(/#\/browser$/);
});

test('OS-L48: a 390×844 native workspace keeps focused work usable through dock, keyboard strip, and restore', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await fakeNativeHost(page);
  await page.goto('https://localhost/lemma/?demo=1&flags=v7Shell,v6Shell,miniBrowser,browserLinks#/');
  const shell = page.locator('.v7-shell');
  await expect(shell).toBeVisible();
  const opener = page.getByRole('navigation', {name: 'Page actions'}).getByRole('button', {name: 'Search', exact: true});
  const {input} = await openWebResult(page, opener);

  await page.evaluate(() => (window as MiniWindow).__miniHost.dock('dock-bottom'));
  await page.setViewportSize({width: 390, height: 422});
  await expect(shell).toHaveAttribute('data-lemma-peek', 'dock-bottom');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('arxiv.org');
  await expect(input).toBeInViewport({ratio: 1});
  await input.fill('topology');
  // The native browser collapses to its strip while the workspace keyboard is open.
  await page.setViewportSize({width: 390, height: 600});
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('topology');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(await input.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth;
  })).toBe(true);
  expect(await page.evaluate(() => (window as MiniWindow).__miniHost.calls.some(call => call.method === 'browserPeekContext'))).toBe(false);

  await page.evaluate(() => (window as MiniWindow).__miniHost.dock('none'));
  await page.setViewportSize({width: 390, height: 844});
  await expect(shell).not.toHaveAttribute('data-lemma-peek');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('topology');
});

for (const universal of [false, true]) test(`OS-L48 opens a mini-browser result and restores Today focus with the ${universal ? 'unified Lemma bar' : 'legacy Search sheet'}`, async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await fakeNativeHost(page);
  const searchFlag = universal ? 'universalSearch' : '-universalSearch';
  await page.goto(`https://localhost/lemma/?demo=1&flags=v7Shell,v6Shell,v8Look,miniBrowser,browserLinks,${searchFlag}#/`);
  const opener = page.locator('[data-today-lemma-bar]').getByRole('button', {name: 'Search or ask Lemma…', exact: true});
  const {search, input} = await openWebResult(page, opener, universal ? 'Lemma bar' : 'Search');
  if (!universal) {
    await page.keyboard.press('Escape');
    await expect(input).toHaveValue('');
  }
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('OS-L48 checks only the Owner’s item name from the v8 Wishlist verdict', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await fakeNativeHost(page);
  const snapshot = buildMoneyPersona();
  snapshot.wishlist = [{id: moneyId(901), version: 1, title: 'Fixture lamp · ₹8,765 at Fixture Books', amountMinor: 876_500,
    checkOn: '2026-12-10', addedOn: '2026-12-09', status: 'waiting'}];
  await page.addInitScript(({key, state}) => {
    if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, JSON.stringify({state}));
  }, {key: demoMoneyStorage, state: snapshot});
  await page.goto('https://localhost/lemma/?demo=1&flags=v7Shell,v6Shell,v8Look,money,miniBrowser#/money/settings');
  await page.getByRole('switch', {name: 'Google Search', exact: true}).check();
  await page.evaluate(() => { location.hash = '/money/wishlist'; });
  await page.getByRole('button', {name: /^Fixture lamp/}).click();
  const wishlist = page.getByRole('dialog', {name: /^Fixture lamp/});
  const checkPrice = wishlist.locator('[data-money-check-price-slot="wishlist"]').getByRole('button', {name: 'Check price', exact: true});
  await checkPrice.click();
  const chooser = page.getByRole('dialog', {name: 'Check price', exact: true});
  const name = chooser.getByRole('textbox', {name: 'Item name', exact: true});
  const google = chooser.getByRole('button', {name: 'Google Search', exact: true});
  const browserCalls = () => page.evaluate(() => (window as MiniWindow).__miniHost.calls
    .filter(call => call.method.startsWith('browserOpen') || call.method === 'browserPeek'));
  await expect(name).toHaveValue('');
  await expect(google).toBeDisabled();
  await name.fill('Fixture lamp');
  expect(await browserCalls()).toEqual([]);
  await google.click();
  await expect.poll(browserCalls).toEqual([
    {method: 'browserPeek', options: {url: 'https://www.google.com/search?q=Fixture+lamp', mode: 'float', from: 'money'}},
  ]);
  await expect(chooser).toHaveCount(0);
  await expect(wishlist).toBeVisible();
});
