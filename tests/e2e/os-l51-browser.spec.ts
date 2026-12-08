import {expect, test, type Page} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';
import {installOsL51AndroidBrowser, type BrowserCall, type BrowserOutcome} from './helpers/os-l51-android';

const flags = 'v7Shell,v6Shell,osNav,v8Look,life,money,reader,padLocal,browserLinks,-captureMenu';
const address = (path: string, extra = '') => `/lemma/?demo=1&flags=${flags}${extra}#${path}`;
const mainNavigation = (page: Page) => page.getByRole('navigation', {name: 'Main navigation'});
async function androidBrowser(page: Page, result: BrowserOutcome = 'opened') {
  await page.addInitScript(installOsL51AndroidBrowser, result);
}

const browserCalls = (page: Page) => page.evaluate(() =>
  (window as unknown as {osL51BrowserCalls: BrowserCall[]}).osL51BrowserCalls.filter(call => call.method === 'browserOpen'),
);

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

test('OS-L51 native New tab and Last tab use the accessible Browser menu', async ({page}) => {
  await androidBrowser(page);
  await page.goto(address('/review'));
  const menu = mainNavigation(page).getByRole('button', {name: 'Browser shortcuts', exact: true});
  await menu.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', {name: 'Last tab', exact: true}).click();
  await expect.poll(() => browserCalls(page)).toEqual([{method: 'browserOpen', options: {}}]);
  await menu.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', {name: 'Watch Claude', exact: true})).toHaveCount(0);
  await page.getByRole('menuitem', {name: 'New tab', exact: true}).click();
  const sheet = page.getByRole('dialog', {name: 'New tab', exact: true});
  await expect(sheet.getByText('In Lemma Browser, open Tabs and choose New tab.', {exact: true})).toBeVisible();
  await sheet.getByRole('button', {name: 'Open Lemma Browser', exact: true}).click();
  await expect.poll(() => browserCalls(page)).toEqual([
    {method: 'browserOpen', options: {}},
    {method: 'browserOpen', options: {}},
  ]);
  await expect(sheet).toBeHidden();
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

test('OS-L51 the Lemma bar opens web searches in a new tab and workspace results in place', async ({page}) => {
  await page.context().route('https://www.google.com/**', route => route.fulfill({contentType: 'text/html', body: '<title>Web search fixture</title>'}));
  await page.goto(address('/browser'));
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

test('OS-L51 a saved legacy Browser link reaches the v8 destination without sample activity', async ({page}) => {
  await page.goto(address('/life/browser?section=collections'));
  await expect(page).toHaveURL(/#\/browser\?section=collections$/);
  await expect(page.getByRole('heading', {name: 'Collections', exact: true})).toBeVisible();
  await expect(page.getByText('No saved collections.', {exact: true})).toBeVisible();
  await expect(page.getByRole('heading', {name: 'Recent AI activity', exact: true})).toHaveCount(0);
});

test('OS-L51 a trailing-slash Browser URL keeps web search and the active dock destination', async ({page}) => {
  await page.goto(address('/browser/'));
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
