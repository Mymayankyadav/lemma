import {expect, test, type Page} from '@playwright/test';
import {expectDockClearance, expectNoPaperGrid} from './helpers/v8-foundation';
import {LIFE_NOW, lifeRoute, lifeRow, mockLostLifeResponse, openLifeMenu, openLifeV8, seedLifeCollection, seedLifeGoal} from './helpers/life-v8';

type Scene = {family: string; route: string; collection?: boolean; navigation?: 'A' | 'B'; flags?: string; goal?: boolean; prepare?: (page: Page) => Promise<void>; reference?: string};
const scenes: Scene[] = [
  {family: 'life', route: '/life'},
  {family: 'life-activity', route: '/life/activity'},
  {family: 'life-activity-item', route: '/life', reference: 'life-activity', prepare: async page => {
    await lifeRow(page, 'Notebook delivery').locator('.v8-list-main').click();
    await expect(page.getByRole('dialog', {name: 'Notebook delivery', exact: true})).toBeVisible();
  }},
  {family: 'life-mail', route: '/life/mail'},
  {family: 'life-mail-deadline', route: '/life/mail?message=deadline'},
  {family: 'life-mail-delivery', route: '/life/mail?message=delivery'},
  {family: 'life-today-followed-delivery', route: '/life/mail?message=delivery', reference: 'today-after', prepare: async page => {
    const follow = page.getByRole('switch', {name: 'Add to Today until delivered', exact: true});
    await follow.click();
    await expect(follow).toBeChecked();
    await page.goto(lifeRoute('/', false, '-money'));
    await expect(page.getByRole('list', {name: 'Life highlights'})).toContainText('Following delivery');
  }},
  {family: 'life-mail-seminar', route: '/life/mail?message=seminar'},
  {family: 'life-memory', route: '/life/memory'},
  {family: 'life-memory-dismissed', route: '/life/memory', prepare: async page => {
    await page.getByRole('button', {name: 'Dismiss', exact: true}).first().click();
    await expect(page.locator('.v8-snackbar')).toContainText(/dismissed/i);
    await expect(page.getByText('No suggestions waiting', {exact: true})).toBeVisible();
  }},
  {family: 'life-memory-edit', route: '/life/memory', prepare: async page => {
    const menu = await openLifeMenu(page, 'Prefers lecture series');
    await menu.getByRole('menuitem', {name: 'Edit', exact: true}).click();
    const editor = page.getByRole('dialog', {name: 'Edit memory suggestion', exact: true});
    await expect(editor.getByRole('textbox', {name: 'Title', exact: true})).toHaveValue('Prefers lecture series');
  }},
  {family: 'life-memory-saved', route: '/life/memory', prepare: async page => {
    await page.getByRole('button', {name: 'Keep memory', exact: true}).click();
    await expect(page.locator('.v8-snackbar')).toContainText(/kept|saved/i);
    await expect(page.getByRole('region', {name: 'Saved memories', exact: true})).toContainText('Prefers lecture series');
  }},
  {family: 'life-memory-category-sheet', route: '/life/memory', reference: 'life-memory-edit', prepare: async page => {
    await page.getByRole('button', {name: 'New category', exact: true}).click();
    await expect(page.getByRole('dialog', {name: 'New category', exact: true})).toBeVisible();
  }},
  {family: 'life-memory-create-sheet', route: '/life/memory', reference: 'life-memory-edit', prepare: async page => {
    await page.getByRole('button', {name: 'Add memory', exact: true}).click();
    await expect(page.getByRole('dialog', {name: 'Add memory', exact: true})).toBeVisible();
  }},
  {family: 'life-memory-saved-edit', route: '/life/memory', reference: 'life-memory-edit', prepare: async page => {
    await page.getByRole('region', {name: 'Saved memories', exact: true}).getByRole('button', {name: /^A note on limits/}).click();
    await expect(page.getByRole('dialog', {name: 'Edit memory', exact: true})).toBeVisible();
  }},
  {family: 'life-money', route: '/life/money', flags: 'money'},
  {family: 'life-money-revealed', route: '/life/money', flags: 'money', reference: 'life-money', prepare: async page => {
    await page.getByRole('button', {name: 'Show amounts for 10 seconds', exact: true}).click();
    await expect(page.getByRole('button', {name: 'Hide amounts', exact: true})).toBeVisible();
  }},
  {family: 'life-money-disabled', route: '/life/money', flags: '-money', reference: 'life-money'},
  {family: 'life-progress', route: '/insights/life', goal: true},
  {family: 'life-web', route: '/life/web', collection: true},
  {family: 'life-web-empty', route: '/life/web', reference: 'life-web'},
  {family: 'life-web-collection', route: '/life/web', collection: true, prepare: async page => {
    await page.getByRole('button', {name: /^Analysis reading list/}).click();
    await expect(page.getByRole('heading', {name: 'Analysis reading list', exact: true})).toBeVisible();
  }},
  {family: 'life-browser-collection-links', route: '/life/browser', collection: true, navigation: 'B', reference: 'life-web-collection'},
  {family: 'life-web-link-check', route: '/life/web', collection: true, reference: 'life-web-collection', prepare: async page => {
    await page.getByRole('button', {name: /^Analysis reading list/}).click();
    await page.getByRole('button', {name: /Sequences and limits.*arxiv\.org/}).click();
    await expect(page.getByRole('dialog', {name: 'Open external link', exact: true})).toBeVisible();
  }},
  {family: 'life-weekly', route: '/life/weekly', goal: true},
  {family: 'life-mail-search', route: '/life/mail', reference: 'life-mail', prepare: async page => {
    await page.getByLabel('Search mail', {exact: true}).fill('topology');
    await expect(lifeRow(page, 'Problem set 6')).toHaveCount(0);
  }},
  {family: 'life-web-result-menu', route: '/life/web', reference: 'life-web', collection: true, prepare: async page => {
    await openLifeMenu(page, 'Notes on compact spaces');
    await expect(page.getByRole('menuitem', {name: 'Add to collection', exact: true})).toBeVisible();
  }},
  {family: 'life-web-add-collection', route: '/life/web', reference: 'life-web-collection', collection: true, prepare: async page => {
    await (await openLifeMenu(page, 'Notes on compact spaces')).getByRole('menuitem', {name: 'Add to collection', exact: true}).click();
    await expect(page.getByRole('dialog', {name: 'Add to collection', exact: true})).toBeVisible();
  }},
  {family: 'life-calendar-saved-details', route: '/life/mail', reference: 'life-mail-seminar', prepare: async page => {
    await (await openLifeMenu(page, 'Algebraic topology seminar')).getByRole('menuitem', {name: 'Add to calendar', exact: true}).click();
    const sheet = page.getByRole('dialog', {name: 'Add to calendar', exact: true});
    await sheet.getByLabel('Place', {exact: true}).fill('Room 412');
    await sheet.getByRole('button', {name: 'Add to calendar', exact: true}).click();
    await page.getByRole('link', {name: 'View saved calendar details', exact: true}).click();
    await expect(page.getByRole('heading', {name: 'Algebraic topology seminar', exact: true})).toBeVisible();
    await expect(page.getByText('Room 412', {exact: true})).toBeVisible();
  }},
  ...[false, true].map(confirmed => ({family: confirmed ? 'life-write-recovered' : 'life-write-unconfirmed', route: '/life/mail', reference: 'life-mail',
    prepare: async (page: Page) => {
      await mockLostLifeResponse(page);
      await page.goto(lifeRoute('/life/mail', true));
      await (await openLifeMenu(page, 'Topology seminar')).getByRole('menuitem', {name: 'Done', exact: true}).click();
      await expect(page.getByRole('button', {name: 'Retry confirmation', exact: true})).toBeVisible();
      if (confirmed) {
        await page.getByRole('button', {name: 'Retry confirmation', exact: true}).click();
        await expect(page.getByRole('button', {name: 'Undo confirmed change', exact: true})).toBeVisible();
      }
    },
  })),
  {family: 'life-mail-task-sheet', route: '/life/mail', reference: 'life-mail-deadline', prepare: async page => {
    await (await openLifeMenu(page, 'Problem set 6')).getByRole('menuitem', {name: 'Add as task', exact: true}).click();
    await expect(page.getByRole('dialog', {name: 'Add as task', exact: true})).toBeVisible();
  }},
  {family: 'life-mail-calendar-sheet', route: '/life/mail', reference: 'life-mail-seminar', prepare: async page => {
    await (await openLifeMenu(page, 'Algebraic topology seminar')).getByRole('menuitem', {name: 'Add to calendar', exact: true}).click();
    await expect(page.getByRole('dialog', {name: 'Add to calendar', exact: true})).toBeVisible();
  }},
  {family: 'life-mail-snooze-sheet', route: '/life/mail', reference: 'life-mail', prepare: async page => {
    await (await openLifeMenu(page, 'Notebook delivery')).getByRole('menuitem', {name: 'Snooze', exact: true}).click();
    await expect(page.getByRole('dialog', {name: /Snooze/})).toBeVisible();
  }},
];

for (const viewport of [{width: 390, height: 844}, {width: 1180, height: 820}]) {
  for (const mode of ['day', 'night'] as const) {
    test.describe(`OS-L57 captures ${viewport.width}x${viewport.height} ${mode}`, () => {
      test.use({viewport, timezoneId: 'UTC', colorScheme: mode === 'day' ? 'light' : 'dark', reducedMotion: 'reduce'});
      for (const scene of scenes) {
        test(scene.family, async ({page}, testInfo) => {
          const errors: string[] = [];
          page.on('pageerror', error => errors.push(error.message));
          await page.clock.setFixedTime(LIFE_NOW);
          if (scene.collection) await seedLifeCollection(page);
          if (scene.goal) await seedLifeGoal(page);
          await openLifeV8(page, scene.route, mode, scene.navigation, scene.flags);
          if (scene.prepare) await scene.prepare(page);
          await expectNoPaperGrid(page);
          await expect(page.locator('#main-content')).not.toContainText(/\b(example|preview|sample)\b|in review/i);
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
          if (await page.getByRole('dialog').count() === 0) await expectDockClearance(page);
          await page.evaluate(() => window.scrollTo(0, 0));
          const file = `${scene.family}-${viewport.width}x${viewport.height}-${mode}.png`;
          await page.screenshot({path: testInfo.outputPath(file), fullPage: true, animations: 'disabled'});
          await testInfo.attach(file, {path: testInfo.outputPath(file), contentType: 'image/png'});
          testInfo.annotations.push({type: 'v8-reference', description:
            `https://github.com/Mymayankyadav/lemma-control/blob/assets-v9/plan/v9/v8-reference/screens/${scene.reference ?? scene.family}-phone-${mode}.png`});
          expect(errors).toEqual([]);
        });
      }
    });
  }
}
