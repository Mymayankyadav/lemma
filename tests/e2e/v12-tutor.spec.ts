import {expect, test, type Locator, type Page} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';

// V12 (spec section 6; frames tutor-checkpoint and tutor-reading at phone, tablet and desktop): the tutor's focus bar
// spans the screen, and its Close and actions stay in reach while the learner writes, when the tutor's page scrolls
// itself, and in a pop-out window. Beta testing turns v8Look and v12Look on.
const tutor = '/lemma/?demo=1&flags=v7Shell,v6Shell,popOut,-tutorScratch#/p/real-analysis/cp/CP4/tutor';
const sizes = [{width: 390, height: 844}, {width: 1180, height: 820}, {width: 1280, height: 800}];

test.use({serviceWorkers: 'block'});
test.beforeEach(async ({page}) => {
  await setBetaTesting(page);
  // Exercise a real browser popup irrespective of the Chromium build's picture-in-picture support (as popout.spec.ts).
  await page.addInitScript(() => {
    Object.defineProperty(window, 'documentPictureInPicture', {value: undefined, configurable: true});
    Object.defineProperty(window, 'getScreenDetails', {value: undefined, configurable: true});
  });
});

async function writeAQuestion(page: Page) {
  await page.goto(tutor);
  await expect(page.locator('html')).toHaveAttribute('data-v12', '');
  await page.getByRole('button', {name: 'Write a question', exact: true}).click();
  await expect(page.getByRole('textbox', {name: 'Your answer', exact: true})).toBeVisible();
}

/** The bar spans the window's width and each named control is on screen and receives a click at its centre. */
async function expectBarInReach(page: Page, names: Array<string | RegExp>) {
  const bar = page.locator('header.v12-appbar[data-tier="focus"]');
  await expect(bar).toHaveCount(1);
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  const box = (await bar.boundingBox())!;
  expect(Math.round(box.x)).toBe(0);
  expect(Math.round(box.width)).toBe(width);
  for (const name of names) {
    const control: Locator = bar.getByRole('button', {name, exact: typeof name === 'string'});
    await expect(control).toBeInViewport({ratio: 1});
    // A trial click runs every actionability check, including that the control itself receives the pointer.
    await control.click({trial: true, timeout: 5_000});
  }
  return bar;
}

for (const viewport of sizes) {
  test(`the tutor's focus bar keeps Close and its actions in reach while writing at ${viewport.width} px`, async ({page}) => {
    await page.setViewportSize(viewport);
    await writeAQuestion(page);
    const bar = await expectBarInReach(page, ['Close', 'Pop out Tutor', /^Study session/]);
    // The tutor's page scrolls itself while the learner writes; the bar never makes it scroll sideways.
    const main = page.locator('main.lemma-tutor');
    expect(await main.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
    // The timer chip is the frames' 32 px pill, not a 48 px disc, and its ::before gives it a hit area of at least
    // 44 by 44 (spec section 12), measured as the v12 audit measures it.
    const chip = bar.getByRole('button', {name: /^Study session/});
    const size = await chip.evaluate(element => {
      const box = element.getBoundingClientRect(), hit = getComputedStyle(element, '::before');
      return {height: box.height, hitWidth: Math.max(box.width, parseFloat(hit.width) || 0), hitHeight: Math.max(box.height, parseFloat(hit.height) || 0)};
    });
    expect(Math.round(size.height)).toBe(32);
    expect(size.hitWidth).toBeGreaterThanOrEqual(43.5);
    expect(size.hitHeight).toBeGreaterThanOrEqual(43.5);
    // The pop-out control draws its icon at the bar's icon size (spec section 4: 22 px).
    const popOutIcon = (await bar.getByRole('button', {name: 'Pop out Tutor', exact: true}).locator('svg').boundingBox())!;
    expect(Math.round(popOutIcon.width)).toBe(22);
    await chip.click();
    await expect(page.locator('dialog[open] .v12-sheet-head')).toContainText('Study session');
  });
}

test(`the tutor's focus bar fits a pop-out window`, async ({page}) => {
  await page.setViewportSize({width: 1180, height: 820});
  await writeAQuestion(page);
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('button', {name: 'Pop out Tutor', exact: true}).click(),
  ]);
  await expect(popup.getByRole('button', {name: 'Pop in', exact: true})).toBeFocused();
  await expectBarInReach(popup, ['Close', /^Study session/]);
});
