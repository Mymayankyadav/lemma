import {expect, test, type Locator, type Page} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {demoMoneyStorage, moneyScreenFixture} from '../fixtures/os-f6-money';
import {MONEY_PERSONA_AS_OF, moneyId} from '../../src/data/money/persona';
import {liveTutorFixtureResponse, prepareLiveTutor} from './helpers/live-tutor';
import {bookTitle, pendingTitle, preparePathSources, scanTitle, sourcePath} from './helpers/os-l58-sources';

const flags = 'v7Shell,v6Shell,v8Look,osNav,life,money';
const route = (path: string, demo = '1') => `/lemma/?demo=${demo}&flags=${flags}#${path}`;
const snackbarUndo = (page: Page) => page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true});

test.use({viewport: {width: 390, height: 844}, reducedMotion: 'reduce', serviceWorkers: 'block', deviceScaleFactor: 1});
test.setTimeout(65_000);

test('the empty Sessions tab opens the tutor for that path', async ({page}) => {
  await preparePathSources(page);
  await page.goto(route('/p/real-analysis?tab=sessions', '0'));
  const empty = page.getByRole('tabpanel', {name: 'Sessions'}).getByRole('status');
  await expect(empty).toContainText('No sessions yet');
  await expect(empty.locator('a, button')).toHaveCount(1);
  await empty.getByRole('link', {name: 'Open tutor', exact: true}).click();
  await expect(page).toHaveURL(url => url.hash === '#/p/real-analysis/tutor');
});

test('both Pad pickers stay reachable when the other list is open at the desktop breakpoint', async ({page}) => {
  await page.setViewportSize({width: 700, height: 700});
  await page.goto(route('/pad?path=stress-project-3', 'stress'));
  const chooser = page.getByRole('region', {name: 'Choose a Pad checkpoint'});
  const path = chooser.getByRole('button', {name: /^Path:/});
  const checkpoint = chooser.getByRole('button', {name: /^Checkpoint:/});
  await path.click();
  await expect(page.getByRole('listbox', {name: 'Path', exact: true})).toBeVisible();
  await checkpoint.click();
  const options = page.getByRole('listbox', {name: 'Checkpoint', exact: true});
  await expect(options.getByRole('option').nth(8)).toBeVisible();
  await path.click();
  await expect(options).toHaveCount(0);
  await expect(page.getByRole('listbox', {name: 'Path', exact: true})).toBeVisible();
});

test('Time Log Void and Restore apply from the row menu with Undo', async ({page}) => {
  await page.clock.setFixedTime(new Date(MONEY_PERSONA_AS_OF));
  await page.goto(route('/log'));
  await page.getByRole('button', {name: 'Add time', exact: true}).click();
  const form = page.getByRole('dialog', {name: 'Add time', exact: true});
  await form.getByLabel('What you studied').fill('Uniform convergence notes');
  await form.getByRole('button', {name: 'Add time', exact: true}).click();
  await expect(form).toBeHidden();

  const search = page.getByRole('searchbox', {name: 'Search this week’s time log'});
  await search.fill('different topic');
  await expect(page.getByText('No matching entries', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Clear search', exact: true}).click();

  const row = page.locator('.v7-log-row').filter({hasText: 'Uniform convergence notes'});
  await row.getByRole('button', {name: 'Actions for Uniform convergence notes'}).click();
  await page.getByRole('menuitem', {name: 'Void', exact: true}).click();
  await expect(page.getByRole('dialog', {name: /Void.*Uniform convergence/})).toHaveCount(0);
  await expect(row).toHaveAttribute('data-voided', 'true');
  await snackbarUndo(page).click();
  await expect(row).toBeVisible();
  await expect(row).not.toHaveAttribute('data-voided', 'true');

  await row.getByRole('button', {name: 'Actions for Uniform convergence notes'}).click();
  await page.getByRole('menuitem', {name: 'Void', exact: true}).click();
  await expect(row).toHaveAttribute('data-voided', 'true');
  await row.getByRole('button', {name: 'Actions for Uniform convergence notes'}).click();
  await page.getByRole('menuitem', {name: 'Restore', exact: true}).click();
  await expect(page.getByRole('dialog', {name: 'Restore this entry?'})).toHaveCount(0);
  await expect(row).not.toHaveAttribute('data-voided', 'true');
  await expect(page.locator('.v8-snackbar')).toContainText('Entry restored');
  await snackbarUndo(page).click();
  await expect(row).toHaveAttribute('data-voided', 'true');
});

test('removing a card from the library is immediate and Undo survives the change of route', async ({page}) => {
  await page.goto(route('/cards/1'));
  await page.getByRole('button', {name: 'More card actions'}).click();
  await page.getByRole('menuitem', {name: 'Delete card', exact: true}).click();
  await expect(page).toHaveURL(url => url.hash === '#/cards');
  await expect(page.getByRole('dialog', {name: 'Delete this card?'})).toHaveCount(0);
  await snackbarUndo(page).click();

  await page.goto(route('/cards/1'));
  await expect(page.getByRole('button', {name: 'More card actions'})).toBeVisible();
});

test('Money rule switches save without opening the rule editor and are reversible', async ({page}) => {
  const snapshot = moneyScreenFixture();
  const rule = {id: moneyId(940), version: 1, kind: 'purchase_cap' as const, label: 'Purchase limit',
    enabled: true, effect: 'warn' as const, limitMinor: 5000, days: null, categoryId: null};
  snapshot.policies.push(rule);
  await page.addInitScript(({store, snapshot}) => {
    if (!sessionStorage.getItem(store)) sessionStorage.setItem(store, JSON.stringify({state: snapshot}));
  }, {store: demoMoneyStorage, snapshot});
  await page.goto(route('/money/rules'));

  const toggle = page.getByRole('switch', {name: 'Rule active', exact: true}).last();
  await expect(toggle).toHaveAttribute('aria-checked', 'true', {timeout: 15_000});
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(({store, id}) => {
    const {state} = JSON.parse(sessionStorage.getItem(store) ?? '{}');
    return state?.policies.find((row: {id: string}) => row.id === id);
  }, {store: demoMoneyStorage, id: rule.id})).toMatchObject({...rule, enabled: false, version: 2});
  await snackbarUndo(page).click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
});

test('a memory suggestion opens its editor through the accessible row menu', async ({page}) => {
  await page.goto(route('/life/memory'));
  const opener = page.getByRole('button', {name: 'Actions for Prefers lecture series'});
  await opener.click();
  await page.getByRole('menuitem', {name: 'Edit', exact: true}).click();
  const editor = page.getByRole('dialog', {name: 'Edit memory suggestion'});
  await expect(editor.getByRole('textbox', {name: 'Title'})).toHaveValue('Prefers lecture series');
  await editor.getByRole('button', {name: 'Cancel', exact: true}).click();
  await expect(opener).toBeFocused();
});

test('tasks show a first action, find a saved task and retain the list while offline', async ({page, context}) => {
  await page.addInitScript(() => sessionStorage.setItem('lemma.v6.demo.tasks.v1', JSON.stringify({schema: 1, tasks: []})));
  await page.goto(route('/tasks', 'first-use'));
  await expect(page.getByText('No tasks yet', {exact: true})).toBeVisible({timeout: 15_000});
  await page.getByRole('link', {name: 'Add a task', exact: true}).click();
  const editor = page.getByRole('dialog', {name: 'New task', exact: true});
  await editor.getByRole('textbox', {name: 'Title', exact: true}).fill('Read about uniform convergence');
  await editor.getByRole('button', {name: /^(Add|Save) task$/}).click();
  await expect(page.getByText('Read about uniform convergence', {exact: true})).toBeVisible();
  const search = page.getByRole('searchbox', {name: 'Search tasks', exact: true});
  await search.fill('topology');
  await expect(page.getByText('No matching tasks', {exact: true})).toBeVisible();
  for (const status of ['Doing', 'Done']) {
    await page.getByRole('radio', {name: status, exact: true}).click();
    await expect(page.getByText('No matching tasks', {exact: true})).toBeVisible();
  }
  await page.getByRole('radio', {name: 'To do', exact: true}).click();
  await page.getByRole('button', {name: 'Clear search', exact: true}).click();
  await context.setOffline(true);
  await expect(page.locator('.v7-offline-notice')).toContainText("You're offline");
  await expect(page.getByText('Read about uniform convergence', {exact: true})).toBeVisible();
});

test('Calendar Agenda deletes one block and the Undo restores it', async ({page}) => {
  await page.clock.setFixedTime(new Date('2026-11-09T13:43:00+05:30'));
  await page.goto(route('/calendar?view=agenda&date=2026-11-09'), {waitUntil: 'domcontentloaded'});
  const block = page.getByRole('button', {name: /Solve analysis problems/}).first();
  await block.click({timeout: 15_000});
  const sheet = page.getByRole('dialog', {name: 'Edit time block', exact: true});
  await sheet.getByRole('button', {name: 'Delete', exact: true}).click();
  await expect(sheet.getByRole('button', {name: 'Confirm delete block', exact: true})).toHaveCount(0);
  await expect(sheet).toBeHidden();
  await expect(block).toHaveCount(0);
  await snackbarUndo(page).click();
  await expect(block).toBeVisible();
});

async function holdSourceUploads(page: Page) {
  // Keep the first file in processing so another file has to wait in the queue.
  const pending = await page.evaluateHandle(() => {
    const original = crypto.subtle.digest.bind(crypto.subtle);
    let release!: () => void;
    const paused = new Promise<void>(resolve => {release = resolve;});
    crypto.subtle.digest = async (algorithm, data) => {await paused; return original(algorithm, data);};
    return () => {crypto.subtle.digest = original; release();};
  });
  return async () => {
    await pending.evaluate(release => release());
    await pending.dispose();
  };
}

async function queueSourceFiles(manager: Locator) {
  await manager.locator('input[type="file"]').setInputFiles([
    {name: 'compactness-notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Compactness\n\nFinite subcovers')},
    {name: 'continuity-notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Continuity\n\nUniform bounds')},
  ]);
  const queue = manager.getByRole('list', {name: 'Source upload queue'});
  const first = queue.getByRole('listitem').filter({hasText: 'compactness-notes.md'}).getByLabel('Upload status: reading');
  const second = queue.getByRole('listitem').filter({hasText: 'continuity-notes.md'}).getByLabel('Upload status: queued');
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  return {first, second};
}

test('deleting a live Path source retains other uploads and uses its exact owner journal receipt for Undo', async ({page}) => {
  const {owner, projectId, payload} = await prepareLiveTutor(page, true, {id: '77777777-7777-4777-8777-777777777777'});
  const source = {id: '88888888-8888-4888-8888-888888888888', user_id: owner, project_id: projectId,
    title: 'Logic notes', short: 'Logic notes', filename: 'logic.md', page_count: 3,
    status: 'ready', kind: 'notes', has_text: true, created_at: '2026-11-20T12:00:00Z'};
  payload.sources = [source];
  payload['rpc/money_home_summary'] = payload['rpc/home_summary'];
  let deleted = false, restores = 0;
  await page.route('**/rest/v1/**', request => {
    const api = request.request(), url = new URL(api.url()), table = url.pathname.split('/rest/v1/')[1];
    if (table === 'sources' && api.method() === 'DELETE') {
      expect(url.searchParams.get('id')).toBe(`eq.${source.id}`);
      expect(url.searchParams.get('user_id')).toBe(`eq.${owner}`);
      deleted = true;
      payload.sources = [];
      return request.fulfill({json: {id: source.id}});
    }
    if (table === 'action_changes' && url.searchParams.get('table_name') === 'eq.sources') {
      expect(url.searchParams.get('row_pk')).toBe(`eq.${JSON.stringify({id: source.id})}`);
      return request.fulfill({json: deleted && url.searchParams.get('action_no') === 'gt.3' ? [{number: '4'}] : [{number: '3'}]});
    }
    if (table === 'rpc/undo_action') {
      expect(api.postDataJSON()).toEqual({p_user: owner, p_no: 4});
      restores++;
      payload.sources = [source];
      return request.fulfill({json: {ok: true}});
    }
    return request.fulfill({json: liveTutorFixtureResponse(payload, table, api.headers().accept)});
  });
  await page.goto(route('/p/logic?tab=sources', '0'), {waitUntil: 'domcontentloaded'});
  await page.getByRole('button', {name: 'Manage sources', exact: true}).click({timeout: 15_000});
  const manager = page.getByRole('dialog', {name: 'Manage sources', exact: true});
  const release = await holdSourceUploads(page);
  try {
    const {first, second} = await queueSourceFiles(manager);
    const row = manager.locator('[data-source-row]', {hasText: 'Logic notes'});
    await row.getByRole('button', {name: 'Actions for Logic notes', exact: true}).click();
    await page.getByRole('menuitem', {name: 'Delete', exact: true}).click();
    await expect(page.getByText('Delete this source and its pages?', {exact: true})).toHaveCount(0);
    await expect(row).toHaveCount(0);
    await expect(first).toBeVisible();
    await expect(second).toBeVisible();
    await manager.getByRole('button', {name: 'Undo', exact: true}).click();
    await expect(row).toBeVisible();
    await expect(second).toBeVisible();
  } finally {
    await release();
  }
  expect(restores).toBe(1);
});

test('the source manager searches long lists and a partial PDF opens without offering an unsupported handoff', async ({page}) => {
  await preparePathSources(page, true);
  await page.goto(route(sourcePath, '0'));
  await page.getByRole('button', {name: 'Manage sources', exact: true}).click();
  const manager = page.getByRole('dialog', {name: 'Manage sources', exact: true});
  const upload = manager.getByRole('button', {name: 'Add source', exact: true});
  await expect(upload).toBeVisible();
  const search = manager.getByRole('searchbox', {name: 'Search sources'});
  await expect(manager.locator('[data-source-row]')).toHaveCount(7);
  await search.fill('unmatched search');
  await expect(manager.getByText('No matching sources')).toBeVisible();
  await search.fill('lecture');
  await expect(manager.locator('[data-source-row]')).toHaveCount(2);
  const pending = manager.getByRole('button', {name: `Actions for ${pendingTitle}`});
  await pending.click();
  const menu = page.getByRole('menu', {name: `Actions for ${pendingTitle}`});
  await expect(menu.getByRole('menuitem', {name: 'Transcribe with Claude'})).toHaveCount(0);
  await menu.getByRole('menuitem', {name: 'Open source'}).click();
  const reader = page.getByRole('dialog', {name: 'Source reader', exact: true});
  await expect(reader.getByRole('heading', {name: 'Lecture notes', exact: true})).toBeVisible();
  await expect(reader.getByRole('link', {name: 'Transcribe with Claude'})).toHaveCount(0);
  const bar = reader.getByRole('navigation', {name: 'Source pages'});
  await expect(bar.getByRole('button', {name: 'Page 1', exact: true})).toBeDisabled();
  await expect(reader.getByRole('region', {name: 'Page record'}).getByText('1 page', {exact: true})).toBeVisible();
  await reader.getByRole('button', {name: 'Show scan'}).click();
  await expect(reader.getByRole('img', {name: 'Original scan, page 1'})).toBeVisible({timeout: 15_000});
  await bar.getByRole('button', {name: 'Next PDF page'}).click();
  await expect(reader.getByText('This page has not been transcribed yet.')).toBeVisible();
  await expect(reader.getByRole('link', {name: 'Transcribe with Claude'})).toHaveCount(0);
  await reader.getByRole('button', {name: 'Close', exact: true}).click();
  await expect(search).toHaveValue('lecture');
  await search.clear();
  const book = manager.getByRole('button', {name: new RegExp(`^${bookTitle}`)});
  await expect(book).toBeVisible();
  const box = (await book.boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 140, box.y + box.height / 2, {steps: 5});
  await page.mouse.up();
  await expect(reader.getByRole('heading', {name: bookTitle})).toBeVisible();
});

test('opening a source reader keeps files waiting in the manager upload queue', async ({page}) => {
  await page.goto(route(sourcePath));
  await page.getByRole('button', {name: 'Manage sources', exact: true}).click();
  const manager = page.getByRole('dialog', {name: 'Manage sources', exact: true});
  await expect(manager.getByRole('button', {name: 'Add source', exact: true})).toBeVisible();
  const release = await holdSourceUploads(page);
  try {
    const {first, second} = await queueSourceFiles(manager);
    await manager.getByRole('button', {name: new RegExp(`^${bookTitle}`)}).click();
    const reader = page.getByRole('dialog', {name: 'Source reader', exact: true});
    await expect(reader).toBeVisible();
    await reader.getByRole('button', {name: 'Close', exact: true}).click();
    await expect(first).toBeVisible();
    await expect(second).toBeVisible();
  } finally {
    await release();
  }
});

test('the source reader keeps page navigation in view and shows the original scan on request', async ({page}) => {
  await preparePathSources(page);
  await page.goto(route(sourcePath, '0'));
  await page.getByRole('button', {name: /Principles of Mathematical Analysis|^analysis/}).first().click();
  const reader = page.getByRole('dialog', {name: 'Source reader', exact: true});
  await expect(reader.getByRole('heading', {name: 'Compactness and separation'})).toBeVisible();
  const bar = reader.getByRole('navigation', {name: 'Source pages'});
  const top = (await bar.boundingBox())?.y;
  const scrolled = await reader.locator('.v8-source-reader-scroll').evaluate(element => {
    element.scrollTop = element.scrollHeight;
    return element.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(0);
  expect((await bar.boundingBox())?.y).toBe(top);
  await reader.getByRole('button', {name: 'Show scan'}).click();
  await expect(reader.getByRole('img', {name: 'Original scan, page 1'})).toBeVisible();
  await reader.getByRole('button', {name: 'Hide scan'}).click();
  await expect(reader.getByRole('region', {name: 'Original scan', exact: true})).toHaveCount(0);
  await bar.getByRole('button', {name: 'Next PDF page'}).click();
  await expect(reader.getByText('This page has not been transcribed yet.')).toBeVisible();
  const downloaded = page.waitForEvent('download');
  await reader.getByRole('button', {name: 'Download as .md', exact: true}).click();
  const file = await (await downloaded).path();
  expect(await readFile(file!, 'utf8')).toContain('Compactness and separation');
  await reader.getByRole('button', {name: 'Show scan'}).click();
  await bar.getByRole('button', {name: 'Page 2 of 342, jump to page'}).click();
  await bar.getByRole('spinbutton', {name: 'Page', exact: true}).fill('12');
  await bar.getByRole('button', {name: 'Go', exact: true}).click();
  await expect(reader.getByRole('heading', {name: 'Uniform continuity'})).toBeVisible();
  await expect(reader.getByText('The original scan is unavailable for this page.')).toBeVisible();
  await expect(reader.getByRole('img', {name: 'Original scan, page 12'})).toHaveCount(0);
  await expect(bar.getByRole('button', {name: 'Page 12 of 342, jump to page'})).toBeFocused();
});

test('the source reader uses the original page count for a PDF awaiting transcription', async ({page}) => {
  await preparePathSources(page);
  await page.goto(route(sourcePath, '0'));
  await page.getByRole('button', {name: 'Manage sources', exact: true}).click();
  const manager = page.getByRole('dialog', {name: 'Manage sources', exact: true});
  await manager.getByRole('button', {name: new RegExp(`^${scanTitle}`)}).click();
  const reader = page.getByRole('dialog', {name: 'Source reader', exact: true});
  const bar = reader.getByRole('navigation', {name: 'Source pages'});
  const next = bar.getByRole('button', {name: 'Next PDF page'});
  await expect(bar.getByRole('button', {name: 'Page 1', exact: true})).toBeDisabled();
  await expect(next).toBeDisabled();
  await reader.getByRole('button', {name: 'Show scan'}).click();
  await expect(reader.getByRole('img', {name: 'Original scan, page 1'})).toBeVisible({timeout: 15_000});
  await expect(bar.getByRole('button', {name: 'Page 1 of 3, jump to page'})).toBeVisible();
  await next.click();
  await expect(reader.getByRole('region', {name: 'Selectable text for Original scan, page 2'}))
    .toContainText('admits a finite subcover of every open cover.', {timeout: 15_000});
});

test('a long income list searches its saved commitments without filtering the forecast', async ({page}) => {
  const snapshot = moneyScreenFixture();
  snapshot.settings.blurAmounts = false;
  const income = snapshot.obligations.find(row => row.status === 'scheduled' && row.kind === 'income' && row.version > 0)!;
  snapshot.obligations.push(...Array.from({length: 32}, (_, index) => ({
    ...income, id: moneyId(1100 + index), seriesId: null, label: `Teaching income ${String(index + 1).padStart(2, '0')}`,
  })));
  await page.addInitScript(({store, snapshot}) => {
    sessionStorage.setItem(store, JSON.stringify({state: snapshot}));
  }, {store: demoMoneyStorage, snapshot});
  await page.goto(route('/money/bills'));
  const search = page.getByRole('searchbox', {name: 'Search commitments', exact: true});
  const rows = page.locator('.money-commitment-item').filter({hasText: /Teaching income/});
  const totals = page.getByRole('region', {name: 'Next seven days', exact: true}).locator('dd');
  await expect(search).toBeVisible({timeout: 15_000});
  await expect(rows).toHaveCount(32);
  const amounts = await totals.allTextContents();
  expect(amounts).toHaveLength(2);
  await search.fill('   TEACHING INCOME 32   ');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Teaching income 32');
  await expect(totals).toHaveText(amounts);
  await search.fill('No matching label');
  await expect(page.getByText('No matching commitments', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Clear search', exact: true}).click();
  await expect(rows).toHaveCount(32);
});

test('saved bills, income and budgets apply their switches before opening an editor', async ({page}) => {
  const snapshot = moneyScreenFixture();
  snapshot.settings.blurAmounts = false;
  const bill = snapshot.obligations.find(row => row.status === 'scheduled' && row.kind === 'bill' && row.version > 0)!;
  bill.label = 'Electricity bill';
  bill.autopay = false;
  const income = snapshot.obligations.find(row => row.status === 'scheduled' && row.kind === 'income' && row.version > 0)!;
  income.autopay = true;
  const budget = snapshot.envelopes[0];
  budget.hard = false;
  await page.addInitScript(({store, snapshot}) => {
    if (!sessionStorage.getItem(store)) sessionStorage.setItem(store, JSON.stringify({state: snapshot}));
  }, {store: demoMoneyStorage, snapshot});
  await page.goto(route('/money/bills'), {waitUntil: 'domcontentloaded'});
  const autopay = page.locator('.money-commitment-item').filter({hasText: 'Electricity bill'}).getByRole('switch', {name: 'Pays automatically'});
  await expect(autopay).toHaveAttribute('aria-checked', 'false', {timeout: 15_000});
  await autopay.click();
  await expect(autopay).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await snackbarUndo(page).click();
  await expect(autopay).toHaveAttribute('aria-checked', 'false');

  const automaticIncome = page.locator('.money-commitment-item').filter({hasText: income.label})
    .getByRole('switch', {name: 'Pays automatically'});
  await expect(automaticIncome).toHaveAttribute('aria-checked', 'true');
  await automaticIncome.click();
  await expect(automaticIncome).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await snackbarUndo(page).click();
  await expect(automaticIncome).toHaveAttribute('aria-checked', 'true');
  await automaticIncome.click();
  await expect(automaticIncome).toHaveAttribute('aria-checked', 'false');
  await page.reload({waitUntil: 'domcontentloaded'});
  await expect(automaticIncome).toHaveAttribute('aria-checked', 'false', {timeout: 15_000});

  await page.goto(route('/money/budgets'), {waitUntil: 'domcontentloaded'});
  const hardLimit = page.locator('.money-budget-card').first().getByRole('switch', {name: 'Hard limit'});
  await expect(hardLimit).toHaveAttribute('aria-checked', 'false', {timeout: 15_000});
  await hardLimit.click();
  await expect(hardLimit).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await snackbarUndo(page).click();
  await expect(hardLimit).toHaveAttribute('aria-checked', 'false');
});
