import {expect, test, type Page} from '@playwright/test';
import {auditScreen} from './helpers/v8-screen-audit';
import {setBetaTesting} from './helpers/beta';
import {decisionId, demoMoneyStorage, moneyScreenFixture, moneyScreenGroups, planId} from '../fixtures/os-f6-money';
import {moneyNativeStandIn} from '../fixtures/os-f6-native';
import {MONEY_PERSONA_AS_OF, moneyId} from '../../src/data/money/persona';
import {brokenScreen} from '../fixtures/os-l58-broken-screen';
import {readerFixture} from './reader/fixture';
import {oauthCaptureFixture} from './helpers/os-l56';
import {liveTutorFixtureResponse, prepareLiveTutor} from './helpers/live-tutor';

const flags = 'v6Shell,v7Shell,v8Look,osNav,money,moneyChat,moneyInvest,moneySupplies,reader,life,padLocal,-universalSearch';
test.setTimeout(65_000);
const readyTimeout = 15_000;
const phone = {width: 390, height: 844};
const wide = {width: 1180, height: 820};
const emptyReport = {targets: [], dock: [], scaffolding: [], accessibility: []};

type Scene = {route?: string; name: string; path: string; final?: string; ready?: string; reference?: string;
  setup?: (page: Page) => Promise<void>; prepare?: (page: Page) => Promise<void>; demo?: string; flags?: string; frozen?: boolean};
const readBook = '/read/88888888-8888-4888-8888-000000000001';
async function prepareReader(page: Page) {
  const fixture = await readerFixture();
  fixture.example.title = 'Applications';
  await fixture.install(page);
}

const handoff = moneyId(942);
async function prepareNativeMoney(page: Page) {
  await page.addInitScript(moneyNativeStandIn);
  const {payload} = await prepareLiveTutor(page, true, {id: '77777777-7777-4777-8777-777777777777'});
  const snapshot = moneyScreenFixture();
  snapshot.mode = 'live';
  snapshot.payees = [{id: moneyId(941), version: 1, label: 'Corner shop', source: 'saved'}];
  snapshot.settings.blurAmounts = false;
  snapshot.investPlans![0].legs = [{symbol: 'DEMOEQ', exchange: 'NSE', side: 'BUY', quantity: 2, priceMinor: 12_500}];
  snapshot.executions = [{id: handoff, version: 1, channel: 'manual', status: 'reconciled',
    title: 'Corner shop', amountMinor: 42_500, createdAt: MONEY_PERSONA_AS_OF}];
  Object.assign(payload, {
    'rpc/money_snapshot': snapshot, 'rpc/money_execution_status': null,
    'rpc/money_execution_history': snapshot.executions, 'rpc/home_review_outlook': {decks: [], due: 0, forecast: []},
  });
  await page.route('**/rest/v1/**', route => {
    const path = new URL(route.request().url()).pathname.split('/rest/v1/')[1];
    if (route.request().method() !== 'GET' && /^rpc\/money_(?:command|invest_plan_decision|try_handoff)/.test(path)) {
      throw new Error('An audit view must not execute a Money command');
    }
    return route.fulfill({json: liveTutorFixtureResponse(payload, path, route.request().headers().accept)});
  });
}

const scenes: Scene[] = [
  {route: '/', name: 'today', path: '/', frozen: true},
  {route: '/focus', name: 'focus', path: '/focus', frozen: true},
  {route: '/atlas', name: 'atlas', path: '/atlas', frozen: true},
  {name: 'atlas-list', path: '/atlas?view=list'},
  {route: '/calendar', name: 'calendar-day', path: '/calendar?view=day', frozen: true},
  {name: 'calendar-week', path: '/calendar?view=week'},
  {name: 'calendar-month', path: '/calendar?view=month'},
  {name: 'calendar-agenda', path: '/calendar?view=agenda'},
  {route: '/p/:slug', name: 'path-map', path: '/p/real-analysis', frozen: true},
  {route: '/review/run', name: 'review-round', path: '/review', final: '/review/run',
    prepare: async page => {await page.getByRole('button', {name: /^(Start review|Resume)/}).first().click();}, frozen: true},
  {route: '/projects', name: 'paths', path: '/projects'},
  {route: '/projects/new', name: 'new-path', path: '/projects/new', ready: 'dialog[open]'},
  {route: '/p/:slug/cp/:code', name: 'checkpoint', path: '/p/real-analysis/cp/CP4'},
  {route: '/s/:slug/:n', name: 'study-session', path: '/s/real-analysis/7'},
  {route: '/proposals', name: 'inbox', path: '/proposals'},
  {route: '/proposals/:id', name: 'plan-proposal', path: '/proposals/proposal-6', ready: '.v7-planp'},
  {route: '/review', name: 'review-hub', path: '/review'},
  {route: '/review/done', name: 'review-done', path: '/review/done'},
  {route: '/cards', name: 'cards', path: '/cards'},
  {route: '/cards/:no', name: 'card', path: '/cards/1'},
  {route: '/insights', name: 'progress', path: '/insights'},
  {route: '/settings', name: 'settings', path: '/settings', reference: 'settings'},
  {name: 'settings-appearance', path: '/settings?section=appearance', reference: 'settings-appearance'},
  {name: 'settings-reminders', path: '/settings?section=reminders', reference: 'settings-reminders'},
  ...['planning', 'study', 'subjects', 'tutor', 'advanced', 'data', 'integrations', 'security'].map(section => ({
    name: `settings-${section}`, path: `/settings?section=${section}`, reference: `settings-${section}`,
  })),
  {route: '/connections', name: 'connections', path: '/connections', final: '/settings', reference: 'connections'},
  {route: '/sign-in', name: 'sign-in', path: '/sign-in'},
  {route: '/kit', name: 'component-kit', path: '/kit'},
  {route: '/life', name: 'life', path: '/life', reference: 'life'},
  {route: '/life/activity', name: 'life-activity', path: '/life/activity', final: '/life', reference: 'life-activity'},
  {route: '/life/mail', name: 'life-mail', path: '/life/mail', reference: 'life-mail'},
  {route: '/life/money', name: 'life-money', path: '/life/money', reference: 'life-money'},
  {route: '/life/browser', name: 'life-browser', path: '/life/browser', final: '/browser', reference: 'life-browser'},
  {route: '/life/weekly', name: 'life-weekly', path: '/life/weekly', reference: 'life-weekly'},
  {route: '/life/web', name: 'life-web', path: '/life/web', reference: 'life-web'},
  {route: '/life/memory', name: 'life-memory', path: '/life/memory', reference: 'life-memory'},
  {name: 'memory-suggestion-menu', path: '/life/memory', ready: 'dialog[open]', reference: 'life-memory-edit',
    prepare: async page => {await page.getByRole('button', {name: 'Actions for Prefers lecture series'}).click();}},
  {route: '/more', name: 'more', path: '/more', reference: 'navigation-after'},
  {route: '/browser', name: 'browser', path: '/browser', reference: 'life-browser'},
  {route: '/more/notebook', name: 'notebook', path: '/more/notebook'},
  {route: '/more/availability/:feature', name: 'availability', path: '/more/availability/reader', flags: '-reader'},
  {route: '/insights/life', name: 'life-progress', path: '/insights/life', reference: 'life-progress'},
  {route: '/read', name: 'reader-library', path: '/read', reference: 'reader-empty'},
  {route: '/read/:book/:section?', name: 'reader-item', path: readBook + '/sec:winding',
    ready: '.reader-v8 .reader-section-heading', reference: 'reader-reading', demo: '0', setup: prepareReader},
  {route: '/read/:book/:section/ask', name: 'reader-ask-link', path: readBook + '/sec:winding/ask',
    final: readBook + '/sec:winding', ready: 'dialog[open]', reference: 'reader-ask', demo: '0', setup: prepareReader},
  {route: '/read/:book/:section/ask-reply', name: 'reader-answer-link', path: readBook + '/sec:winding/ask-reply',
    final: readBook + '/sec:winding', ready: 'dialog[open]', reference: 'reader-ask-reply', demo: '0', setup: prepareReader},
  {name: 'reader-unavailable', path: '/read/unavailable', ready: '.reader-frame .reader-empty'},
  {route: '/tasks', name: 'tasks', path: '/tasks'},
  {route: '/week', name: 'week', path: '/week'},
  {route: '/today/close', name: 'close-day', path: '/today/close'},
  {route: '/log', name: 'time-log', path: '/log'},
  {route: '/practice', name: 'practice', path: '/practice'},
  {route: '/p/:slug/tutor', name: 'path-tutor', path: '/p/real-analysis/tutor', final: '/p/real-analysis/cp/CP4/tutor'},
  {route: '/p/:slug/cp/:code/tutor', name: 'checkpoint-tutor', path: '/p/real-analysis/cp/CP4/tutor'},
  {route: '/welcome', name: 'welcome', path: '/welcome', demo: 'first-use'},
  {route: '*', name: 'not-found', path: '/unknown-address', reference: 'not-found'},
  {route: '/pad/:checkpointId?', name: 'pad', path: '/pad?path=real-analysis&checkpoint=CP4'},
  {route: '/money/*', name: 'money-overview', path: '/money', ready: '[data-view="overview"]', reference: 'money-overview'},
  {name: 'money-to-review', path: '/money/to-review', ready: '[data-view="review"]', reference: 'money-review'},
  {name: 'money-log', path: '/money/log', ready: 'dialog[open]', reference: 'money-log'},
  {name: 'money-old-forecast', path: '/money/spend/forecast', final: '/money', ready: '[data-view="overview"]', reference: 'money-overview'},
  ...Object.values(moneyScreenGroups).flat().map(([name, path, view]) => ({
    name, path, ready: `[data-view="${view}"]`, reference: name === 'money-statement' ? 'money-import' : name,
  })),
  ...([
    ['money-executions', '/money/executions', 'execution'],
    ['money-execution', '/money/executions/' + handoff, 'execution'],
    ['money-payees', '/money/payees', 'payees'],
    ['money-payment', '/money/d/' + decisionId + '/pay', 'decision'],
    ['money-kite-basket', '/money/invest/plans/' + planId + '/basket', 'invest-plan'],
  ] as const).map(([name, path, view]) => ({
    name, path, ready: `[data-view="${view}"]`, reference: name, demo: '0', flags: 'moneyExecute', setup: prepareNativeMoney,
  })),
];

const url = (path: string, mode: string, demo = '1', overrides?: string) =>
  `/lemma/?demo=${demo}&flags=${overrides ? flags + ',' + overrides : flags}&mode=${mode}#${path}`;

async function openScene(page: Page, scene: Scene, mode: string) {
  await page.goto(url(scene.path, mode, scene.demo, scene.flags), {waitUntil: 'domcontentloaded'});
  await expect(page.locator('html')).toHaveAttribute('data-v8', '', {timeout: readyTimeout});
  await expect(page.locator('html')).toHaveAttribute('data-appearance-mode', mode);
  if (scene.prepare) {
    await scene.prepare(page);
  }
  const destination = scene.final ?? scene.path.split('?')[0];
  await expect.poll(() => decodeURIComponent(new URL(page.url()).hash.slice(1).split('?')[0]),
    {timeout: readyTimeout}).toBe(destination);
  await expect(page.locator(scene.ready ?? '#main-content').first()).toBeVisible({timeout: readyTimeout});
  const loading = scene.route === '/kit' ? '.lemma-route-skeleton, .lemma-splash' :
    '.lemma-route-skeleton, .v8-skeleton, .v7-skeleton, .lemma-splash';
  await expect(page.locator(`:is(${loading}):visible`)).toHaveCount(0, {timeout: readyTimeout});
  await page.evaluate(() => document.fonts.ready);
}

test('the audit covers the live router table and names only the six golden layouts', async ({page}) => {
  await page.goto(url('/', 'day'));
  await expect.poll(() => page.evaluate(() => Reflect.get(window, '__lemmaAuditRoutes') ?? []), {timeout: readyTimeout}).toEqual(
    expect.arrayContaining(scenes.flatMap(scene => scene.route ? [scene.route] : [])));
  const routes = await page.evaluate(() => Reflect.get(window, '__lemmaAuditRoutes') as string[]);
  expect(routes.toSorted()).toEqual(scenes.flatMap(scene => scene.route ? [scene.route] : []).sort());
  expect(scenes.filter(scene => scene.frozen).map(scene => scene.name).sort()).toEqual(
    ['atlas', 'calendar-day', 'focus', 'path-map', 'review-round', 'today']);
});

test('a deliberately broken page fails each part of the audit', async ({page}) => {
  await page.setViewportSize(phone);
  await page.setContent(brokenScreen);
  const report = await auditScreen(page);
  expect(report.targets).toEqual(['button (16.0 × 16.0)']);
  expect(report.dock).toEqual(['button "Last action"']);
  expect(report.scaffolding).toEqual(['Sample preview fixture example']);
  expect(report.accessibility.map(issue => issue.id)).toContain('button-name');
});

for (const mode of ['day', 'night'] as const) {
  test.describe(mode, () => {
    test.use({viewport: phone, colorScheme: mode === 'day' ? 'light' : 'dark', serviceWorkers: 'block', hasTouch: true});
    test.beforeEach(async ({page}) => {
      await setBetaTesting(page, false);
      await page.clock.setFixedTime(new Date(MONEY_PERSONA_AS_OF));
      await page.addInitScript(({storage, snapshot}) => {
        if (!sessionStorage.getItem(storage)) sessionStorage.setItem(storage, JSON.stringify({state: snapshot}));
      }, {storage: demoMoneyStorage, snapshot: moneyScreenFixture()});
    });

    for (const scene of scenes.filter(scene => !scene.frozen)) {
      test(`OS-L58 ${scene.name}`, async ({page}, info) => {
        if (scene.reference) info.annotations.push({type: 'v8-reference',
          description: `assets-v9/plan/v9/v8-reference/screens/${scene.reference}-phone-${mode}.png`});
        await scene.setup?.(page);
        await openScene(page, scene, mode);
        await info.attach(`${scene.name}-390x844-${mode}.png`, {body: await page.screenshot({animations: 'disabled', scale: 'css'}), contentType: 'image/png'});
        expect.soft(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(phone.width);
        // The kit is test-build-only and intentionally displays component fixtures.
        const report = await auditScreen(page, {checkCopy: scene.route !== '/kit'});
        expect.soft(report).toEqual(emptyReport);
        await page.setViewportSize(wide);
        await page.evaluate(() => {
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          window.scrollTo({top: 0, behavior: 'instant'});
        });
        await expect(page.locator(scene.ready ?? '#main-content').first()).toBeVisible({timeout: readyTimeout});
        expect.soft(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(wide.width);
        await info.attach(`${scene.name}-1180x820-${mode}.png`, {body: await page.screenshot({animations: 'disabled', scale: 'css'}), contentType: 'image/png'});
      });
    }

    test('OS-L58 standalone consent', async ({page}, info) => {
      info.annotations.push({type: 'v8-reference',
        description: `assets-v9/plan/v9/v8-reference/screens/oauth-consent-phone-${mode}.png`});
      await oauthCaptureFixture(page, mode, false);
      await info.attach(`oauth-consent-390x844-${mode}.png`, {body: await page.screenshot({scale: 'css'}), contentType: 'image/png'});
      expect(await auditScreen(page)).toEqual(emptyReport);
      await page.setViewportSize(wide);
      await info.attach(`oauth-consent-1180x820-${mode}.png`, {body: await page.screenshot({scale: 'css'}), contentType: 'image/png'});
    });
  });
}
