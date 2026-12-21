import {expect, test, type Page} from '@playwright/test';
import type {SiteAccessList} from '../../src/contracts';
import type {MoneyCommand, Obligation} from '../../src/data/money/contract';
import {MONEY_PERSONA_AS_OF, moneyId} from '../../src/data/money/persona';
import type {SecuritySnapshot} from '../../src/features/security/data';
import {moneyScreenFixture} from '../fixtures/os-f6-money';
import {setBetaTesting} from './helpers/beta';
import {liveTutorFixtureResponse, prepareLiveTutor} from './helpers/live-tutor';

const live = '/lemma/?demo=0&flags=v6Shell,v7Shell,v8Look,money,moneyChat,-moneyWorkspace';
const device = '77777777-7777-4777-8777-777777777777';
test.use({serviceWorkers: 'block'});

async function start(page: Page, conflict = false) {
  await setBetaTesting(page);
  await page.clock.install({time: new Date(MONEY_PERSONA_AS_OF)});
  const {owner, payload} = await prepareLiveTutor(page, true, {id: device});
  const snapshot = moneyScreenFixture();
  snapshot.mode = 'live'; snapshot.settings.blurAmounts = false;
  snapshot.proposals[0].kind = 'rule';
  snapshot.proposals[0].patch = {label: 'Private cap', kind: 'purchase_cap', limitMinor: 67890, effect: 'block'};
  payload['rpc/money_snapshot'] = snapshot;
  payload['rpc/money_entries_page'] = {items: snapshot.entries, total: snapshot.entries.length, totals: {debitMinor: 0, creditMinor: 0}, nextCursor: null};
  payload['rpc/home_review_outlook'] = {decks: [], due: 0, forecast: []};
  // A valid, empty change feed, as a server sends. The fixture's default ([]) is a malformed page; since OS-F10 Part D
  // a malformed page cancels and refetches every live query, which raced the bill reads these tests count.
  payload['rpc/changes_since'] = {changes: [], nextCursor: 0, reset: false};
  const writes: MoneyCommand[] = [];
  await page.route('**/rest/v1/**', route => {
    const path = new URL(route.request().url()).pathname.split('/rest/v1/')[1];
    if (path === 'rpc/money_command') {
      const command = route.request().postDataJSON().p;
      writes.push(command);
      return route.fulfill({json: {operationId: command.operationId, status: conflict ? 'conflict' : 'applied',
        changed: [], actionNo: null, conflict: null}});
    }
    return route.fulfill({json: liveTutorFixtureResponse(payload, path, route.request().headers().accept)});
  });
  return {owner, writes, payload, snapshot};
}

async function deviceRecords(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('lemma-money-outbox', 1);
      open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error);
    });
    const all = async (store: string) => new Promise<Record<string, unknown>[]>((resolve, reject) => {
      const query = db.transaction(store).objectStore(store).getAll();
      query.onsuccess = () => resolve(query.result); query.onerror = () => reject(query.error);
    });
    const [keys, entries] = await Promise.all([all('keys'), all('entries')]);
    db.close();
    return {keys: keys.map(value => ({scope: String(value.scope), encrypted: value.data instanceof ArrayBuffer,
      hasKey: value.key instanceof CryptoKey})), entries: entries.map(value => ({id: value.id, status: value.status}))};
  });
}

test('Entries searches and preserves the original ledger note alongside a split note', async ({page}) => {
  const {owner, payload, snapshot, writes} = await start(page);
  const entry = snapshot.entries.find(row => row.id === moneyId(23))!;
  entry.merchantText = 'Rent transfer';
  entry.noteText = 'Apartment';
  entry.classificationId = moneyId(1899);
  entry.classificationVersion = 1;
  const splits = [{categoryId: entry.categoryId, amountBaseMinor: -entry.amountMinor, noteText: 'Apartment', tags: ['rent']}];
  payload.money_entries = [{id: entry.id, description_text: 'January deposit'}];
  payload.money_classifications = [{id: entry.classificationId, version: entry.classificationVersion, splits}];
  const ledgerReads: string[] = [];
  page.on('request', request => {
    if (/\/rest\/v1\/(?:rpc\/money_entries_page|money_entries)(?:\?|$)/.test(request.url())) {
      ledgerReads.push(request.url() + (request.postData() ?? ''));
    }
  });
  const descriptionRead = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/rest/v1/money_entries'));
  await page.goto(`${live}#/money/spend`);
  const response = new URL((await descriptionRead).url());
  expect(response.searchParams.get('user_id')).toBe(`eq.${owner}`);
  expect(response.searchParams.get('id')).toContain(entry.id);
  const field = page.getByRole('searchbox', {name: 'Search entries'});
  const rent = page.getByRole('button', {name: /^Rent transfer/});
  const readsBeforeTyping = ledgerReads.length;
  await field.fill('deposit');
  await expect(rent).toBeVisible();
  await expect(rent).not.toContainText('January deposit');
  await field.fill('Apartment');
  await expect(rent).toBeVisible();
  await field.fill('unmatched private search');
  await expect(rent).toHaveCount(0);
  expect(ledgerReads).toHaveLength(readsBeforeTyping);
  expect(ledgerReads.join(' ')).not.toMatch(/deposit|apartment|unmatched/i);
  expect(page.url()).not.toMatch(/deposit|apartment|unmatched/i);

  await field.fill('deposit');
  await page.locator('.money-dense-entry').filter({has: rent}).getByRole('button', {name: 'Entry actions'}).click();
  await page.getByRole('menuitem', {name: 'Edit', exact: true}).click();
  const editor = page.getByRole('dialog', {name: 'Edit entry', exact: true});
  await editor.getByLabel('Merchant or item').fill('Rent payment');
  const note = editor.getByLabel('Note', {exact: true});
  await expect(note).toHaveValue('Apartment');
  await note.fill('Apartment 4B');
  await editor.getByLabel('Reason for replacement').fill('Correct merchant name');
  await editor.getByRole('button', {name: 'Replace', exact: true}).click();
  await expect.poll(() => writes[0]).toMatchObject({operation: 'replace', target: {id: entry.id},
    patch: {merchantText: 'Rent payment', noteText: 'January deposit', splits: [{...splits[0], noteText: 'Apartment 4B'}]}});
});

test('Entries refreshes a stale ledger window when returning to Money', async ({page}) => {
  const {payload, snapshot} = await start(page);
  const original = snapshot.entries.find(row => row.id === moneyId(24))!;
  const first = {...original, id: moneyId(2252), merchantText: 'First ledger read'};
  payload['rpc/money_entries_page'] = {items: [first], total: 1,
    totals: {debitMinor: -first.amountMinor, creditMinor: 0}, nextCursor: null};
  const main = page.locator('main.money-page[data-view="spend"]');
  await page.goto(`${live}#/money/spend`);
  await expect(main.getByText('First ledger read', {exact: true})).toBeVisible();

  await page.evaluate(() => { window.location.hash = '#/'; });
  await expect(main).toHaveCount(0);
  await page.clock.fastForward(35_000);

  const entry = {...original, id: moneyId(2253), merchantText: 'Second device chai'};
  snapshot.watermark = 'changed-in-another-session';
  payload['rpc/money_entries_page'] = {items: [entry, first], total: 2,
    totals: {debitMinor: -(entry.amountMinor + first.amountMinor), creditMinor: 0}, nextCursor: null};
  await page.evaluate(() => { window.location.hash = '#/money/spend'; });
  await expect(main.getByText('Second device chai', {exact: true})).toBeVisible();
});

test('Bills and Overview look past paid history and page through current commitments', async ({page}) => {
  const {owner, payload, snapshot} = await start(page);
  const historical: Obligation = { id: moneyId(1900), version: 2, label: 'Older bill', dueOn: '2026-10-01',
    amountMinor: 50_000, accountId: null, kind: 'bill', status: 'paid', autopay: false, seriesId: null, grade: 'reported' };
  const paidSeries = moneyId(1901);
  snapshot.series = [];
  payload.money_series = [{id: paidSeries, version: 1, label: 'Paid mobile plan', kind: 'expense', amount_minor: 25_000,
    cadence: 'monthly', next_on: '2026-11-29', status: 'active', account_id: null}];
  snapshot.obligations = Array.from({length: 50}, (_, index) => ({...historical, id: moneyId(1910 + index)}));
  const commitments: Obligation[] = [
    ...Array.from({length: 200}, (_, index) => ({...historical, id: moneyId(2000 + index), dueOn: '2026-11-29',
      seriesId: index === 0 ? paidSeries : null})),
    {...historical, id: moneyId(2200), version: 1, label: 'Water bill', dueOn: '2026-11-30', amountMinor: 15_000, status: 'scheduled'},
    {...historical, id: moneyId(2201), version: 1, label: 'Consulting income', dueOn: '2026-12-02', amountMinor: 90_000, status: 'scheduled', kind: 'income'},
  ];
  const cursors: string[] = [];
  await page.route(url => url.pathname.endsWith('/rest/v1/money_obligations'), route => {
    const query = new URL(route.request().url()).searchParams;
    expect(query.get('user_id')).toBe(`eq.${owner}`);
    expect(query.get('or')).toBe('(status.eq.scheduled,and(due_on.gte.2026-11-28,due_on.lte.2026-12-05))');
    expect(query.get('order')).toBe('id.asc');
    const after = query.get('id')?.slice(3) ?? '';
    cursors.push(after);
    return route.fulfill({json: commitments.filter(row => row.id > after).slice(0, Number(query.get('limit'))).map(row => ({
      id: row.id, version: row.version, label: row.label, due_on: row.dueOn, amount_minor: row.amountMinor,
      account_id: row.accountId, kind: row.kind, status: row.status, autopay: row.autopay, series_id: row.seriesId, grade: row.grade,
    }))});
  });
  await page.goto(`${live}#/money/bills`);
  await expect(page.getByRole('button', {name: /Water bill.*Due in 2 days/})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Mark paid', exact: true})).toBeEnabled();
  await expect(page.getByLabel('Next seven days', {exact: true})).toContainText('₹150');
  await expect(page.getByLabel('Next seven days', {exact: true})).toContainText('₹900');
  await expect(page.getByRole('button', {name: /^Paid mobile plan/})).toBeVisible();
  await page.getByRole('link', {name: 'Cash forecast', exact: true}).click();
  // OS-F10 Part J: the forecast is its own page below Money, and Needs you sits on Money home.
  await expect(page.getByRole('heading', {level: 1, name: 'Forecast', exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Back to Money', exact: true}).click();
  const needs = page.getByRole('region', {name: 'Needs you', exact: true});
  await expect(needs.getByRole('button', {name: /Water bill/})).toBeVisible();
  await expect(needs.getByRole('button', {name: /Paid mobile plan/})).toHaveCount(0);
  expect(cursors).toEqual(['', moneyId(2199)]);
});

test('Bills refreshes a payment that was saved after leaving Money', ({page}) => expectDeferredBillRefresh(page, false));

test('Bills refreshes a payment when returning after midnight', ({page}) => expectDeferredBillRefresh(page, true));

async function expectDeferredBillRefresh(page: Page, afterMidnight: boolean) {
  const {owner, payload, snapshot, writes} = await start(page);
  if (afterMidnight) await page.clock.setSystemTime(new Date('2026-11-28T23:59:40+05:30'));
  const bill: Obligation = {id: moneyId(2250), version: 1, label: 'Water bill', dueOn: '2026-11-29',
    amountMinor: 15_000, accountId: null, kind: 'bill', status: 'scheduled', autopay: false, seriesId: null, grade: 'reported'};
  snapshot.obligations = [bill];
  snapshot.series = [];
  payload.money_series = [];
  let billReads = 0;
  let releaseRefresh!: () => void;
  const refresh = new Promise<void>(resolve => { releaseRefresh = resolve; });
  await page.route(url => url.pathname.endsWith('/rest/v1/money_obligations'), async route => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('user_id')).toBe(`eq.${owner}`);
    billReads++;
    if (billReads > 1) {
      if (afterMidnight) expect(params.get('or')).toContain('due_on.gte.2026-11-29');
      await refresh;
    }
    return route.fulfill({json: [{id: bill.id, version: bill.version, label: bill.label, due_on: bill.dueOn,
      amount_minor: bill.amountMinor, account_id: bill.accountId, kind: bill.kind, status: bill.status,
      autopay: bill.autopay, series_id: bill.seriesId, grade: bill.grade}]});
  });
  await page.route(url => url.pathname.endsWith('/rest/v1/rpc/money_snapshot'), async route => {
    if (bill.status === 'paid') await refresh;
    return route.fulfill({json: snapshot});
  });
  await page.route(url => url.pathname.endsWith('/rest/v1/rpc/money_command'), route => {
    const command: MoneyCommand = route.request().postDataJSON().p;
    writes.push(command);
    bill.status = 'paid';
    bill.version = 2;
    return route.fulfill({json: {operationId: command.operationId, status: 'applied',
      changed: [{resource: 'money_obligations', id: bill.id, version: bill.version}], actionNo: 1, conflict: null}});
  });

  await page.goto(`${live}#/money/bills`);
  const markPaid = page.getByRole('button', {name: 'Mark paid', exact: true});
  const weeklyOut = page.getByRole('region', {name: 'Next seven days'}).locator('dd').last();
  await expect(markPaid).toBeEnabled();
  await expect(weeklyOut).toHaveText('−₹150');
  await expect.poll(() => billReads).toBe(1);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await markPaid.click();
  await expect(page.getByRole('region', {name: 'Pending Money changes'})).toBeVisible();
  await page.evaluate(() => { location.hash = '#/'; });
  await expect(page.getByRole('heading', {name: 'Bills & income'})).toHaveCount(0);

  await page.clock.runFor(5001);
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({resource: 'money_obligations', operation: 'mark_paid', expectedVersion: 1, target: {id: bill.id}});
  await expect.poll(async () => (await deviceRecords(page)).keys.filter(key => key.encrypted).length).toBe(0);
  expect(billReads).toBe(1);

  if (afterMidnight) await page.clock.setSystemTime(new Date('2026-11-29T00:00:03+05:30'));
  await page.evaluate(() => { location.hash = '#/money/bills'; });
  try {
    await expect.poll(() => billReads).toBe(2);
    await expect(page.getByRole('heading', {name: 'Bills & income'})).toBeVisible();
    await expect(markPaid).toHaveCount(0);
  } finally { releaseRefresh(); }
  await page.clock.resume();
  await expect(page.getByRole('button', {name: /Water bill.*Paid/})).toBeVisible();
  await expect(markPaid).toHaveCount(0);
  await expect(weeklyOut).toHaveText('₹0');
  expect(billReads).toBe(2);
  expect(writes).toHaveLength(1);
}

test('a live deletion stays hidden after its Undo window expires outside Money', async ({page}) => {
  const {snapshot, writes} = await start(page);
  const entry = snapshot.entries.find(row => row.id === moneyId(24))!;
  await page.goto(`${live}#/money/spend`);
  const row = page.locator('.money-dense-entry').filter({hasText: 'Chai'});
  await expect(row).toBeVisible();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await row.getByRole('button', {name: 'Entry actions'}).click();
  await page.getByRole('menuitem', {name: 'Delete', exact: true}).click();
  await expect(page.getByRole('region', {name: 'Pending Money changes'})).toContainText('Entry deletion saved');
  await page.evaluate(() => { location.hash = '#/'; });
  await expect(page.getByRole('searchbox', {name: 'Search entries'})).toHaveCount(0);

  await page.clock.runFor(5001);
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({resource: 'money_entries', operation: 'reverse', target: {id: entry.id}});
  await expect.poll(async () => (await deviceRecords(page)).keys.filter(key => key.encrypted).length).toBe(0);
  entry.status = 'reversed';

  await page.evaluate(() => { location.hash = '#/money/spend'; });
  await expect(page.getByRole('button', {name: /^Groceries/})).toBeVisible();
  await expect(row).toHaveCount(0);
});

test('Entries counts a restored live debit whose original is outside the ledger window', async ({page}) => {
  const {payload, snapshot} = await start(page);
  const original = {...snapshot.entries.find(row => row.id === moneyId(24))!, valueOn: '2025-01-15',
    status: 'reversed' as const, merchantText: 'Old cash spend'};
  const first = {...original, id: moneyId(2250), kind: 'reversal' as const, reversesEntryId: original.id,
    valueOn: '2026-11-28', merchantText: '', amountMinor: 12_000};
  const restored = {...first, id: moneyId(2251), status: 'posted' as const, reversesEntryId: first.id, amountMinor: -12_000};
  snapshot.entries = [first, restored];
  payload['rpc/money_entries_page'] = {items: snapshot.entries, nextCursor: null};
  payload['rpc/money_entry_read'] = {entry: original};
  const linkedEntry = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/rest/v1/rpc/money_entry_read'));
  await page.goto(`${live}#/money/spend`);
  expect((await linkedEntry).postDataJSON()).toEqual({p_id: original.id});
  const row = page.locator('.money-dense-entry').filter({hasText: 'Old cash spend'});
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Restored');
  await expect(page.getByRole('region', {name: 'Spending summary'})).toContainText('₹120 spent');
});

test('permanent account deletion removes the conflicted live journal and its keys while retaining another owner', async ({page}) => {
  const {owner, writes, payload} = await start(page, true);
  payload['rpc/life_security_overview'] = {stopped: false, sessions: [], connections: [], phones: []} satisfies SecuritySnapshot;
  payload['rpc/life_site_access_list'] = {sites: []} satisfies SiteAccessList;
  await page.route('**/functions/v1/account-delete', route => route.fulfill({json: {deleted: true}}));
  await page.route('**/auth/v1/logout**', route => route.fulfill({status: 204}));
  await page.goto(`${live}#/money/to-review`);
  await page.getByRole('button', {name: /Weekend reserve/}).click();
  await page.getByRole('dialog', {name: 'Weekend reserve', exact: true}).getByRole('button', {name: 'Approve', exact: true}).click();
  await expect(page.getByRole('region', {name: 'Pending Money changes'})).toBeVisible();
  await page.clock.runFor(5001);
  await expect(page.getByRole('region', {name: 'Pending Money changes'})).toContainText('needs a fresh review');
  expect(writes).toHaveLength(1);
  const before = await deviceRecords(page);
  expect(before.keys.filter(row => row.scope.startsWith(owner + ':'))).toHaveLength(2);
  expect(before.keys.filter(row => row.encrypted)).toHaveLength(1);
  const otherOwner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  await page.evaluate(async ({otherOwner, device}) => {
    const rootScope = `${otherOwner}:${device}`;
    const key = await crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const scope = `${rootScope}:pending:other-owner-intent`;
    const data = await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(scope)}, key,
      new TextEncoder().encode(JSON.stringify({scope: rootScope, message: 'Other owner private draft'})));
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('lemma-money-outbox', 1);
      open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('keys', 'readwrite');
      tx.objectStore('keys').put({scope: rootScope, key});
      tx.objectStore('keys').put({id: 'other-owner-intent', scope, iv, data});
      tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error);
    });
    db.close();
  }, {otherOwner, device});
  await page.goto(`${live}#/settings?section=data`);
  await page.getByRole('button', {name: 'Delete account', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: 'Delete your account?', exact: true});
  const acknowledgement = dialog.getByRole('checkbox', {name: 'I have a backup, or I chose not to keep one.', exact: true});
  await acknowledgement.focus();
  await acknowledgement.press('Space');
  await expect(acknowledgement).toBeChecked();
  await dialog.getByRole('textbox', {name: 'Type delete confirmation'}).fill('DELETE MY ACCOUNT');
  await dialog.getByRole('button', {name: 'Delete account permanently', exact: true}).click();
  await expect(page).toHaveURL(/#\/sign-in/);
  const after = await deviceRecords(page);
  expect(after.keys.filter(row => row.scope.startsWith(owner + ':'))).toEqual([]);
  expect(after.keys.filter(row => row.scope.startsWith(otherOwner + ':'))).toHaveLength(2);
  expect(after.entries).toEqual([]);
  await page.clock.runFor(10000);
  expect(writes).toHaveLength(1);
});

test('offline Log Undo after reconnect creates no ledger entry and leaves no queued capture', async ({page, context}) => {
  const {writes} = await start(page);
  await page.goto(`${live}#/money/log`);
  const sheet = page.getByRole('dialog', {name: 'Log money', exact: true});
  await expect(sheet).toBeVisible();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await context.setOffline(true);
  await sheet.getByLabel('Amount (₹)', {exact: true}).fill('42.25');
  await sheet.getByRole('button', {name: 'Save', exact: true}).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('region', {name: 'Pending Money changes'})).toContainText('Entry saved on this device');
  expect((await deviceRecords(page)).entries).toEqual([]);
  await context.setOffline(false);
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
  await expect(page.getByRole('region', {name: 'Pending Money changes'})).toHaveCount(0);
  await page.clock.runFor(10000);
  expect(writes).toEqual([]);
  const saved = await deviceRecords(page);
  expect(saved.entries).toEqual([]);
  expect(saved.keys.filter(row => row.encrypted)).toEqual([]);
});

for (const width of [390, 1180]) for (const theme of ['day', 'night'] as const) {
  test.describe(`OS-F6 categorisation editor ${width} ${theme}`, () => {
    test.use({viewport: {width, height: width === 390 ? 844 : 820}, colorScheme: theme === 'day' ? 'light' : 'dark'});
    test('renders the live category and split controls with their complete evidence', async ({page}, info) => {
      const {snapshot, payload, writes} = await start(page);
      await page.addInitScript(theme => localStorage.setItem('lemma.ui', JSON.stringify({mode: theme})), theme);
      const entry = snapshot.entries.find(row => row.kind === 'expense' && row.status === 'posted')!;
      entry.entryNo = 26; entry.classificationId = moneyId(1800); entry.classificationVersion = 4;
      const category = snapshot.categories.find(row => row.id === entry.categoryId) ?? snapshot.categories[0];
      const splits = [{categoryId: category.id, amountBaseMinor: -entry.amountMinor, noteText: 'Recorded canteen receipt', tags: ['campus']}];
      snapshot.proposals[0].kind = 'categorise';
      snapshot.proposals[0].snapshotHash = snapshot.watermark;
      snapshot.proposals[0].patch = {items: [{entryNo: 26, splits}]};
      payload.money_entries = [{id: entry.id, entry_no: 26, version: entry.version, status: 'posted', kind: 'expense', merchant_text: entry.merchantText}];
      payload.money_classifications = [{id: entry.classificationId, entry_id: entry.id, version: entry.classificationVersion, splits}];
      await page.goto(`${live}#/money/to-review`);
      await page.getByRole('button', {name: /Weekend reserve/}).click();
      await page.getByRole('dialog', {name: 'Weekend reserve', exact: true}).getByRole('button', {name: 'Edit', exact: true}).click();
      const editor = page.getByRole('dialog', {name: 'Edit entry classifications', exact: true});
      await expect(editor.getByRole('combobox', {name: 'Category', exact: true})).toBeVisible();
      await expect(editor.getByRole('textbox', {name: 'Amount (₹)', exact: true})).toHaveValue(String(-entry.amountMinor / 100));
      await expect(editor).toContainText('Recorded canteen receipt');
      await expect(editor).toContainText('campus');
      await expect(editor.getByRole('button', {name: 'Add split', exact: true})).toBeEnabled();
      await expect(editor.getByRole('button', {name: 'Save', exact: true})).toBeEnabled();
      const choice = editor.locator('.v8-checkbox');
      const control = await choice.boundingBox();
      const mark = await choice.locator('.v8-checkbox-mark').boundingBox();
      expect(control!.height).toBeGreaterThanOrEqual(48);
      expect(mark!.width).toBe(mark!.height);
      expect(mark!.width).toBeGreaterThan(0);
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const path = info.outputPath('money-categorisation-editor.png');
      await page.screenshot({path, scale: 'css', animations: 'disabled'});
      await info.attach('money-categorisation-editor', {path, contentType: 'image/png'});
      expect(writes).toEqual([]);
    });
  });
}
