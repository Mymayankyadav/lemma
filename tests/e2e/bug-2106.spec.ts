import {expect, test, type Page} from '@playwright/test';
import {bookTitle, preparePathSources, sourcePath} from './helpers/os-l58-sources';
import {measureScreen} from './helpers/v8-screen-audit';
import {shots} from './v7-scenes';

const route = (path: string, demo = '1') => `/lemma/?demo=${demo}&flags=v6Shell,v7Shell,v8Look,osNav#${path}`;
test.use({viewport: {width: 390, height: 844}, reducedMotion: 'reduce', serviceWorkers: 'block'});

async function openSource(page: Page) {
  await page.goto(route(sourcePath, '0'));
  await page.getByRole('button', {name: 'Manage sources', exact: true}).click();
  await page.getByRole('dialog', {name: 'Manage sources', exact: true})
    .getByRole('button', {name: new RegExp(`^${bookTitle}`)}).click();
  const reader = page.getByRole('dialog', {name: 'Source reader', exact: true});
  await expect(reader.getByRole('button', {name: 'Mark checked', exact: true})).toBeVisible();
  return reader;
}

test('BUG2106 desktop task search reports one empty result and none beside matches', async ({page}) => {
  await page.setViewportSize({width: 1180, height: 820});
  await page.addInitScript(() => sessionStorage.setItem('lemma.v6.demo.tasks.v1', JSON.stringify({schema: 1, tasks: []})));
  await page.goto(route('/tasks', 'first-use'));
  await page.getByRole('link', {name: 'Add a task', exact: true}).click();
  const editor = page.getByRole('dialog', {name: 'New task', exact: true});
  await editor.getByRole('textbox', {name: 'Title', exact: true}).fill('Read about uniform convergence');
  await editor.getByRole('button', {name: /^(Add|Save) task$/}).click();
  const search = page.getByRole('searchbox', {name: 'Search tasks', exact: true});
  await search.fill('topology');
  await expect(page.getByText('No matching tasks', {exact: true})).toHaveCount(1);
  await expect(page.getByRole('button', {name: 'Clear search', exact: true})).toHaveCount(1);
  await search.fill('uniform convergence');
  await expect(page.getByText('Read about uniform convergence', {exact: true})).toBeVisible();
  await expect(page.getByText('No matching tasks', {exact: true})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Clear search', exact: true})).toHaveCount(0);
  await search.fill('topology');
  await page.getByRole('button', {name: 'Clear search', exact: true}).click();
  await expect(search).toHaveValue('');
  await expect(page.getByText('Nothing in progress', {exact: true})).toBeVisible();
  await expect(page.getByText('Nothing completed yet', {exact: true})).toBeVisible();
});

test('BUG2106 a checked source page offers immediate Undo and Open in Study', async ({page}) => {
  const fixture = await preparePathSources(page);
  const reader = await openSource(page);
  await reader.getByRole('button', {name: 'Mark checked', exact: true}).click();
  await expect(reader.getByText('Page 1 of 342 · Checked', {exact: true})).toBeVisible();
  const notice = reader.locator('.v8-snackbar');
  await expect(notice.getByRole('button', {name: 'Open in Study', exact: true})).toBeVisible();
  await notice.getByRole('button', {name: 'Undo', exact: true}).click();
  await expect(reader.getByText('Page 1 of 342 · Needs checking', {exact: true})).toBeVisible();
  expect(fixture.writes).toEqual([{confidence: 'high'}, {confidence: 'check'}]);
  await reader.getByRole('button', {name: 'Mark checked', exact: true}).click();
  await notice.getByRole('button', {name: 'Open in Study', exact: true}).click();
  await expect(page).toHaveURL(/#\/review$/);
});

for (const width of [390, 1180]) {
  test(`BUG2106 source editing at ${width}px shows the scan and requires a fresh acknowledgement`, async ({page}) => {
    await page.setViewportSize({width, height: 844});
    const fixture = await preparePathSources(page);
    const reader = await openSource(page);
    await reader.getByRole('button', {name: 'Edit page', exact: true}).click();
    await expect(reader.getByRole('img', {name: 'Original scan, page 1'})).toBeVisible();
    const text = reader.getByRole('textbox', {name: 'Edit page transcription'});
    const save = reader.getByRole('button', {name: 'Save page', exact: true});
    const acknowledged = reader.getByRole('checkbox', {name: 'I checked this text against the source.'});
    await expect(save).toBeDisabled();
    await expect(reader.getByText('Tick the box to save.', {exact: true})).toBeVisible();
    await text.fill('A compact subset admits a finite subcover.');
    await acknowledged.check();
    await expect(save).toBeEnabled();
    await text.fill('A compact set admits a finite subcover.');
    await expect(acknowledged).not.toBeChecked();
    await expect(save).toBeDisabled();
    expect(fixture.writes).toEqual([]);
    await acknowledged.check();
    await save.click();
    await expect(reader.getByText('Page 1 of 342 · Checked', {exact: true})).toBeVisible();
    expect(fixture.writes).toEqual([{body: 'A compact set admits a finite subcover.', confidence: 'high'}]);
    await reader.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
    await expect(reader.getByText('Page 1 of 342 · Needs checking', {exact: true})).toBeVisible();
    await expect(reader.getByRole('heading', {name: 'Compactness and separation'})).toBeVisible();
    expect(fixture.writes[1]).toEqual({body: fixture.body, confidence: 'check'});
  });
}

test('BUG2106 source Undo cannot overwrite a later transcription', async ({page}) => {
  const fixture = await preparePathSources(page);
  const reader = await openSource(page);
  await reader.getByRole('button', {name: 'Mark checked', exact: true}).click();
  await expect(reader.getByText('Page 1 of 342 · Checked', {exact: true})).toBeVisible();
  fixture.replacePage('A later correction from another device.');
  const response = page.waitForResponse(response => response.request().method() === 'PATCH' && response.url().includes('/source_pages'));
  await reader.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
  await response;
  expect(fixture.writes).toEqual([{confidence: 'high'}]);
  await page.reload();
  await page.getByRole('button', {name: 'Manage sources', exact: true}).click();
  await page.getByRole('dialog', {name: 'Manage sources', exact: true})
    .getByRole('button', {name: new RegExp(`^${bookTitle}`)}).click();
  await expect(reader.getByText('A later correction from another device.', {exact: true})).toBeVisible();
  await expect(reader.getByText('Page 1 of 342 · Checked', {exact: true})).toBeVisible();
});

test('BUG2106 beginning another source edit dismisses the old receipt and protects the new draft', async ({page}) => {
  const fixture = await preparePathSources(page);
  const reader = await openSource(page);
  await reader.getByRole('button', {name: 'Edit page', exact: true}).click();
  const text = reader.getByRole('textbox', {name: 'Edit page transcription'});
  await text.fill('First saved correction.');
  await reader.getByRole('checkbox', {name: 'I checked this text against the source.'}).check();
  await reader.getByRole('button', {name: 'Save page', exact: true}).click();
  await expect(reader.getByText('First saved correction.', {exact: true})).toBeVisible();
  const notice = reader.locator('.v8-snackbar');
  await expect(notice.getByRole('button', {name: 'Undo', exact: true})).toBeVisible();
  await expect(notice.getByRole('button', {name: 'Open in Study', exact: true})).toBeVisible();
  await reader.getByRole('button', {name: 'Edit page', exact: true}).click();
  await text.fill('Second unsaved correction.');
  await expect(notice.getByRole('button', {name: 'Undo', exact: true})).toHaveCount(0);
  await expect(notice.getByRole('button', {name: 'Open in Study', exact: true})).toHaveCount(0);
  await page.keyboard.press('Escape');
  const guard = page.getByRole('dialog', {name: 'Discard changes?', exact: true});
  await expect(guard).toBeVisible();
  await guard.getByRole('button', {name: 'Keep editing', exact: true}).click();
  await expect(text).toHaveValue('Second unsaved correction.');
  expect(fixture.writes).toEqual([{body: 'First saved correction.', confidence: 'high'}]);
});

for (const path of ['/sign-in', '/insights', '/settings']) {
  test(`BUG2106 v6 ${path} has no scaffolding copy or undersized reported controls`, async ({page}) => {
    await page.goto(`/lemma/?demo=1&flags=v8Look,v6Shell,-v7Shell#${path}`);
    await expect(page.locator('html')).toHaveAttribute('data-v6', '');
    await expect(page.locator('html')).not.toHaveAttribute('data-v7', '');
    await expect(page.getByRole('heading', {name: 'Loading screen…', exact: true})).toHaveCount(0);
    if (path === '/sign-in') await expect(page.getByText("You're using demo data.", {exact: true})).toBeVisible();
    if (path === '/insights') await expect(page.getByText('Demo study history', {exact: true})).toBeVisible();
    if (path === '/settings') await expect(page.getByText('Lemma · Demo data', {exact: true})).toBeVisible();
    const report = await page.evaluate(measureScreen, {checkCopy: true});
    expect(report.scaffolding).toEqual([]);
    const controls = path === '/sign-in' ? page.getByRole('link', {name: /^(Back to Today|Sign in with Google)$/})
      : page.locator('.ui-segmented button, .lemma-header-cluster summary, .lemma-header-inbox');
    expect(await controls.count()).toBeGreaterThan(0);
    for (const control of await controls.all()) {
      const box = await control.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(48);
      expect(box?.height).toBeGreaterThanOrEqual(48);
    }
  });
}

test('BUG2106 the Focus golden preparation waits beyond navigation for a usable timer', async ({page}) => {
  await page.goto('about:blank');
  await page.setContent('<button onclick="location.hash=\'/focus\'">Start focus</button><main><p>Opening your session…</p></main>');
  let prepared = false;
  const preparation = shots.find(shot => shot.name === 'focus')!.prepare!(page).then(() => {prepared = true;});
  await expect(page).toHaveURL(/#\/focus$/);
  // The route is already committed, while the timer data is deliberately still absent.
  const early = await Promise.race([preparation.then(() => true), page.waitForTimeout(200).then(() => false)]);
  expect(early).toBe(false);
  await page.setContent('<section aria-label="Timer"><time data-testid="focus-clock">25:00</time></section><button>Pause</button>');
  await preparation;
  expect(prepared).toBe(true);
});
