import {expect, test, type Locator, type Page} from '@playwright/test';
import {fakeReaderConnector} from './reader/ask-connector';
import {readerFixture, readerUrl} from './reader/fixture';
import {at} from './v7-scenes';

test.use({viewport: {width: 1180, height: 820}, deviceScaleFactor: 1, serviceWorkers: 'block'});

test.beforeEach(async ({page}) => {
  // Exercise real browser popups irrespective of the Chromium build's PiP support.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'documentPictureInPicture', {value: undefined, configurable: true});
    Object.defineProperty(window, 'getScreenDetails', {value: undefined, configurable: true});
  });
});

async function popOut(page: Page, name: string) {
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('button', {name: 'Pop out ' + name, exact: true}).click(),
  ]);
  await expect(popup.getByRole('button', {name: 'Pop in', exact: true})).toBeFocused();
  return popup;
}

test('Tutor moves the active editor into a popup and returns the same draft', async ({page}) => {
  await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,popOut,-tutorScratch#/p/real-analysis/cp/CP4/tutor');
  await page.getByRole('button', {name: 'Write a question', exact: true}).click();
  const answer = (page: Page) => page.getByRole('textbox', {name: 'Your answer', exact: true});
  await answer(page).fill('An open cover of the interval');
  const popup = await popOut(page, 'Tutor');
  await expect(answer(page)).toHaveCount(0);
  await expect(answer(popup)).toHaveValue('An open cover of the interval');
  await expect(popup.locator('html')).toHaveAttribute('data-motion', 'reduced');
  const theme = await page.locator('html').getAttribute('data-colour-theme');
  expect(theme).toBeTruthy();
  await expect(popup.locator('html')).toHaveAttribute('data-colour-theme', theme!);
  expect(await popup.evaluate(() => window.opener)).toBeNull();
  await expect(popup.getByRole('navigation', {name: 'Main navigation'})).toHaveCount(0);
  await answer(popup).fill('Every open cover has a finite subcover.');
  await popup.getByRole('button', {name: 'Pop in', exact: true}).click();
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expect(answer(page)).toHaveValue('Every open cover has a finite subcover.');
  await expect(page.getByRole('button', {name: 'Pop out Tutor'})).toBeFocused();
});

test('Timer pause follows the running session back after a native window close', async ({page}) => {
  await page.goto(at('/').replace('-v8Look', '-v8Look,popOut'));
  await page.getByRole('button', {name: /^(Start now|Start focus)$/}).first().click();
  const popup = await popOut(page, 'Timer');
  await expect(popup.getByTestId('focus-clock')).toBeVisible();
  await expect(page.getByTestId('focus-clock')).toHaveCount(0);
  await popup.getByRole('button', {name: 'Pause', exact: true}).click();
  await expect(popup.getByRole('button', {name: 'Resume', exact: true})).toBeVisible();
  await popup.evaluate(() => window.close());
  await expect(page.getByRole('button', {name: 'Resume', exact: true})).toBeVisible();
  await expect(page.getByTestId('focus-clock')).toBeVisible();
});

const phrase = 'The total number of turns is the winding number.';
async function selectPassage(passage: Locator) {
  await passage.evaluate((element, quote) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const offset = node.textContent?.indexOf(quote) ?? -1;
      if (offset < 0) continue;
      const range = document.createRange();
      range.setStart(node, offset);
      range.setEnd(node, offset + quote.length);
      const selection = document.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
      return;
    }
    throw new Error('Missing Reader passage');
  }, phrase);
}

test('Reader Ask keeps its draft in the popup and opens an external link in a separate window', async ({page, context}) => {
  const fixture = await readerFixture({storedText: true});
  await fixture.install(page);
  await context.route('https://en.wikipedia.org/**', route => route.fulfill({contentType: 'text/html', body: '<h1>Reference fixture</h1>'}));
  await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id).replace('flags=reader,', 'flags=reader,v8Look,popOut,'));
  const passage = page.getByText(phrase, {exact: false}).first();
  const selected = page.getByRole('group', {name: 'Selected passage actions'});
  await selectPassage(passage);
  const beside = context.waitForEvent('page');
  await selected.getByRole('link', {name: 'Look up'}).click();
  const external = await beside;
  await expect(external.getByRole('heading', {name: 'Reference fixture'})).toBeVisible();
  expect(await external.evaluate(() => window.opener)).toBeNull();
  await external.close();
  await expect(page.getByRole('heading', {name: 'The winding number', exact: true})).toBeVisible();

  await selectPassage(passage);
  await selected.getByRole('button', {name: 'Ask', exact: true}).click();
  const question = (page: Page) => page.getByRole('textbox', {name: 'Ask about this passage'});
  await question(page).fill('Why is this invariant?');
  const popup = await popOut(page, 'Reader Ask');
  await expect(question(popup)).toHaveValue('Why is this invariant?');
  await question(popup).fill('When does the winding number change?');
  await popup.getByRole('button', {name: 'Pop in', exact: true}).click();
  await expect(question(page)).toHaveValue('When does the winding number change?');
});

test('saves the current Reader note from the popup with the existing account and operation', async ({page}) => {
  const fixture = await readerFixture({storedText: true});
  const connector = fakeReaderConnector(fixture.ids.latex, fixture.winding.id, fixture.cauchy.id);
  await fixture.install(page);
  await connector.install(page);
  await page.goto(readerUrl(fixture.ids.latex, fixture.winding.id).replace('flags=reader,', 'flags=reader,popOut,'));
  await selectPassage(page.getByText(phrase, {exact: false}).first());
  await page.getByRole('group', {name: 'Selected passage actions'}).getByRole('button', {name: 'Note', exact: true}).click();
  const note = (page: Page) => page.getByRole('textbox', {name: 'Note', exact: true});
  await note(page).fill('The argument starts with the total turn.');
  const popup = await popOut(page, 'Note');
  await expect(note(popup)).toHaveValue('The argument starts with the total turn.');
  await note(popup).fill('The turn count is independent of the starting point.');
  await popup.getByRole('button', {name: 'Save note', exact: true}).click();
  await expect(page.getByText('Note saved to this passage.')).toBeVisible();
  await expect.poll(() => popup.isClosed()).toBe(true);
  expect(connector.marks).toHaveLength(1);
  expect(JSON.stringify(connector.marks[0])).toContain('The turn count is independent of the starting point.');
});
