import {expect, test, type Locator, type Page} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';

// V12 (spec section 6; frames tutor-checkpoint and tutor-reading at phone, tablet and desktop): the tutor's focus bar
// spans the screen, and its Close and actions stay in reach while the learner writes, when the tutor's page scrolls
// itself, and in a pop-out window. Beta testing turns v8Look and v12Look on. The bar has one action; Pop out Tutor is
// an item in the session sheet that the action opens (Owner, 12 Dec 2026).
const tutor = '/lemma/?demo=1&flags=v7Shell,v6Shell,popOut,-tutorScratch#/p/real-analysis/cp/CP4/tutor';
// The demo exam sitting's tutor (as tests/e2e/helpers/exam.ts opens it): its one action is More.
const examTutor = '/lemma/?demo=1&flags=v7Shell,v6Shell,popOut,examMode,-tutorScratch#/p/linear-algebra/tutor?exam=demo-exam-project-linear';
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
    const bar = await expectBarInReach(page, ['Close', /^Study session/]);
    // The bar has one action (Owner, 12 Dec 2026: "Move Pop out into the session sheet").
    await expect(bar.getByRole('button', {name: 'Pop out Tutor'})).toHaveCount(0);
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
    await chip.click();
    await expect(page.locator('dialog[open] .v12-sheet-head')).toContainText('Study session');
    // Pop out Tutor is an item in the study session sheet and, like its other items, shows its text at every width.
    const popOutItem = page.locator('dialog[open]').getByRole('button', {name: 'Pop out Tutor', exact: true});
    await expect(popOutItem).toBeVisible();
    await expect(popOutItem.getByText('Pop out', {exact: true})).toBeVisible();
  });
}

test(`the tutor's focus bar fits a pop-out window`, async ({page}) => {
  await page.setViewportSize({width: 1180, height: 820});
  await writeAQuestion(page);
  // Pop out Tutor is in the study session sheet that the timer chip opens.
  const bar = page.locator('header.v12-appbar[data-tier="focus"]');
  await bar.getByRole('button', {name: /^Study session/}).click();
  const sheet = page.getByRole('dialog', {name: 'Study session'});
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    sheet.getByRole('button', {name: 'Pop out Tutor', exact: true}).click(),
  ]);
  await expect(popup.getByRole('button', {name: 'Pop in', exact: true})).toBeFocused();
  // Choosing it closed the sheet before the view moved to the window.
  await expect(popup.getByRole('dialog', {name: 'Study session'})).toHaveCount(0);
  await expectBarInReach(popup, ['Close', /^Study session/]);
  // Pop in returns focus to the chip that opened the sheet; the sheet stays closed and the bar still has no Pop out.
  await popup.getByRole('button', {name: 'Pop in', exact: true}).click();
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expect(bar.getByRole('button', {name: /^Study session/})).toBeFocused();
  await expect(bar.getByRole('button', {name: 'Pop out Tutor'})).toHaveCount(0);
  await expect(sheet).toHaveCount(0);
});

test(`an exam tutor pops out from the sheet that More opens`, async ({page}) => {
  await page.setViewportSize({width: 1180, height: 820});
  await page.goto(examTutor);
  await expect(page.locator('html')).toHaveAttribute('data-v12', '');
  await expect(page.getByRole('main', {name: 'Exam tutor'})).toBeVisible();
  const bar = page.locator('header.v12-appbar[data-tier="focus"]');
  await expect(bar).toHaveCount(1);
  await expect(bar.getByRole('button', {name: 'Pop out Tutor'})).toHaveCount(0);
  const more = bar.getByRole('button', {name: 'Session actions', exact: true});
  await more.click();
  const sheet = page.getByRole('dialog', {name: 'Exam session'});
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    sheet.getByRole('button', {name: 'Pop out Tutor', exact: true}).click(),
  ]);
  await expect(popup.getByRole('button', {name: 'Pop in', exact: true})).toBeFocused();
  await expect(popup.getByRole('dialog', {name: 'Exam session'})).toHaveCount(0);
  // Pop in returns focus to More; the sheet stays closed and the bar still has no Pop out.
  await popup.getByRole('button', {name: 'Pop in', exact: true}).click();
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expect(more).toBeFocused();
  await expect(bar.getByRole('button', {name: 'Pop out Tutor'})).toHaveCount(0);
  await expect(sheet).toHaveCount(0);
});
