import {mkdirSync} from 'node:fs';
import {expect, test, type Page} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';
import {V12_FLAGS} from './helpers/v12-audit';

// Owner approval candidates only, named after the v12 reference frame each matches
// (lemma-control assets-v12, v12/png/<day|night>/<name>-phone.png). The approved docs/v7/golden directory is never written.
const output = 'docs/v7/golden-candidates/v12';
// Every tier has candidates (V11-03): hub, detail, focus (tutor-checkpoint) and a sheet head over its screen (capture-task).
// OS-F10 Parts G and E (R1, R4, R14): Paths, Review and Cards are Study's sections and Tasks is Calendar's, so they are
// detail screens, as in v12-audit.spec.ts.
const screens: Array<{name: string; route: string; tier: 'hub' | 'detail' | 'focus'; sheet?: (page: Page) => Promise<void>}> = [
  {name: 'today-after', route: '/', tier: 'hub'},
  {name: 'capture-task', route: '/', tier: 'hub', sheet: async page => {
    await page.getByRole('button', {name: /^Capture/}).first().click();
    await page.getByRole('menuitem', {name: 'Task', exact: true}).click();
  }},
  {name: 'tutor-checkpoint', route: '/p/real-analysis/cp/CP4/tutor', tier: 'focus'},
  {name: 'paths', route: '/projects', tier: 'detail'},
  {name: 'path', route: '/p/real-analysis', tier: 'detail'},
  {name: 'review', route: '/review', tier: 'detail'},
  {name: 'cards', route: '/cards', tier: 'detail'},
  {name: 'atlas', route: '/atlas', tier: 'detail'},
  {name: 'cal10-01-day-plan-a', route: '/calendar', tier: 'hub'},
  {name: 'tasks', route: '/tasks', tier: 'detail'},
  {name: 'life', route: '/life', tier: 'hub'},
  {name: 'money-overview', route: '/money', tier: 'detail'},
  {name: 'money-spend', route: '/money/spend', tier: 'detail'},
  {name: 'money-invest', route: '/money/invest', tier: 'detail'},
  {name: 'money-supplies', route: '/money/supplies', tier: 'detail'},
  {name: 'progress', route: '/insights', tier: 'hub'},
  {name: 'inbox', route: '/proposals', tier: 'detail'},
  {name: 'settings', route: '/settings', tier: 'detail'},
  {name: 'settings-appearance', route: '/settings?section=appearance', tier: 'detail'},
  {name: 'not-found', route: '/nowhere', tier: 'detail'},
];
test.use({deviceScaleFactor: 2, locale: 'en-IN', timezoneId: 'Asia/Kolkata', viewport: {width: 390, height: 844}});

for (const screen of screens) for (const scheme of ['light', 'dark'] as const) {
  const mode = scheme === 'light' ? 'day' : 'night';
  test(`V12 golden candidate ${screen.name} ${mode}`, async ({page}, testInfo) => {
    await setBetaTesting(page);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({body: ''}));
    await page.route('https://fonts.gstatic.com/**', route => route.fulfill({body: ''}));
    await page.emulateMedia({colorScheme: scheme, reducedMotion: 'reduce'});
    await page.goto(`./?demo=1&flags=${V12_FLAGS}#${screen.route}`);
    await expect(page.locator('html')).toHaveAttribute('data-v12', '');
    const bar = page.locator('header.v12-appbar');
    await expect(bar).toHaveCount(1);
    await expect(bar).toHaveAttribute('data-tier', screen.tier);
    // Today draws its cards once its day has loaded (about 1.4 s in the demo); capture those, not the loading card.
    if (screen.route === '/') {
      await expect(page.locator('main[data-today-status]')).toHaveAttribute('data-today-status', 'ready', {timeout: 15_000});
    }
    if (screen.sheet) {
      await screen.sheet(page);
      await expect(page.locator('dialog[open] .v12-sheet-head')).toBeVisible();
    }
    // The Atlas draws its map after "Arranging the sky…"; capture the map, not the loading line.
    await expect(page.getByText(/Arranging the sky/)).toHaveCount(0, {timeout: 15_000});
    await page.waitForTimeout(400);
    mkdirSync(output, {recursive: true});
    const path = `${output}/${screen.name}-phone-${mode}.png`;
    await page.screenshot({path, animations: 'disabled'});
    await testInfo.attach(`${screen.name}-${mode}`, {path, contentType: 'image/png'});
  });
}
