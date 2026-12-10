import {expect, test, type Locator} from '@playwright/test';
import {LIFE_NOW, lifeRow, openLifeMenu, openLifeV8, seedLifeCollection} from './helpers/life-v8';

async function expectVisibleField(field: Locator) {
  await expect(field).toBeVisible();
  await field.evaluate(element => (element as HTMLElement).blur());
  const style = await field.evaluate(element => {
    const value = getComputedStyle(element);
    return {border: value.borderTopWidth, borderColor: value.borderTopColor, background: value.backgroundColor};
  });
  expect(parseFloat(style.border)).toBeGreaterThanOrEqual(1);
  expect(style.borderColor).not.toBe('rgba(0, 0, 0, 0)');
  expect(style.background).not.toBe('rgba(0, 0, 0, 0)');
}

for (const mode of ['day', 'night'] as const) {
  test.describe(`BUG2105 Life notes ${mode}`, () => {
    test.use({viewport: {width: 390, height: 844}, timezoneId: 'UTC', colorScheme: mode === 'day' ? 'light' : 'dark'});
    test.beforeEach(async ({page}) => {await page.clock.setFixedTime(LIFE_NOW);});

    test('keeps counted Activity tabs on one row at 390px', async ({page}) => {
      for (const route of ['/life', '/life/activity']) {
        await openLifeV8(page, route, mode);
        const nav = page.getByRole('navigation', {name: 'Life pages', exact: true});
        await expect(nav.locator('.life-v8-count')).toHaveCount(3);
        const bounds = await nav.boundingBox();
        const tabs = await nav.getByRole('link').evaluateAll(elements => elements.map(element => {
          const rect = element.getBoundingClientRect();
          return {top: rect.top, left: rect.left, right: rect.right, height: rect.height};
        }));
        expect(tabs.length).toBeGreaterThanOrEqual(5);
        for (const tab of tabs) {
          expect(Math.abs(tab.top - tabs[0].top)).toBeLessThan(1);
          expect(tab.left).toBeGreaterThanOrEqual(bounds!.x);
          expect(tab.right).toBeLessThanOrEqual(bounds!.x + bounds!.width + 1);
          expect(tab.height).toBeGreaterThanOrEqual(48);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      }
    });

    test('has one Mail search area and still filters indexed subjects', async ({page}) => {
      await openLifeV8(page, '/life/mail', mode);
      const panel = page.getByRole('region', {name: 'Mail index', exact: true});
      await expect(panel.locator('.v8-universal-bar')).toHaveCount(0);
      await expect(panel.getByRole('searchbox')).toHaveCount(1);
      await page.getByLabel('Search mail', {exact: true}).fill('topology');
      await expect(lifeRow(page, 'Algebraic topology seminar')).toBeVisible();
      await expect(lifeRow(page, 'Problem set 6')).toHaveCount(0);
      await expect(page.getByRole('button', {name: 'Search', exact: true})).toBeVisible();
    });

    test('keeps deadline actions in a sticky footer above the phone dock', async ({page}) => {
      await page.setViewportSize({width: 390, height: 560});
      await openLifeV8(page, '/life/mail?message=deadline', mode);
      const done = page.getByRole('button', {name: 'Done', exact: true});
      const footer = done.locator('..');
      await expect(footer).toHaveCSS('position', 'sticky');
      let scrolled = false;
      for (const offset of [0, 48, 96]) {
        await page.evaluate(y => window.scrollTo(0, y), offset);
        scrolled ||= await page.evaluate(() => window.scrollY > 0);
        await expect(done).toBeInViewport();
        await expect(footer.getByRole('button', {name: 'Snooze', exact: true})).toBeInViewport();
        await expect(footer.getByRole('link', {name: 'Ask Claude', exact: true})).toBeInViewport();
        const bottom = (await footer.boundingBox())!;
        const dock = (await page.locator('.v8-shell-dock').boundingBox())!;
        expect(bottom.y + bottom.height).toBeLessThanOrEqual(dock.y + 1);
      }
      expect(scrolled).toBe(true);
      await done.click();
      await expect(page.getByRole('region', {name: 'Mail index', exact: true})).toBeVisible();
      await expect(lifeRow(page, 'Problem set 6')).toHaveCount(0);
      await page.getByRole('button', {name: 'Undo', exact: true}).click();
      await expect(lifeRow(page, 'Problem set 6')).toBeVisible();
    });

    test('shows unfocused Memory editor field boundaries', async ({page}) => {
      await openLifeV8(page, '/life/memory', mode);
      const menu = await openLifeMenu(page, 'Prefers lecture series');
      await menu.getByRole('menuitem', {name: 'Edit', exact: true}).click();
      const editor = page.getByRole('dialog', {name: 'Edit memory suggestion', exact: true});
      await expect(editor).toBeVisible();
      const fields = editor.locator('input,textarea,select');
      await expect(fields).toHaveCount(3);
      for (const field of await fields.all()) await expectVisibleField(field);
    });

    test('shows the unfocused Web search field boundary', async ({page}) => {
      await openLifeV8(page, '/life/web', mode);
      await expectVisibleField(page.getByRole('searchbox', {name: 'Search collections and results', exact: true}));
    });

    test('loads site favicons for the arXiv and YouTube result rows', async ({page}) => {
      await openLifeV8(page, '/life/web', mode);
      for (const title of ['Notes on compact spaces', 'Topology lecture series']) {
        const favicon = lifeRow(page, title).locator('img');
        await expect(favicon).toBeVisible();
        await expect(favicon).toHaveAttribute('alt', '');
        await expect.poll(() => favicon.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
        const src = await favicon.getAttribute('src');
        expect(src).not.toMatch(/^https?:\/\/[^/]*(?:arxiv|youtube)/);
      }
    });

    test('retains the collection index count in Collection details', async ({page}) => {
      await seedLifeCollection(page);
      await openLifeV8(page, '/life/web', mode);
      const collection = page.getByRole('button', {name: /^Analysis reading list/});
      await expect(collection).toContainText('2 references');
      await collection.click();
      const details = page.getByRole('region', {name: 'Collection details', exact: true});
      await expect(details).toBeVisible();
      await expect(details.locator('dl > div').filter({has: page.getByText('References', {exact: true})}).locator('dd')).toHaveText('2');
      await expect(page.getByRole('button', {name: /^Start with 1/})).toBeVisible();
    });
  });
}
