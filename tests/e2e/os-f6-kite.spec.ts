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
      await page.clock.setFixedTime(new Date(MONEY_PERSONA_AS_OF));
      await page.addInitScript(moneyNativeStandIn);
      await page.addInitScript(mode => localStorage.setItem('lemma.ui', JSON.stringify({mode})), mode);
      const {payload} = await prepareLiveTutor(page, true, {id: '77777777-7777-4777-8777-777777777777'});
      const snapshot = moneyScreenFixture();
      snapshot.mode = 'live';
      snapshot.settings.blurAmounts = false;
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
    });
  });
}
