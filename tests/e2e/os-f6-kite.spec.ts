import {expect, test} from '@playwright/test';
import {MONEY_PERSONA_AS_OF} from '../../src/data/money/persona';
import {moneyScreenFixture, planId} from '../fixtures/os-f6-money';
import {moneyNativeStandIn} from '../fixtures/os-f6-native';
import {setBetaTesting} from './helpers/beta';
import {liveTutorFixtureResponse, prepareLiveTutor} from './helpers/live-tutor';

// This exercises the native-only route with synthetic signed-in data. Its execution guards stay intact.
for (const viewport of [{width: 390, height: 844}, {width: 1180, height: 820}]) for (const mode of ['day', 'night'] as const) {
  test.describe(`OS-L54 Kite ${viewport.width}×${viewport.height} ${mode}`, () => {
    test.use({viewport, locale: 'en-IN', timezoneId: 'Asia/Kolkata', colorScheme: mode === 'day' ? 'light' : 'dark'});
    test('shows the existing verdict and Check price slot without submitting an order', async ({page}, info) => {
      await setBetaTesting(page);
      await page.clock.install({time: new Date(MONEY_PERSONA_AS_OF)});
      await page.addInitScript(moneyNativeStandIn);
      await page.addInitScript(mode => localStorage.setItem('lemma.ui', JSON.stringify({mode})), mode);
      const {payload} = await prepareLiveTutor(page, true, {id: '77777777-7777-4777-8777-777777777777'});
      const snapshot = moneyScreenFixture();
      snapshot.mode = 'live';
      snapshot.settings.blurAmounts = false;
      snapshot.payees = [{id: '77777777-7777-4777-8777-777777777778', version: 1, label: 'Corner shop', source: 'saved'}];
      snapshot.investPlans![0].legs = [{symbol: 'DEMOEQ', exchange: 'NSE', side: 'BUY', quantity: 2, priceMinor: 12_500}];
      payload['rpc/money_snapshot'] = snapshot;
      payload['rpc/money_execution_status'] = null;
      payload['rpc/home_review_outlook'] = {decks: [], due: 0, forecast: []};
      const mutations: string[] = [];
      await page.route('**/rest/v1/**', route => {
        const path = new URL(route.request().url()).pathname.split('/rest/v1/')[1];
        if (path === 'rpc/money_command' || path === 'rpc/money_invest_plan_decision') mutations.push(path);
        if (path === 'rpc/money_execution_status') return route.fulfill({json: null});
        return route.fulfill({json: liveTutorFixtureResponse(payload, path, route.request().headers().accept)});
      });
      await page.goto(`/lemma/?demo=0&flags=v6Shell,v7Shell,v8Look,money,moneyInvest,moneyExecute#/money/invest/plans/${planId}/basket`);
      const main = page.locator('main.money-page[data-view="invest-plan"]');
      await expect(main.getByRole('heading', {name: 'Kite basket', exact: true})).toBeVisible();
      await expect(main.locator('[data-money-check-price-slot="kite-basket"]')).toBeAttached();
      await expect(main.getByText('Wait', {exact: true}).first()).toBeVisible();
      await expect(main).toContainText('Check affordability and orders');
      await expect(main).toContainText('DEMOEQ');
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      const path = info.outputPath('money-kite-basket.png');
      await page.screenshot({path, scale: 'css', animations: 'disabled'});
      await info.attach('money-kite-basket', {path, contentType: 'image/png'});
      await main.getByRole('button', {name: 'Hide amounts', exact: true}).click();
      await expect(main).not.toContainText('₹250');
      expect(mutations).toEqual([]);
      const launches = await page.evaluate(() => (window as unknown as {__moneyNativeCalls: {plugin: string; method: string}[]})
        .__moneyNativeCalls.filter(call => call.method === 'moneyOpenUpi' || call.plugin === 'Browser' && call.method === 'open'));
      expect(launches).toEqual([]);
      await page.goto('/lemma/?demo=0&flags=v6Shell,v7Shell,v8Look,money,moneyInvest,moneyExecute,-moneyWorkspace#/money');
      await page.getByRole('button', {name: 'Money options', exact: true}).click();
      await page.getByRole('menuitem', {name: 'Saved payees', exact: true}).click();
      await expect(page).toHaveURL(url => url.hash === '#/money/payees');
      await expect(page.locator('main.money-page')).toContainText('Corner shop');
    });
  });
}

test('OS-F6 live approval survives reload with encrypted intent and one original operation', async ({page}) => {
  await setBetaTesting(page);
  await page.clock.install({time: new Date(MONEY_PERSONA_AS_OF)});
  const {payload} = await prepareLiveTutor(page, true, {id: '77777777-7777-4777-8777-777777777777'});
  const snapshot = moneyScreenFixture();
  snapshot.mode = 'live'; snapshot.settings.blurAmounts = false;
  snapshot.proposals[0].kind = 'rule';
  snapshot.proposals[0].patch = {label: 'Private cap', kind: 'purchase_cap', limitMinor: 67890, effect: 'block'};
  payload['rpc/money_snapshot'] = snapshot;
  payload['rpc/home_review_outlook'] = {decks: [], due: 0, forecast: []};
  const writes: {operationId: string; operation: string}[] = [];
  await page.route('**/rest/v1/**', async route => {
    const path = new URL(route.request().url()).pathname.split('/rest/v1/')[1];
    if (path === 'rpc/money_command') {
      const command = route.request().postDataJSON().p;
      writes.push(command);
      snapshot.proposals[0].status = 'accepted'; snapshot.proposals[0].version = 2;
      return route.fulfill({json: {operationId: command.operationId, status: 'applied', changed: [{resource: 'money_proposals', id: command.target.id, version: 2}], actionNo: 1, conflict: null}});
    }
    return route.fulfill({json: liveTutorFixtureResponse(payload, path, route.request().headers().accept)});
  });
  await page.goto('/lemma/?demo=0&flags=v6Shell,v7Shell,v8Look,money,moneyChat#/money/to-review');
  await page.getByRole('button', {name: /Weekend reserve/}).click();
  const sheet = page.getByRole('dialog', {name: 'Weekend reserve', exact: true});
  await sheet.getByRole('button', {name: 'Approve', exact: true}).click();
  await expect(page.getByRole('region', {name: 'Pending Money changes'})).toBeVisible();
  const sealed = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('lemma-money-outbox', 1); open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error);
    });
    const rows = await new Promise<{scope: string; data?: ArrayBuffer; key?: CryptoKey}[]>((resolve, reject) => {
      const request = db.transaction('keys').objectStore('keys').getAll(); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    db.close();
    return rows.filter(row => row.data).map(row => ({encrypted: row.data instanceof ArrayBuffer,
      extractable: rows.find(root => row.scope.startsWith(`${root.scope}:pending:`))?.key?.extractable, plaintext: JSON.stringify(row)}));
  });
  expect(sealed).toHaveLength(1);
  expect(sealed[0]).toMatchObject({encrypted: true, extractable: false});
  expect(sealed[0].plaintext).not.toMatch(/Private cap|67890|purchase_cap/);
  expect(writes).toHaveLength(0);
  await page.reload();
  await expect.poll(() => writes.length, {timeout: 12000}).toBe(1);
  expect(writes[0].operation).toBe('approve');
  await expect(page.getByRole('region', {name: 'Pending Money changes'})).toHaveCount(0);
});
