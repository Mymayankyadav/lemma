import {createServer} from 'node:http';
import {once} from 'node:events';
import {expect, type Page} from '@playwright/test';
import {test, withOsL51WebView} from './helpers/os-l51-webview';
import {setBetaTesting} from './helpers/beta';
import {liveTutorFixtureResponse, prepareLiveTutor} from './helpers/live-tutor';
import {installOsL51AndroidBrowser, type BrowserCall, type BrowserFixture, type BrowserTabs} from './helpers/os-l51-android';

// V12: this spec tests the v8 look with Beta testing on, so it pins -v12Look (as OS-L50 pinned -v8Look).
const flags = 'v7Shell,v6Shell,osNav,v8Look,-v12Look,life,money,reader,padLocal,browserLinks,-captureMenu';
const address = (path: string, extra = '') => `/lemma/?demo=1&flags=${flags}${extra}#${path}`;
const mainNavigation = (page: Page) => page.getByRole('navigation', {name: 'Main navigation'});
async function androidBrowser(page: Page, result: Parameters<typeof installOsL51AndroidBrowser>[0] = 'opened') {
  await page.addInitScript(installOsL51AndroidBrowser, result);
}

const browserCalls = (page: Page) => page.evaluate(() =>
  (window as unknown as {osL51BrowserCalls: BrowserCall[]}).osL51BrowserCalls.filter(call => call.method !== 'browserSessions'),
);

async function openNativeWorkspace(page: Page, fixture: BrowserFixture, origin: string) {
  await androidBrowser(page, fixture);
  await page.goto(new URL(address('/review'), origin).href);
}

async function openBrowserMenu(page: Page) {
  const trigger = mainNavigation(page).getByRole('button', {name: 'Browser shortcuts', exact: true});
  await trigger.focus();
  await page.keyboard.press('Enter');
  return page.getByRole('menu');
}

test.beforeEach(async ({page}) => {
  await setBetaTesting(page);
});

for (const width of [390, 700, 1100]) {
  test(`OS-L51 Android Browser resumes the last tab at ${width} px`, async ({page}) => {
    await page.setViewportSize({width, height: 844});
    await androidBrowser(page);
    await page.goto(address('/review'));
    await mainNavigation(page).getByRole('link', {name: 'Browser', exact: true}).click();
    await expect.poll(() => browserCalls(page)).toEqual([{method: 'browserOpen', options: {}}]);
    await expect(page).toHaveURL(/#\/review$/);
    await expect(page.getByRole('heading', {name: 'Review', exact: true})).toBeVisible();
    await expect(page.getByRole('dialog', {name: 'Search', exact: true})).toHaveCount(0);
  });
}

test('wide Option B distinguishes More from the Library scroll control', async ({page}) => {
  await page.setViewportSize({width: 1180, height: 820});
  await page.goto(address('/review'));
  await page.getByRole('button', {name: 'More library links', exact: true}).click();
  await expect(page.getByRole('navigation', {name: 'Library'}).locator('a:focus')).toHaveCount(1);
  await expect(page).toHaveURL(/#\/review$/);
  await mainNavigation(page).getByRole('link', {name: 'More', exact: true}).click();
  await expect(page).toHaveURL(/#\/more$/);
});

test('OS-L51 wide keyboard Browser shortcut also resumes the last tab', async ({page}) => {
  await page.setViewportSize({width: 1100, height: 844});
  await androidBrowser(page);
  await page.goto(address('/review'));
  await expect(mainNavigation(page)).toBeVisible();
  await page.keyboard.press('4');
  await expect.poll(() => browserCalls(page)).toEqual([{method: 'browserOpen', options: {}}]);
  await expect(page).toHaveURL(/#\/review$/);
});

test('OS-L51 unsupported Android host uses the Browser destination', async ({page}) => {
  await androidBrowser(page, 'unsupported');
  await page.goto(address('/review'));
  await mainNavigation(page).getByRole('link', {name: 'Browser', exact: true}).click();
  await expect(page).toHaveURL(/#\/browser$/);
  await expect(page.getByRole('heading', {name: 'Browser', exact: true})).toBeVisible();
  await expect.poll(() => browserCalls(page)).toEqual([{method: 'browserOpen', options: {}}]);
});

test('OS-L51 a refused native open stays in place and permits retry', async ({page}) => {
  await androidBrowser(page, 'failed');
  await page.goto(address('/review'));
  const browser = mainNavigation(page).getByRole('link', {name: 'Browser', exact: true});
  await browser.click();
  await expect(page.getByText('Could not open Lemma’s browser. Try again.', {exact: true})).toBeVisible();
  await expect(page).toHaveURL(/#\/review$/);
  await browser.click();
  await expect.poll(async () => (await browserCalls(page)).length).toBe(2);
});

test('OS-L51 browserLinks off keeps Android on the web destination', async ({page}) => {
  await androidBrowser(page);
  await page.goto(address('/review', ',-browserLinks'));
  await mainNavigation(page).getByRole('link', {name: 'Browser', exact: true}).click();
  await expect(page).toHaveURL(/#\/browser$/);
  expect(await browserCalls(page)).toEqual([]);
});

test('the WebView drains a pending forwarded response before its fixture ends', async ({page}) => {
  let finishResponse!: () => void;
  let sent = false;
  const server = createServer((_request, response) => {
    finishResponse = () => { response.end('forwarded asset'); sent = true; };
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture port');
  let navigation: ReturnType<Page['goto']> | undefined;
  try {
    await withOsL51WebView(page, `http://127.0.0.1:${address.port}`, async origin => {
      const received = once(server, 'request');
      navigation = page.goto(`${origin}/lemma/asset`);
      await received;
      // The test body ends while the upstream server still holds the response.
      setImmediate(finishResponse);
    });
    expect(sent).toBe(true);
    expect(await (await navigation)?.text()).toBe('forwarded asset');
  } finally {
    await navigation;
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('OS-L51 an older Android host exposes only Last tab in the Browser menu', async ({page, webViewOrigin}) => {
  await openNativeWorkspace(page, {sessions: 'unsupported'}, webViewOrigin);
  const menu = await openBrowserMenu(page);
  await expect(menu.getByRole('menuitem')).toHaveText(['Last tab']);
  await menu.getByRole('menuitem', {name: 'Last tab', exact: true}).click();
  await expect.poll(() => browserCalls(page)).toEqual([{method: 'browserOpen', options: {}}]);
});

for (const tabCount of [23, 24]) {
  test(`OS-L51 New tab uses the atomic capability with ${tabCount} tabs open`, async ({page, webViewOrigin}) => {
    await openNativeWorkspace(page, {newTab: 'available', tabCount}, webViewOrigin);
    const menu = await openBrowserMenu(page);
    await expect(menu.getByRole('menuitem')).toHaveText(['New tab', 'Last tab']);
    await menu.getByRole('menuitem', {name: 'New tab', exact: true}).click();
    await expect.poll(() => browserCalls(page)).toEqual([{method: 'browserNewTab', options: {}}]);
    await expect(page).toHaveURL(/#\/review$/);
    const state = () => page.evaluate(() => (window as unknown as {osL51BrowserTabs: BrowserTabs}).osL51BrowserTabs);
    await expect.poll(state).toEqual({count: 24, selected: tabCount === 24 ? 'https://example.org/selected' : 'about:blank'});
    const capacity = page.getByText('All browser tabs are in use. Close a tab and try again.', {exact: true});
    if (tabCount === 24) await expect(capacity).toBeVisible();
    else await expect(capacity).toHaveCount(0);
  });
}

test('OS-L51 an advertised New tab that answers unsupported is removed without another launch', async ({page, webViewOrigin}) => {
  await openNativeWorkspace(page, {newTab: 'unsupported'}, webViewOrigin);
  const menu = await openBrowserMenu(page);
  await menu.getByRole('menuitem', {name: 'New tab', exact: true}).click();
  await expect(page.getByText('New tabs are unavailable in this version of Lemma Browser.')).toBeVisible();
  await expect((await openBrowserMenu(page)).getByRole('menuitem')).toHaveText(['Last tab']);
  expect(await browserCalls(page)).toEqual([{method: 'browserNewTab', options: {}}]);
});

test('OS-L51 Watch Claude appears and opens only for an active session reported by this device', async ({page, webViewOrigin}) => {
  await openNativeWorkspace(page, {sessions: 'active'}, webViewOrigin);
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as {osL51BrowserCalls: BrowserCall[]}).osL51BrowserCalls.some(call => call.method === 'browserSessions'),
  )).toBe(true);
  const menu = await openBrowserMenu(page);
  await expect(menu.getByRole('menuitem')).toHaveText(['Last tab', 'Watch Claude']);
  await menu.getByRole('menuitem', {name: 'Watch Claude', exact: true}).click();
  await expect.poll(() => browserCalls(page)).toEqual([{method: 'browserOpen', options: {}}]);
  await expect(page).toHaveURL(/#\/review$/);
});

for (const host of ['website', 'iPad'] as const) {
  test(`OS-L51 ${host} Browser is an honest destination without a third-party iframe`, async ({page}) => {
    if (host === 'iPad') {
      await page.setViewportSize({width: 1180, height: 820});
      await page.addInitScript(() => Object.defineProperties(navigator, {
        userAgent: {get: () => 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Safari/604.1'},
        platform: {get: () => 'iPad'}, maxTouchPoints: {get: () => 5},
      }));
    }
    await page.goto(address('/review'));
    await mainNavigation(page).getByRole('link', {name: 'Browser', exact: true}).click();
    await expect(page).toHaveURL(/#\/browser$/);
    await expect(page.getByRole('heading', {name: 'Browser', exact: true})).toBeVisible();
    await expect(page.getByText('No recent web activity.', {exact: true})).toBeVisible();
    const sections = page.getByRole('navigation', {name: 'Browser sections'});
    await expect(sections.getByRole('link')).toHaveText([
      'Recent web activity', 'Collections', 'Pinned answers', 'Memories', 'Drive tasks',
      'Tabs from your phone', 'Bookmarks', 'History', 'Downloads',
    ]);
    await sections.getByRole('link', {name: 'Bookmarks', exact: true}).click();
    await expect(page.getByText('Bookmarks and history stay on your phone', {exact: true})).toBeVisible();
    await sections.getByRole('link', {name: 'History', exact: true}).click();
    await expect(page.getByText('Bookmarks and history stay on your phone', {exact: true})).toBeVisible();
    await expect(page.locator('#main-content iframe')).toHaveCount(0);
    await expect(page.locator('#main-content')).not.toContainText('example');
    await expect(page.locator('#main-content')).not.toContainText('lookup ·');
  });
}

test('OS-L51 with universalSearch off, Browser search opens the web in a new tab and workspace results in place', async ({page}) => {
  await page.context().route('https://www.google.com/**', route => route.fulfill({contentType: 'text/html', body: '<title>Web search fixture</title>'}));
  await page.goto(address('/browser', ',-universalSearch'));
  await page.getByRole('button', {name: 'Search Lemma or the web…', exact: true}).click();
  const search = page.getByRole('dialog', {name: 'Search', exact: true});
  await search.getByRole('combobox', {name: 'Search', exact: true}).fill('compact spaces');
  const opened = page.context().waitForEvent('page');
  await search.getByRole('button', {name: 'Search the web', exact: true}).click();
  const web = await opened;
  await expect(web).toHaveURL('https://www.google.com/search?q=compact+spaces');
  await expect(page).toHaveURL(/#\/browser$/);
  await web.close();
  await search.getByRole('combobox', {name: 'Search', exact: true}).fill('Real Analysis');
  await search.getByRole('option', {name: /^Real Analysis\b/}).first().click();
  await expect(page).toHaveURL(/#\/p\/real-analysis$/);
  await expect(search).toBeHidden();
});

test('OS-L51 the shared Lemma bar opens web searches in a new tab and indexed results in place', async ({page}) => {
  const {projectId, payload} = await prepareLiveTutor(page);
  const query = 'logic workspace';
  await page.route('**/rest/v1/**', route => {
    const request = route.request();
    const resource = new URL(request.url()).pathname.split('/rest/v1/')[1];
    if (resource === 'rpc/search_everything') {
      return route.fulfill({json: request.postDataJSON().q === query ? [{
        kind: 'project', ref_id: projectId, title: 'Logic workspace', snippet: 'Study path',
        url: '/p/logic', host: null, updated_at: '2026-12-08T12:00:00Z', score: 0.8,
      }] : []});
    }
    return route.fulfill({json: liveTutorFixtureResponse(payload, resource, request.headers().accept)});
  });
  await page.context().route('https://www.google.com/**', route => route.fulfill({contentType: 'text/html', body: '<title>Web search fixture</title>'}));
  await page.goto(`/lemma/?demo=0&flags=${flags},universalSearch,-money#/browser`);
  await page.getByRole('button', {name: 'Search Lemma or the web…', exact: true}).click();
  const search = page.getByRole('dialog', {name: 'Lemma bar', exact: true});
  const field = search.getByRole('combobox', {name: 'Search', exact: true});
  await expect(field).toBeFocused();
  await field.fill('compact spaces');
  const opened = page.context().waitForEvent('page');
  await search.getByRole('option', {name: /Search the web for “compact spaces”/}).click();
  const web = await opened;
  await expect(web).toHaveURL('https://www.google.com/search?q=compact%20spaces');
  await expect(page).toHaveURL(/#\/browser$/);
  await web.close();
  await field.fill(query);
  await search.getByRole('option', {name: /^Logic workspace\b/}).click();
  await expect(page).toHaveURL(/#\/p\/logic$/);
  await expect(search).toBeHidden();
  await page.goBack();
  await expect(field).toHaveValue(query);
  await expect(field).toBeFocused();
});

test('OS-L51 a saved legacy Browser link reaches the v8 destination without sample activity', async ({page}) => {
  await page.goto(address('/life/browser?section=collections'));
  await expect(page).toHaveURL(/#\/browser\?section=collections$/);
  await expect(page.getByRole('heading', {name: 'Collections', exact: true})).toBeVisible();
  await expect(page.getByText('No saved collections.', {exact: true})).toBeVisible();
  await expect(page.getByRole('heading', {name: 'Recent AI activity', exact: true})).toHaveCount(0);
});

for (const popOut of [false, true]) {
  test(`OS-L51 a saved collection link opens once with popOut ${popOut ? 'on' : 'off'}`, async ({page}) => {
    const href = 'https://journal.invalid/reading';
    const {payload} = await prepareLiveTutor(page);
    payload.life_collections = [{id: 'reading', title: 'Course reading', rows: [{
      position: 1, title: 'Compact spaces notes', url: href, note: '',
    }]}];
    await page.route('**/rest/v1/**', route => {
      const request = route.request();
      const resource = new URL(request.url()).pathname.split('/rest/v1/')[1];
      return route.fulfill({json: liveTutorFixtureResponse(payload, resource, request.headers().accept)});
    });
    await page.context().route(href, route => route.fulfill({contentType: 'text/html', body: '<title>Saved reading fixture</title>'}));
    await page.setViewportSize({width: 1180, height: 820});
    await page.addInitScript(() => {
      const open = window.open.bind(window);
      const features: string[] = [];
      Object.assign(window, {osL51WindowFeatures: features});
      window.open = (url, target, options) => {
        features.push(options ?? '');
        return open(url, target, options);
      };
    });
    const windowFeatures = () => page.evaluate(() => (window as unknown as {osL51WindowFeatures: string[]}).osL51WindowFeatures);
    const section = '/browser?section=collections';
    await page.goto(`/lemma/?demo=0&flags=${flags},-money,${popOut ? 'popOut' : '-popOut'}#${section}`);
    await page.locator('summary').filter({hasText: 'Course reading'}).click();
    const link = page.getByRole('link', {name: /Compact spaces notes/});
    await expect(link).toHaveAttribute('href', href);
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(await windowFeatures()).toEqual([]);
    const opened = page.context().waitForEvent('page');
    await link.click();
    const reading = await opened;
    await expect(reading).toHaveURL(href);
    await expect(page).toHaveURL(url => url.hash === `#${section}`);
    expect(await windowFeatures()).toEqual(popOut ? ['popup'] : []);
    await reading.close();
  });
}

test('OS-L51 the legacy Browser workspace stays available while the dock uses the new destination', async ({page}) => {
  await page.goto(address('/life/browser'));
  await expect(page.getByRole('heading', {name: 'Recent AI activity', exact: true})).toBeVisible();
  await expect(page).toHaveURL(/#\/life\/browser$/);
  await mainNavigation(page).getByRole('link', {name: 'Browser', exact: true}).click();
  await expect(page).toHaveURL(/#\/browser$/);
  await expect(page.getByRole('navigation', {name: 'Browser sections'})).toBeVisible();
});

test('OS-L51 a trailing-slash Browser URL keeps legacy web search and the active dock destination', async ({page}) => {
  await page.goto(address('/browser/', ',-universalSearch'));
  await expect(mainNavigation(page).getByRole('link', {name: 'Browser', exact: true})).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', {name: 'Search Lemma or the web…', exact: true}).click();
  await expect(page.getByRole('dialog', {name: 'Search', exact: true})
    .getByRole('button', {name: 'Search the web', exact: true})).toBeVisible();
});

test('OS-L51 independently disabled destinations retain an explicit availability path', async ({page}) => {
  await page.goto(address('/review', ',-money,-reader,-padLocal'));
  await mainNavigation(page).getByRole('link', {name: 'Money', exact: true}).click();
  await expect(page.getByText('Money is turned off on this device.', {exact: true})).toBeVisible();
  await expect(mainNavigation(page).getByRole('link', {name: 'Money', exact: true})).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', {name: 'Open Beta settings', exact: true})).toHaveAttribute('href', '#/settings?section=advanced&setting=beta-testing');
  await mainNavigation(page).getByRole('link', {name: 'More', exact: true}).click();
  await page.getByRole('navigation', {name: 'More destinations'}).getByRole('link', {name: 'Reader', exact: true}).click();
  await expect(page.getByText('Reader is turned off on this device.', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Back', exact: true}).click();
  await page.getByRole('navigation', {name: 'More destinations'}).getByRole('link', {name: 'Notebook', exact: true}).click();
  await expect(page.getByRole('link', {name: 'Open device Pad', exact: true})).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem('lemma.os-navigation', 'A'));
  await page.reload();
  await page.getByRole('link', {name: 'Back to More', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'More', exact: true})).toBeVisible();
});

test('OS-L51 v8 off retains the existing Browser screen and v7 dock', async ({page}) => {
  await page.goto(address('/review', ',-v8Look'));
  await mainNavigation(page).getByRole('link', {name: 'Browser', exact: true}).click();
  await expect(page).toHaveURL(/#\/life\/browser$/);
  await expect(page.getByRole('heading', {name: 'Recent AI activity', exact: true})).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-v8', '');
  await expect(mainNavigation(page).getByRole('button', {name: /shortcuts$/})).toHaveCount(0);
});

test('OS-L51 rolling back the v7 shell retains saved legacy Browser links', async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('lemma.os-navigation', 'B'));
  await page.goto(address('/life/browser', ',-v7Shell'));
  await expect(page).toHaveURL(/#\/life\/browser$/);
  await expect(page.getByRole('heading', {name: 'Recent AI activity', exact: true})).toBeVisible();
});
