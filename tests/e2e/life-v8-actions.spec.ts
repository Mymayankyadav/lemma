import {expect, test} from '@playwright/test';
import {configureLifeV8, LIFE_NOW, lifeRoute, lifeRow, mockLiveLife, mockLostLifeResponse, openLifeMenu, openLifeV8, seedLifeCollection, swipeLifeRow} from './helpers/life-v8';

test.use({viewport: {width: 390, height: 844}, hasTouch: true, timezoneId: 'UTC', reducedMotion: 'reduce'});

test.beforeEach(async ({page}) => {
  await page.clock.install({time: LIFE_NOW});
});

test('swipe Done applies immediately, Undo restores, and Done survives reload', async ({page}) => {
  await openLifeV8(page);
  await swipeLifeRow(page, 'Problem set 6', 'right');
  await expect(lifeRow(page, 'Problem set 6')).toHaveCount(0);
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
  await expect(lifeRow(page, 'Problem set 6')).toBeVisible();
  await (await openLifeMenu(page, 'Problem set 6')).getByRole('menuitem', {name: 'Done', exact: true}).click();
  await expect(lifeRow(page, 'Problem set 6')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('#main-content .v8-skeleton')).toHaveCount(0);
  await expect(lifeRow(page, 'Problem set 6')).toHaveCount(0);
  await expect(lifeRow(page, 'Algebraic topology seminar')).toBeVisible();
});

test('swipe Snooze opens choices; tomorrow hides the row and Undo restores it', async ({page}) => {
  await openLifeV8(page);
  await swipeLifeRow(page, 'Notebook delivery', 'left');
  const sheet = page.getByRole('dialog', {name: /Snooze/});
  for (const choice of ['Later today', 'Tomorrow', 'Next week', 'Pick a time']) {
    await expect(sheet.getByRole('button', {name: choice, exact: true})).toBeVisible();
  }
  await sheet.getByRole('button', {name: 'Tomorrow', exact: true}).click();
  await expect(sheet).toBeHidden();
  await expect(lifeRow(page, 'Notebook delivery')).toHaveCount(0);
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
  await expect(lifeRow(page, 'Notebook delivery')).toBeVisible();
});

test('Next week snoozes a short-retention provider result and can undo it', async ({page}) => {
  const {payload} = await mockLiveLife(page);
  const row = {
    id: '22222222-2222-4222-8222-222222222258', title: 'Compactness preprint',
    kind: 'web', summary: 'New paper from arXiv', occurred_at: '2026-12-07T12:00:00Z',
    expires_at: '2026-12-14T12:00:00Z', source_label: 'arXiv', source_kind: 'arxiv',
  };
  let snoozed = false;
  await page.route(/\/rest\/v1\/life_activity_triage_v(?:\?|$)/, async route => {
    const kind = new URL(route.request().url()).searchParams.get('kind');
    await route.fulfill({json: !snoozed && kind === 'not.in.(order,delivery)' ? [row] : []});
  });
  await page.route('**/rest/v1/rpc/life_triage_command', async route => {
    const input = route.request().postDataJSON().p;
    expect(input).toMatchObject({id: row.id, kind: 'activity', action: 'snooze', until: '2026-12-14T11:00:00.000Z'});
    snoozed = true;
    payload.life_next_snooze_v = [{snoozed_until: input.until}];
    await route.fulfill({json: {status: 'applied', actionNo: 573}});
  });
  await page.route('**/rest/v1/rpc/life_undo_triage', async route => {
    snoozed = false;
    payload.life_next_snooze_v = [];
    await route.fulfill({json: true});
  });
  await configureLifeV8(page);
  await page.goto(lifeRoute('/life', true));
  await (await openLifeMenu(page, row.title)).getByRole('menuitem', {name: 'Snooze', exact: true}).click();
  const nextWeek = page.getByRole('dialog', {name: 'Snooze', exact: true}).getByRole('button', {name: 'Next week', exact: true});
  await expect(nextWeek).toBeEnabled();
  await expect(nextWeek).toContainText('Mon 14 Dec · 11:00');
  await nextWeek.click();
  await expect(lifeRow(page, row.title)).toHaveCount(0);
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
  await expect(lifeRow(page, row.title)).toBeVisible();
});

test('the keyboard menu has every action and timed Snooze returns without a reload', async ({page}) => {
  await openLifeV8(page);
  await lifeRow(page, 'Algebraic topology seminar').locator('.v8-list-main').focus();
  await page.keyboard.press('Shift+F10');
  const menu = page.getByRole('menu');
  for (const action of ['Done', 'Snooze', 'Dismiss', 'Add as task', 'Add to calendar', 'Open']) {
    await expect(menu.getByRole('menuitem', {name: action, exact: true})).toBeVisible();
  }
  await menu.getByRole('menuitem', {name: 'Snooze', exact: true}).click();
  const sheet = page.getByRole('dialog', {name: /Snooze/});
  await sheet.getByRole('button', {name: 'Pick a time', exact: true}).click();
  const due = await page.evaluate(() => Math.ceil((Date.now() + 120_000) / 60_000) * 60_000);
  await sheet.locator('input[type="datetime-local"]').fill(new Date(due).toISOString().slice(0, 16));
  await sheet.getByRole('button', {name: 'Snooze', exact: true}).click();
  await expect(lifeRow(page, 'Algebraic topology seminar')).toHaveCount(0);
  const remaining = due - await page.evaluate(() => Date.now());
  await page.clock.fastForward(remaining - 10_000);
  await expect(lifeRow(page, 'Algebraic topology seminar')).toHaveCount(0);
  await page.clock.fastForward(11_000);
  await expect(lifeRow(page, 'Algebraic topology seminar')).toBeVisible();
});

test('long press opens the same menu without opening the mail', async ({page}) => {
  await openLifeV8(page);
  const row = lifeRow(page, 'Problem set 6').locator('.v8-list-main');
  await row.dispatchEvent('pointerdown', {pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, clientX: 120, clientY: 200});
  await page.clock.fastForward(700);
  await expect(page.getByRole('menu').getByRole('menuitem', {name: 'Add as task', exact: true})).toBeVisible();
  await row.dispatchEvent('pointerup', {pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, clientX: 120, clientY: 200});
  await expect(page).toHaveURL(/#\/life\/mail$/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('activity offers the same swipe and non-gesture Done with Undo', async ({page}) => {
  await openLifeV8(page, '/life/activity');
  await expect(page).toHaveURL(/#\/life$/);
  await expect(page.getByRole('heading', {name: /Needs you/})).toBeVisible();
  const reconnect = page.getByRole('button', {name: 'Reconnect Gmail', exact: true});
  await expect(reconnect).toBeVisible();
  await reconnect.click();
  await expect(reconnect).toHaveCount(0);
  await swipeLifeRow(page, 'Notebook delivery', 'right');
  await expect(lifeRow(page, 'Notebook delivery')).toHaveCount(0);
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
  await expect(lifeRow(page, 'Notebook delivery')).toBeVisible();
  await (await openLifeMenu(page, 'Notebook delivery')).getByRole('menuitem', {name: 'Done', exact: true}).click();
  await expect(lifeRow(page, 'Notebook delivery')).toHaveCount(0);
});

test('mail opens prefilled task and calendar sheets and saves once with Undo', async ({page}) => {
  await openLifeV8(page);
  await (await openLifeMenu(page, 'Problem set 6')).getByRole('menuitem', {name: 'Add as task', exact: true}).click();
  const task = page.getByRole('dialog', {name: 'Add as task', exact: true});
  await expect(task.getByLabel('Title', {exact: true})).toHaveValue('Problem set 6');
  await expect(task.getByLabel('Date', {exact: true})).not.toHaveValue('');
  await task.getByRole('button', {name: 'Add task', exact: true}).click();
  await expect(task).toBeHidden();
  await expect(page.locator('.v8-snackbar')).toContainText('Task added');
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
  await (await openLifeMenu(page, 'Algebraic topology seminar')).getByRole('menuitem', {name: 'Add to calendar', exact: true}).click();
  const calendar = page.getByRole('dialog', {name: 'Add to calendar', exact: true});
  await expect(calendar.getByLabel('Title', {exact: true})).toHaveValue('Algebraic topology seminar');
  await expect(calendar.getByLabel('Place', {exact: true})).toHaveValue('Room 327');
  await expect(calendar.getByLabel('Time', {exact: true})).not.toHaveValue('');
  await calendar.getByRole('button', {name: 'Add to calendar', exact: true}).click();
  await expect(calendar).toBeHidden();
  await expect(page.locator('.v8-snackbar')).toContainText(/Calendar|calendar/);
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
});

test('loading uses row skeletons, then renders the actual indexed row', async ({page}) => {
  let release!: () => void;
  const holdMail = new Promise<void>(resolve => {release = resolve;});
  const {reads} = await mockLiveLife(page, {holdMail});
  await configureLifeV8(page);
  await page.goto(lifeRoute('/life/mail', true));
  await expect(page.locator('#main-content .v8-skeleton')).toBeVisible();
  await expect(lifeRow(page, 'Topology seminar')).toHaveCount(0);
  release();
  await expect(lifeRow(page, 'Topology seminar')).toBeVisible();
  await expect(page.locator('#main-content .v8-skeleton')).toHaveCount(0);
  expect(reads).toContain('life_mail_triage_v');
});

test('empty mail is honest, has one recovery action, and never invents rows', async ({page}) => {
  await mockLiveLife(page, {empty: true});
  await configureLifeV8(page);
  await page.goto(lifeRoute('/life/mail', true));
  await expect(page.locator('#main-content .v8-skeleton')).toHaveCount(0);
  const empty = page.locator('.life-v8-empty');
  await expect(empty).toBeVisible();
  await expect(empty.locator('a,button')).toHaveCount(1);
  await expect(page.locator('#main-content .v8-list-row')).toHaveCount(0);
  await expect(page.locator('#main-content')).not.toContainText(/\b(example|preview|sample)\b|in review/i);
});

test('offline banner retains the already loaded rows', async ({page, context}) => {
  await mockLiveLife(page);
  await configureLifeV8(page);
  await page.goto(lifeRoute('/life/mail', true));
  await expect(lifeRow(page, 'Topology seminar')).toBeVisible();
  await context.setOffline(true);
  await expect(page.locator('#main-content .v8-banner')).toContainText(/offline/i);
  await expect(lifeRow(page, 'Topology seminar')).toBeVisible();
  await context.setOffline(false);
  await expect(page.locator('#main-content .v8-banner').filter({hasText: /offline/i})).toHaveCount(0);
});

test('collection links expose the real host before the workspace open action', async ({page}) => {
  await seedLifeCollection(page);
  await openLifeV8(page, '/life/web');
  await page.getByRole('button', {name: /^Analysis reading list/}).click();
  await page.getByRole('button', {name: /Sequences and limits.*arxiv\.org/}).click();
  const guard = page.getByRole('dialog', {name: 'Open external link', exact: true});
  await expect(guard).toContainText('arxiv.org');
  await expect(guard.locator('a[href]')).toHaveAttribute('href', 'https://arxiv.org/abs/2601.00001');
  await expect(guard.getByRole('button', {name: 'Open link', exact: true})).toBeVisible();
  await guard.getByRole('button', {name: /Cancel|Close/}).first().click();
  await expect(guard).toBeHidden();
  await expect(page).toHaveURL(/#\/life\/web$/);
});

for (const shell of ['v7Shell', '-v7Shell'] as const) {
  test(`opening a reference from Browser shares reading progress with the Web collection (${shell})`, async ({page, context}) => {
    await context.route('https://arxiv.org/**', route => route.fulfill({body: 'Reference'}));
    await seedLifeCollection(page);
    await configureLifeV8(page, 'day', 'B');
    await page.goto(lifeRoute('/life/browser', false, shell));
    await expect(page.locator('html')).toHaveAttribute('data-v8', '');
    const link = page.getByRole('button', {name: /Sequences and limits.*arxiv\.org/});
    const statuses = link.locator('..');
    await expect(statuses.getByText('Unread', {exact: true})).toBeVisible();
    await link.click();
    const guard = page.getByRole('dialog', {name: 'Open external link', exact: true});
    await guard.getByRole('button', {name: 'Open link', exact: true}).click();
    await expect(guard).toBeHidden();
    await expect(statuses.getByText('Read', {exact: true})).toBeVisible();

    await page.evaluate(() => {window.location.hash = '/life/web';});
    await page.getByRole('button', {name: /^Analysis reading list/}).click();
    const reference = lifeRow(page, 'Sequences and limits');
    await expect(reference.getByText('Read', {exact: true})).toBeVisible();
    await expect(reference.getByText('Unread', {exact: true})).toHaveCount(0);
  });
}

test('saved memory editing and deletion each restore the exact memory with Undo', async ({page}) => {
  await openLifeV8(page, '/life/memory');
  const saved = page.getByRole('region', {name: 'Saved memories', exact: true});
  await saved.getByRole('button', {name: /^A note on limits/}).click();
  const edit = page.getByRole('dialog', {name: 'Edit memory', exact: true});
  await expect(edit.getByLabel('What to remember', {exact: true})).toHaveValue('Write down the choice of epsilon before starting.');
  await edit.getByLabel('Title', {exact: true}).fill('Epsilon study note');
  await edit.getByRole('button', {name: 'Save changes', exact: true}).click();
  await expect(saved.getByRole('button', {name: /^Epsilon study note/})).toBeVisible();
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
  await expect(saved.getByRole('button', {name: /^A note on limits/})).toBeVisible();
  await page.getByRole('button', {name: 'Actions for A note on limits', exact: true}).click();
  await page.getByRole('menuitem', {name: 'Delete memory', exact: true}).click();
  await expect(saved.getByRole('button', {name: /^A note on limits/})).toHaveCount(0);
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
  await expect(saved.getByRole('button', {name: /^A note on limits/})).toBeVisible();
  await expect(saved).toContainText('Write down the choice of epsilon before starting.');
});

test('collection references reorder by keyboard and remove by swipe or menu with Undo', async ({page}) => {
  await seedLifeCollection(page);
  await openLifeV8(page, '/life/web');
  await page.getByRole('button', {name: /^Analysis reading list/}).click();
  const references = page.getByRole('region', {name: 'Saved references', exact: true}).locator('li[data-position]');
  await expect(references).toHaveCount(2);
  await page.getByRole('button', {name: 'Reorder Sequences and limits', exact: true}).focus();
  await page.keyboard.press('ArrowDown');
  await expect(references.first()).toContainText('Compactness notes');
  await expect(references.last()).toContainText('Sequences and limits');
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
  await expect(references.first()).toContainText('Sequences and limits');
  await swipeLifeRow(page, 'Sequences and limits', 'left');
  await expect(references).toHaveCount(1);
  await expect(page.getByRole('dialog', {name: 'Open external link', exact: true})).toHaveCount(0);
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
  await expect(references).toHaveCount(2);
  await (await openLifeMenu(page, 'Sequences and limits')).getByRole('menuitem', {name: 'Remove reference', exact: true}).click();
  await expect(references).toHaveCount(1);
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
  await expect(references.first()).toContainText('Sequences and limits');
  await page.getByRole('button', {name: /^Start with 1/}).click();
  await expect(page.getByRole('dialog', {name: 'Open external link', exact: true})).toContainText('arxiv.org');
});

test('flag off keeps the legacy mail view and action path', async ({page}) => {
  await page.goto(lifeRoute('/life/mail', false, '-v8Look'));
  await expect(page.getByRole('heading', {name: 'Life · Mail', exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Add Algebraic topology seminar to calendar'})).toBeVisible();
  await expect(page.getByRole('button', {name: /Actions for/})).toHaveCount(0);
  await expect(page.locator('#main-content [class*="v8-"]')).toHaveCount(0);
  await expect(page.getByRole('navigation', {name: 'Life pages'}).getByRole('link')).toHaveText(['Activity', 'Mail', 'Money', 'Web', 'Memory']);
});


test('unconfirmed Done survives a Life tab change, retries the same operation and restores through Undo', async ({page}) => {
  await configureLifeV8(page);
  const writes = await mockLostLifeResponse(page);
  await page.goto(lifeRoute('/life/mail', true));
  await (await openLifeMenu(page, 'Topology seminar')).getByRole('menuitem', {name: 'Done', exact: true}).click();
  await expect(lifeRow(page, 'Topology seminar')).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Retry confirmation', exact: true})).toBeVisible();
  await page.getByRole('navigation', {name: 'Life pages', exact: true}).getByRole('link', {name: 'Web', exact: true}).click();
  await page.getByRole('button', {name: 'Retry confirmation', exact: true}).click();
  const undo = page.getByRole('button', {name: 'Undo confirmed change', exact: true});
  await expect(undo).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual(writes[0]);
  await undo.click();
  await page.getByRole('navigation', {name: 'Life pages', exact: true}).getByRole('link', {name: 'Mail', exact: true}).click();
  await expect(lifeRow(page, 'Topology seminar')).toBeVisible();
});

test('web results expose non-gesture actions and preserve collection neighbors through append Undo', async ({page}) => {
  await seedLifeCollection(page);
  await openLifeV8(page, '/life/web');
  const menu = await openLifeMenu(page, 'Notes on compact spaces');
  await expect(menu.getByRole('menuitem', {name: 'Open in tab', exact: true})).toBeVisible();
  await expect(menu.getByRole('menuitem', {name: 'Remove', exact: true})).toBeVisible();
  await menu.getByRole('menuitem', {name: 'Add to collection', exact: true}).click();
  await page.getByRole('dialog', {name: 'Add to collection', exact: true}).getByRole('button', {name: 'Analysis reading list', exact: true}).click();
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('lemma.example.life-collections.v1')!)[0].rows.map((row: {title: string}) => row.title));
  await expect.poll(stored).toEqual(['Sequences and limits', 'Compactness notes', 'Notes on compact spaces']);
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
  await expect.poll(stored).toEqual(['Sequences and limits', 'Compactness notes']);
});

test('a memory swipe persists Keep and Dismiss and both have Undo', async ({page}) => {
  await openLifeV8(page, '/life/memory');
  const suggestions = page.getByRole('list', {name: 'Memory suggestions', exact: true});
  const saved = lifeRow(page, 'Prefers lecture series', page.getByRole('region', {name: 'Saved memories', exact: true}));
  for (const direction of ['right', 'left'] as const) {
    await swipeLifeRow(page, 'Prefers lecture series', direction, suggestions);
    await expect(page.locator('.life-memory-suggestion')).toHaveCount(0);
    await expect(saved).toHaveCount(direction === 'right' ? 1 : 0);
    await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
    await expect(page.locator('.life-memory-suggestion')).toHaveCount(1);
    await expect(saved).toHaveCount(0);
  }
});
