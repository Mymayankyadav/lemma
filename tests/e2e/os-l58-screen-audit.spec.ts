import {expect, test, type Locator, type Page, type TestInfo} from '@playwright/test';
import {auditScreen} from './helpers/v8-screen-audit';
import {setBetaTesting} from './helpers/beta';
import {decisionId, demoMoneyStorage, moneyScreenFixture, moneyScreenGroups, planId} from '../fixtures/os-f6-money';
import {moneyNativeStandIn} from '../fixtures/os-f6-native';
import {MONEY_PERSONA_AS_OF, moneyId} from '../../src/data/money/persona';
import {brokenScreen} from '../fixtures/os-l58-broken-screen';
import {readerFixture} from './reader/fixture';
import {oauthCaptureFixture} from './helpers/os-l56';
import {liveTutorFixtureResponse, prepareLiveTutor} from './helpers/live-tutor';
import {bookTitle, preparePathSources, sourcePath} from './helpers/os-l58-sources';

const flags = 'v6Shell,v7Shell,v8Look,osNav,money,moneyChat,moneyInvest,moneySupplies,moneyAdvanced,reader,life,lifeBriefing,lifeCapture,captureMenu,padLocal';
test.setTimeout(65_000);
const readyTimeout = 15_000;
const phone = {width: 390, height: 844};
const wide = {width: 1180, height: 820};
const emptyReport = {targets: [], dock: [], scaffolding: [], accessibility: []};
const referenceScreens = 'https://github.com/Mymayankyadav/lemma-control/blob/assets-v9/plan/v9/v8-reference/screens';
const browserDesignSpec = 'https://github.com/Mymayankyadav/lemma-control/blob/main/plan/v9/03-browser-chrome-parity.md#11-wide-screens-and-the-website';
const consentReference = 'oauth-consent-ready';

type Scene = {route?: string; name: string; path: string; final?: string; ready?: string; reference?: string;
  designSpec?: string;
  setup?: (page: Page) => Promise<unknown>; prepare?: (page: Page) => Promise<void>; prepareWide?: (page: Page) => Promise<void>;
  captureReady?: (page: Page) => Promise<void>;
  demo?: string; flags?: string; frozen?: boolean};
const padBackup = {
  format: 'lemma-pad', version: 1, notes: {text: 'Imported compactness proof', start: 0, end: 0, direction: 'none'},
  ink: {width: 640, height: 400, strokes: [[{x: 12, y: 14}]]},
};
const readBook = '/read/88888888-8888-4888-8888-000000000001';
const loadedReaderSection = '.reader-v8 .reader-section[data-reader-passage="original"]';
const loadedReaderSheet = `body:has(${loadedReaderSection}) dialog[open]`;
async function prepareReader(page: Page) {
  const fixture = await readerFixture();
  fixture.example.title = 'Applications';
  await fixture.install(page);
}

async function prepareSyncedBrowser(page: Page) {
  const {payload} = await prepareLiveTutor(page, true, {id: '77777777-7777-4777-8777-777777777777'});
  payload['rpc/money_home_summary'] = payload['rpc/home_summary'];
  const records = [...Array.from({length: 30}, (_, index) => ({id: `notes-${index}`, task: `Read notes ${index + 1}`,
    state: 'ended', started_at: MONEY_PERSONA_AS_OF})), {id: 'old-algebra', task: 'Find algebra references',
    state: 'ended', started_at: '2026-06-05T12:00:00Z'}];
  await page.route('**/rest/v1/**', request => {
    const url = new URL(request.request().url()), path = url.pathname.split('/rest/v1/')[1];
    if (path === 'life_browser_sessions' && url.searchParams.has('mode')) {
      const filter = url.searchParams.get('task');
      const rows = filter === 'ilike.%algebra%' ? records.slice(-1) : records.slice(0, 30);
      return request.fulfill({json: rows});
    }
    return request.fulfill({json: liveTutorFixtureResponse(payload, path, request.request().headers().accept)});
  });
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
  const purchase = snapshot.decisions.find(decision => decision.id === decisionId)!;
  purchase.status = 'chosen';
  purchase.chosenKey = 'buy';
  snapshot.executions = [{id: handoff, version: 1, channel: 'manual', status: 'reconciled',
    title: 'Corner shop', amountMinor: 42_500, createdAt: MONEY_PERSONA_AS_OF}];
  Object.assign(payload, {
    'rpc/money_snapshot': snapshot,
    'rpc/money_execution_history': snapshot.executions, 'rpc/home_review_outlook': {decks: [], due: 0, forecast: []},
  });
  await page.route('**/rest/v1/**', route => {
    const path = new URL(route.request().url()).pathname.split('/rest/v1/')[1];
    if (route.request().method() !== 'GET' && /^rpc\/money_(?:command|invest_plan_decision|try_handoff)/.test(path)) {
      throw new Error('An audit view must not execute a Money command');
    }
    if (path === 'rpc/money_execution_status') return route.fulfill({json: null});
    return route.fulfill({json: liveTutorFixtureResponse(payload, path, route.request().headers().accept)});
  });
}

const sourceReader = (page: Page) => page.getByRole('dialog', {name: 'Source reader', exact: true});
const sourceEditor = (page: Page) => sourceReader(page).getByRole('textbox', {name: 'Edit page transcription'});
const checkedSourcePage = (page: Page) => sourceReader(page).getByText('Page 1 of 342 · Checked', {exact: true});
const welcomeBar = (page: Page) => page.locator('main.v7-welcome .v8-app-bar');
const draftText = '## Compactness and separation\n\nAn open cover of $K$ admits a finite subcover.';

async function expectTaskBar(bar: Locator, title: string) {
  await expect(bar.getByRole('heading', {name: title, exact: true})).toBeVisible({timeout: readyTimeout});
  await expect.poll(async () => (await bar.boundingBox())?.height).toBe(56);
}

async function openPathSourceReader(page: Page) {
  await page.getByRole('button', {name: 'Manage sources', exact: true}).click();
  await page.getByRole('dialog', {name: 'Manage sources', exact: true})
    .getByRole('button', {name: new RegExp(`^${bookTitle}`)}).click();
}

async function expectCheckedSource(page: Page) {
  const notice = sourceReader(page).locator('.v8-snackbar');
  const undo = notice.getByRole('button', {name: 'Undo', exact: true});
  // Focus uses the existing accessible pause, preserving the brief state through axe and both captures.
  await undo.focus();
  await expectTaskBar(sourceReader(page).locator('.v7-sheet-header'), 'Source reader');
  await expect(checkedSourcePage(page)).toBeVisible();
  await expect(undo).toBeVisible();
  await expect(notice.getByRole('button', {name: 'Open in Study', exact: true})).toBeVisible();
}

async function expectSourceEditor(page: Page) {
  await expectTaskBar(sourceReader(page).locator('.v7-sheet-header'), 'Source reader');
  await expect(sourceEditor(page)).toBeVisible();
  await expect(sourceEditor(page)).toHaveValue(draftText);
  await expect(sourceReader(page).getByRole('checkbox', {name: 'I checked this text against the source.'})).not.toBeChecked();
  await expect(sourceReader(page).getByRole('button', {name: 'Save page', exact: true})).toBeDisabled();
  await expect(page.getByRole('img', {name: 'Original scan, page 1'})).toBeVisible({timeout: readyTimeout});
}

async function expectPaymentForm(page: Page) {
  const main = page.locator('main[data-view="decision"]');
  await expect(main.getByLabel('Saved payee', {exact: true})).toBeVisible({timeout: readyTimeout});
  await expect(main.getByRole('button', {name: 'Prepare payment', exact: true})).toBeEnabled();
}

async function expectBasketControls(page: Page) {
  await expect(page.getByRole('region', {name: 'Basket items', exact: true})).toContainText('DEMOEQ');
  await expect(page.getByRole('button', {name: 'Check affordability and orders', exact: true})).toBeEnabled({timeout: readyTimeout});
}

const scenes: Scene[] = [
  {route: '/', name: 'today', path: '/', frozen: true},
  {route: '/study', name: 'study', path: '/study'},
  {route: '/focus', name: 'focus', path: '/focus', frozen: true},
  {route: '/atlas', name: 'atlas', path: '/atlas', frozen: true},
  {name: 'atlas-list', path: '/atlas?view=list', ready: '.v7-atlas-list'},
  {name: 'atlas-dense-list', path: '/atlas', ready: '.v7-atlas-list', demo: 'stress'},
  {name: 'atlas-empty', path: '/atlas', ready: '.v7-atlas[data-view="empty"]', demo: 'first-use'},
  {name: 'atlas-list-actions', path: '/atlas?view=list', ready: '.v7-atlas-sheet[data-expanded="true"]',
    prepare: async page => {
      await page.getByRole('region', {name: 'Concept list', exact: true}).getByRole('button').first().click();
      const expand = page.getByRole('button', {name: 'Show neighbours and actions'});
      if (await expand.isVisible()) await expand.click({timeout: readyTimeout});
      await expect(page.getByRole('button', {name: 'Edit concept', exact: true})).toBeVisible();
    }},
  {route: '/calendar', name: 'calendar-day', path: '/calendar?view=day', frozen: true},
  {name: 'calendar-week', path: '/calendar?view=week'},
  {name: 'calendar-month', path: '/calendar?view=month'},
  {name: 'calendar-agenda', path: '/calendar?view=agenda'},
  {route: '/p/:slug', name: 'path-map', path: '/p/real-analysis', frozen: true},
  ...['sources', 'sessions', 'cards'].map(tab => ({name: `path-${tab}`, path: `/p/real-analysis?tab=${tab}`, ready: `[data-path-view="${tab}"]`})),
  {name: 'path-sessions-empty', path: '/p/real-analysis?tab=sessions', demo: '0', setup: preparePathSources,
    ready: '[role="tabpanel"][aria-label="Sessions"] a[href="#/p/real-analysis/tutor"]'},
  {name: 'path-exam', path: '/p/linear-algebra?tab=exam', ready: '[data-path-view="exam"]', flags: 'examMode'},
  {name: 'source-manager', path: sourcePath, demo: '0', setup: preparePathSources, reference: 'source-manager',
    ready: 'dialog .v8-source-record',
    prepare: async page => {
      await page.getByRole('button', {name: 'Manage sources', exact: true}).click();
      await expect(page.getByText('At least 321 KB of 1 GB', {exact: true})).toBeVisible({timeout: readyTimeout});
    }},
  {name: 'source-reader', path: sourcePath, demo: '0', setup: preparePathSources, reference: 'source-reader',
    ready: 'dialog .v8-source-page-text .katex-display',
    prepare: openPathSourceReader, prepareWide: async page => {
      await page.getByRole('button', {name: 'Show scan'}).click();
      const scan = page.getByRole('img', {name: 'Original scan, page 1'});
      await expect(scan).toBeVisible({timeout: readyTimeout});
      const transcript = page.getByRole('heading', {name: 'Compactness and separation'});
      expect((await transcript.boundingBox())!.x).toBeGreaterThan((await scan.boundingBox())!.x);
    }},
  {name: 'source-reader-checked', path: sourcePath, demo: '0', setup: preparePathSources, reference: 'source-checked',
    captureReady: expectCheckedSource,
    ready: 'dialog .v8-source-page-text',
    prepare: async page => {
      await openPathSourceReader(page);
      const reader = sourceReader(page);
      await reader.getByRole('button', {name: 'Mark checked', exact: true}).click();
      await expectCheckedSource(page);
      await expect(reader.getByRole('button', {name: 'Mark checked', exact: true})).toHaveCount(0);
      await reader.locator('.v8-source-reader-scroll').evaluate(element => element.scrollTo({top: 0}));
    }, prepareWide: expectCheckedSource},
  {name: 'source-reader-editing', path: sourcePath, demo: '0', setup: preparePathSources, reference: 'source-edit',
    ready: 'dialog textarea[aria-label="Edit page transcription"]',
    prepare: async page => {
      await openPathSourceReader(page);
      await sourceReader(page).getByRole('button', {name: 'Edit page', exact: true}).click();
      await sourceEditor(page).fill(draftText);
      await expectSourceEditor(page);
      await expect(sourceReader(page).getByText('Tick the box to save.', {exact: true})).toBeVisible();
      await sourceReader(page).locator('.v8-source-reader-scroll').evaluate(element => element.scrollTo({top: 0}));
    }, prepareWide: expectSourceEditor},
  {name: 'source-reader-demo', path: sourcePath, ready: 'dialog .v8-source-page-label',
    prepare: async page => {
      const source = page.getByRole('button', {name: /Principles of Mathematical Analysis|^rudin/}).first();
      await expect(source).toContainText('0 of 342 pages transcribed', {timeout: readyTimeout});
      await expect(source.locator('..').getByText('1 to check', {exact: true})).toHaveCount(0);
      await source.click();
      await expect(page.getByRole('dialog', {name: 'Source reader'}).getByRole('heading', {name: bookTitle})).toBeVisible();
      await expect(page.getByText('This page has not been transcribed yet.')).toBeVisible();
      await expect(page.getByRole('dialog', {name: 'Source reader'}).getByText('0 of 342 pages')).toBeVisible();
      await expect(page.getByRole('button', {name: 'Download as .md'})).toHaveCount(0);
    }},
  {name: 'path-source-edit', path: '/p/real-analysis?tab=sources', ready: 'dialog [aria-label="Rendered maths"]',
    prepare: async page => {
      await page.getByRole('button', {name: 'Manage sources'}).click();
      await page.getByRole('button', {name: /^Actions for /}).first().click();
      await page.getByRole('menuitem', {name: 'Edit', exact: true}).click();
      await page.getByRole('textbox', {name: 'Source title'}).fill('Uniform convergence on $[0,1]$');
    }},
  {route: '/review/run', name: 'review-round', path: '/review', final: '/review/run',
    prepare: async page => {await page.getByRole('button', {name: /^(Start review|Resume)/}).first().click();}, frozen: true},
  {route: '/projects', name: 'paths', path: '/projects', ready: '.v7-paths-card'},
  {route: '/projects/new', name: 'new-path', path: '/projects/new', ready: 'dialog[open]'},
  {route: '/p/:slug/cp/:code', name: 'checkpoint', path: '/p/real-analysis/cp/CP4'},
  {route: '/s/:slug/:n', name: 'study-session', path: '/s/real-analysis/7'},
  {route: '/proposals', name: 'inbox', path: '/proposals', ready: '.v7-inbox-stack'},
  {name: 'inbox-list', path: '/proposals?view=list', ready: '[role="tabpanel"][aria-label="Cards"] input[aria-label="Search proposals"]'},
  {name: 'inbox-plans', path: '/proposals?tab=plan', ready: '[role="tabpanel"][aria-label="Plans"] input[aria-label="Search proposals"]'},
  {route: '/proposals/:id', name: 'plan-proposal', path: '/proposals/proposal-6', ready: '.v7-planp'},
  {route: '/review', name: 'review-hub', path: '/review'},
  {route: '/review/done', name: 'review-done', path: '/review/done'},
  {route: '/cards', name: 'cards', path: '/cards'},
  {route: '/cards/:no', name: 'card', path: '/cards/1'},
  {name: 'card-edit', path: '/cards/1', ready: 'dialog[open]',
    prepare: async page => {await page.getByRole('button', {name: 'Edit card', exact: true}).click({timeout: readyTimeout});}},
  {route: '/insights', name: 'progress', path: '/insights'},
  {route: '/settings', name: 'settings', path: '/settings', reference: 'settings'},
  {name: 'settings-appearance', path: '/settings?section=appearance', reference: 'settings-appearance'},
  {name: 'settings-reminders', path: '/settings?section=reminders', reference: 'settings-reminders'},
  ...['planning', 'study', 'subjects', 'tutor', 'advanced', 'data', 'integrations', 'security'].map(section => ({
    name: `settings-${section}`, path: `/settings?section=${section}`, reference: `settings-${section}`,
  })),
  {route: '/connections', name: 'connections', path: '/connections', final: '/settings?section=security&view=connections', reference: 'connections',
    prepare: async page => {await expect(page.getByRole('heading', {name: 'Connections', exact: true, level: 1})).toBeVisible({timeout: readyTimeout});}},
  {route: '/sign-in', name: 'sign-in', path: '/sign-in'},
  {route: '/kit', name: 'component-kit', path: '/kit'},
  {route: '/life', name: 'life', path: '/life', reference: 'life'},
  {route: '/life/activity', name: 'life-activity', path: '/life/activity', final: '/life', reference: 'life-activity'},
  {route: '/life/mail', name: 'life-mail', path: '/life/mail', reference: 'life-mail'},
  {route: '/life/money', name: 'life-money', path: '/life/money', reference: 'life-money'},
  {route: '/life/browser', name: 'life-browser-legacy', path: '/life/browser', ready: 'main .life-data-panel', prepare: async page => {
    await expect(page.getByRole('heading', {name: 'Recent AI activity', exact: true})).toBeVisible({timeout: readyTimeout});
    await expect(page.getByText('No recent browser activity.', {exact: true})).toBeVisible({timeout: readyTimeout});
  }},
  {name: 'life-browser', path: '/life/browser?section=collections', final: '/browser?section=collections', ready: 'main.browser-hub', designSpec: browserDesignSpec},
  {route: '/life/weekly', name: 'life-weekly', path: '/life/weekly', ready: '.life-v8-page', reference: 'life-weekly'},
  {route: '/life/web', name: 'life-web', path: '/life/web', reference: 'life-web'},
  {route: '/life/memory', name: 'life-memory', path: '/life/memory', reference: 'life-memory'},
  {name: 'memory-suggestion-menu', path: '/life/memory', ready: 'dialog[open]', reference: 'life-memory',
    prepare: async page => {await page.getByRole('button', {name: 'Actions for Prefers lecture series'}).click();}},
  {name: 'memory-suggestion-edit', path: '/life/memory', ready: 'dialog[open] .life-memory-form', reference: 'life-memory-edit',
    prepare: async page => {
      await page.getByRole('button', {name: 'Actions for Prefers lecture series'}).click({timeout: readyTimeout});
      await page.getByRole('menuitem', {name: 'Edit', exact: true}).click({timeout: readyTimeout});
      await expect(page.getByRole('dialog', {name: 'Edit memory suggestion'})).toBeVisible();
    }},
  {route: '/more', name: 'more', path: '/more', reference: 'more'},
  {route: '/browser', name: 'browser', path: '/browser', designSpec: browserDesignSpec},
  {name: 'browser-drive', path: '/browser?section=drive', ready: '.browser-hub-note a[href*="browser-safety"]', designSpec: browserDesignSpec},
  {name: 'browser-synced-drive', path: '/browser?section=drive', ready: '.browser-hub-rows', demo: '0', setup: prepareSyncedBrowser,
    designSpec: browserDesignSpec, prepare: async page => {
      const rows = page.locator('.browser-hub-rows > li');
      await expect(rows).toHaveCount(30, {timeout: readyTimeout});
      await expect(page.getByText('Find algebra references', {exact: true})).toHaveCount(0);
    }},
  {name: 'browser-synced-drive-search', path: '/browser?section=drive', ready: '.browser-hub-rows', demo: '0', setup: prepareSyncedBrowser,
    designSpec: browserDesignSpec, prepare: async page => {
      await expect(page.locator('.browser-hub-rows > li')).toHaveCount(30, {timeout: readyTimeout});
      await page.getByRole('searchbox', {name: 'Search drive tasks'}).fill('algebra');
      await expect(page.getByText('Find algebra references', {exact: true})).toBeVisible({timeout: readyTimeout});
      await expect(page.locator('.browser-hub-rows > li')).toHaveCount(1);
    }},
  {name: 'browser-safety', path: '/browser?section=drive', final: '/settings?section=security&view=browser-safety', ready: 'h1',
    prepare: async page => {
      await page.getByRole('link', {name: 'Open Browser safety'}).click();
      await expect(page.getByRole('heading', {name: 'Browser safety', exact: true, level: 1})).toBeVisible();
    }},
  {route: '/more/notebook', name: 'notebook', path: '/more/notebook', reference: 'more-notebook',
    setup: async page => {
      await page.addInitScript(() => sessionStorage.setItem('lemma.v7.demo.quick-captures.v1', JSON.stringify([
        {id: '7a47b28c-bb1a-4bcb-bf28-04d850d1fa0a', body: 'Plants for the north window\nTry a moth orchid near the window. Check the roots and leaves at the nursery.',
          attachments: [], status: 'open', outcome: null, resolvedAt: null, version: 1, createdAt: '2026-12-08T09:00:00Z'},
      ])));
    }, prepare: async page => {
      await expect(page.getByRole('heading', {name: 'Plants for the north window', exact: true})).toBeVisible({timeout: readyTimeout});
    }},
  {route: '/notes/new', name: 'quote-note', path: '/notes/new?text=A%20selected%20passage&title=Reading&source=https%3A%2F%2Fexample.org%2Fbook',
    ready: 'dialog[open] textarea[aria-label="Quick capture text"]'},
  {route: '/more/availability/:feature', name: 'availability', path: '/more/availability/reader', flags: '-reader', reference: 'more'},
  {route: '/insights/life', name: 'life-progress', path: '/insights/life', reference: 'life-progress'},
  {route: '/read', name: 'reader-library', path: '/read', ready: '.reader-v8-books', reference: 'reader-library'},
  {name: 'reader-empty', path: '/read', ready: '.reader-v8-empty', reference: 'reader-empty', demo: 'first-use'},
  {name: 'reader-import', path: '/read', ready: 'dialog[open]', reference: 'reader-import', demo: 'first-use',
    prepare: async page => {await page.getByRole('button', {name: 'Add material', exact: true}).click({timeout: readyTimeout});}},
  {route: '/read/:book/:section?', name: 'reader-item', path: readBook + '/sec:winding',
    ready: loadedReaderSection, reference: 'reader-reading', demo: '0', setup: prepareReader},
  {route: '/read/:book/:section/ask', name: 'reader-ask-link', path: readBook + '/sec:winding/ask',
    final: readBook + '/sec:winding', ready: loadedReaderSheet, reference: 'reader-ask', demo: '0', setup: prepareReader},
  {route: '/read/:book/:section/ask-reply', name: 'reader-answer-link', path: readBook + '/sec:winding/ask-reply',
    final: readBook + '/sec:winding', ready: loadedReaderSheet, reference: 'reader-ask', demo: '0', setup: prepareReader},
  {name: 'reader-unavailable', path: '/read/unavailable', ready: '.reader-frame .reader-empty'},
  {route: '/tasks', name: 'tasks', path: '/tasks'},
  {name: 'task-new', path: '/tasks?new=1', ready: 'dialog[open]'},
  {route: '/week', name: 'week', path: '/week'},
  {route: '/today/close', name: 'close-day', path: '/today/close', ready: '.v8-app-bar',
    prepare: async page => {
      await expect(page.getByRole('heading', {level: 1, name: 'Close the day', exact: true})).toHaveCount(1);
      const appBar = await page.locator('.v8-app-bar').boundingBox();
      expect(appBar?.height).toBe(56);
    }},
  {route: '/log', name: 'time-log', path: '/log'},
  {route: '/practice', name: 'practice', path: '/practice'},
  {route: '/p/:slug/tutor', name: 'path-tutor', path: '/p/real-analysis/tutor', final: '/p/real-analysis/cp/CP4/tutor'},
  {route: '/p/:slug/cp/:code/tutor', name: 'checkpoint-tutor', path: '/p/real-analysis/cp/CP4/tutor'},
  {route: '/welcome', name: 'welcome', path: '/welcome', demo: 'first-use'},
  {name: 'welcome-create-path', path: '/welcome', demo: 'first-use', flags: '-v7Room', ready: '.v7-welcome .v8-app-bar',
    prepare: async page => {
      await page.getByRole('button', {name: 'Next', exact: true}).click();
      await expectTaskBar(welcomeBar(page), 'Start your first path');
      await expect(page.getByRole('button', {name: 'Create path', exact: true})).toBeVisible();
    }, prepareWide: page => expectTaskBar(welcomeBar(page), 'Start your first path')},
  {name: 'room-welcome-create-path', path: '/welcome', demo: 'first-use', flags: 'v7Room', ready: '.v7-welcome .v8-app-bar',
    prepare: async page => {
      await expectTaskBar(welcomeBar(page), 'What are you studying?');
      await expect(page.getByRole('button', {name: 'Create path', exact: true})).toBeVisible();
    }, prepareWide: page => expectTaskBar(welcomeBar(page), 'What are you studying?')},
  {route: '*', name: 'not-found', path: '/unknown-address', reference: 'not-found'},
  {route: '/pad/:checkpointId?', name: 'pad', path: '/pad?path=real-analysis&checkpoint=CP4'},
  {name: 'pad-backup', path: '/pad?path=real-analysis&checkpoint=CP4', ready: '.local-pad-import-text',
    prepare: async page => {
      await page.getByLabel('Import a Pad JSON backup').setInputFiles({name: 'lemma-pad.json', mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(padBackup))});
      await expect(page.getByRole('heading', {name: 'Review backup', exact: true})).toBeVisible();
    }},
  {name: 'tutor-local-excerpt', path: '/pad?path=real-analysis&checkpoint=CP4', ready: 'dialog[open] [aria-label="Excerpt to attach"]',
    flags: 'tutorManualDemo', prepare: async page => {
      await page.getByRole('button', {name: 'Open manual tutor', exact: true}).click();
      const tutor = page.getByRole('dialog', {name: 'Manual tutor', exact: true});
      await tutor.getByText('Add an excerpt', {exact: true}).click();
      await tutor.getByLabel('Excerpt', {exact: true}).fill('Every open cover admits a finite subcover.');
      await tutor.getByRole('button', {name: 'Review excerpt', exact: true}).click();
      await expect(tutor.getByRole('region', {name: 'Excerpt to attach'})).toContainText('Every open cover admits a finite subcover.');
    }},
  {route: '/money/*', name: 'money-overview', path: '/money', ready: '[data-view="overview"]', reference: 'money-overview'},
  {name: 'money-to-review', path: '/money/to-review', ready: '[data-view="review"]', reference: 'money-review'},
  {name: 'money-log', path: '/money/log', ready: 'dialog[open]', reference: 'money-log'},
  {name: 'money-old-forecast', path: '/money/spend/forecast', final: '/money', ready: '[data-view="overview"]', reference: 'money-overview'},
  ...Object.values(moneyScreenGroups).flat().map(([name, path, view]) => ({
    name, path, ready: `[data-view="${view}"]`, reference: name,
  })),
  ...([
    ['money-executions', '/money/executions', 'execution'],
    ['money-execution', '/money/executions/' + handoff, 'execution'],
    ['money-payees', '/money/payees', 'payees'],
  ] as const).map(([name, path, view]) => ({
    name, path, ready: `[data-view="${view}"]`, reference: name, demo: '0', flags: 'moneyExecute', setup: prepareNativeMoney,
  })),
  {name: 'money-payment', path: '/money/d/' + decisionId + '/pay', ready: '[data-view="decision"] form',
    reference: 'money-payment', demo: '0', flags: 'moneyExecute', setup: prepareNativeMoney,
    prepare: expectPaymentForm, prepareWide: expectPaymentForm},
  {name: 'money-kite-basket', path: '/money/invest/plans/' + planId + '/basket', ready: '[aria-label="Basket items"]',
    reference: 'money-kite-basket', demo: '0', flags: 'moneyExecute', setup: prepareNativeMoney,
    prepare: expectBasketControls, prepareWide: expectBasketControls},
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
  await expect.poll(() => {
    const hash = decodeURIComponent(new URL(page.url()).hash.slice(1));
    return destination.includes('?') ? hash : hash.split('?')[0];
  }, {timeout: readyTimeout}).toBe(destination);
  await expect(page.locator(scene.ready ?? '#main-content').first()).toBeVisible({timeout: readyTimeout});
  if (scene.route !== '/kit') await expect(page.locator('html')).toHaveAttribute('data-v8-screen', '', {timeout: readyTimeout});
  await expect(page.locator(':is(.lemma-route-skeleton, .lemma-splash):visible')).toHaveCount(0, {timeout: readyTimeout});
  await page.evaluate(() => document.fonts.ready);
}

async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(name);
  await page.screenshot({path, animations: 'disabled', scale: 'css'});
  await info.attach(name, {path, contentType: 'image/png'});
}

async function prepareWideScene(page: Page, scene: Scene) {
  await page.setViewportSize(wide);
  await page.evaluate(() => {
    // Keep a transient action focused so its production pause survives the viewport change.
    if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('.v8-snackbar')) document.activeElement.blur();
    window.scrollTo({top: 0, behavior: 'instant'});
  });
  await expect(page.locator(scene.ready ?? '#main-content').first()).toBeVisible({timeout: readyTimeout});
  await scene.prepareWide?.(page);
}

// Reuse a booted document for adjacent routes. Fixture and overlay cases start
// on their own page so they can't pass because an earlier scene left it open.
const groups: Scene[][] = [];
for (const scene of scenes.filter(scene => !scene.frozen)) {
  const current = groups.at(-1);
  const separate = scene.setup || scene.prepare || scene.flags || scene.demo;
  if (!separate && current && current.length < 6 && !current.some(item => item.setup || item.prepare || item.flags || item.demo)) {
    current.push(scene);
  } else {
    groups.push([scene]);
  }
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

test('audited source states, menus and Reader links use their matching design references', () => {
  expect(Object.fromEntries(scenes.map(scene => [scene.name, scene.reference]))).toMatchObject({
    'source-reader-checked': 'source-checked', 'source-reader-editing': 'source-edit',
    more: 'more', notebook: 'more-notebook', availability: 'more',
    'memory-suggestion-menu': 'life-memory', 'memory-suggestion-edit': 'life-memory-edit',
    'reader-ask-link': 'reader-ask', 'reader-answer-link': 'reader-ask',
    'money-statement': 'money-statement',
  });
  expect(consentReference).toBe('oauth-consent-ready');
  for (const name of ['life-browser', 'browser', 'browser-drive', 'browser-synced-drive', 'browser-synced-drive-search']) {
    const scene = scenes.find(scene => scene.name === name)!;
    expect(scene.reference, name + ' must not compare the synced hub with the native New tab').toBeUndefined();
    expect(scene.designSpec).toBe(browserDesignSpec);
  }
});

test('BUG2106 checked captures retain both actions through a slow phone audit and wide capture', async ({page}, info) => {
  await setBetaTesting(page, false);
  await page.clock.install({time: new Date(MONEY_PERSONA_AS_OF)});
  const scene = scenes.find(candidate => candidate.name === 'source-reader-checked')!;
  await scene.setup!(page);
  await page.setViewportSize(phone);
  await openScene(page, scene, 'day');
  await scene.captureReady!(page);
  await capture(page, info, 'source-checked-slow-audit-phone.png');
  await page.clock.fastForward(6_000);
  expect(await auditScreen(page)).toEqual(emptyReport);
  await prepareWideScene(page, scene);
  await page.clock.fastForward(6_000);
  await scene.captureReady!(page);
  await capture(page, info, 'source-checked-slow-audit-wide.png');
  // Releasing focus still expires the notice after the unchanged five-second lifetime.
  await page.mouse.move(0, 0);
  await page.evaluate(() => {if (document.activeElement instanceof HTMLElement) document.activeElement.blur();});
  await page.clock.fastForward(5_001);
  await expect(sourceReader(page).locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true})).toHaveCount(0);
});

for (const name of ['reader-item', 'reader-ask-link', 'reader-answer-link']) {
  test(`the ${name} capture waits for the section body`, async ({page}) => {
    const scene = scenes.find(candidate => candidate.name === name)!;
    await prepareReader(page);
    let release!: () => void;
    const sectionResponse = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/rest/v1/reader_layers?**', async route => {
      await sectionResponse;
      await route.fallback();
    });
    try {
      await page.goto(url(scene.path, 'night', scene.demo), {waitUntil: 'domcontentloaded'});
      await expect(page.locator('.reader-section .v8-skeleton')).toBeVisible({timeout: readyTimeout});
      if (name !== 'reader-item') await expect(page.locator('dialog[open]')).toBeVisible({timeout: readyTimeout});
      await expect(page.locator(scene.ready!)).toHaveCount(0);
    } finally {
      release();
    }
    await expect(page.locator(scene.ready!)).toBeVisible({timeout: readyTimeout});
    await expect(page.locator('.reader-section')).toContainText('The total number of turns', {timeout: readyTimeout});
  });
}

test('a deliberately broken page fails each part of the audit', async ({page}) => {
  await page.setViewportSize(phone);
  await page.setContent(brokenScreen);
  const report = await auditScreen(page);
  expect(report.targets).toEqual(['button (16.0 × 16.0)', 'button "Clipped" (20.0 × 20.0)']);
  expect(report.dock).toEqual(['button.v8-primary "Primary action"', 'button "Last action"']);
  expect(report.scaffolding).toEqual(['Sample preview fixture example']);
  expect(report.accessibility.map(issue => issue.id)).toContain('button-name');
});

test('bare Calendar exempts the phone Day layout and applies the sweep to desktop Week', async ({page}) => {
  await page.setViewportSize(phone);
  await page.goto(url('/calendar', 'day'));
  await expect(page.locator('main[data-calendar-view="day"]')).toBeVisible({timeout: readyTimeout});
  await expect(page.locator('html[data-v8-screen]')).toHaveCount(0);
  await page.setViewportSize(wide);
  await expect(page.locator('main[data-calendar-view="week"]')).toBeVisible({timeout: readyTimeout});
  await expect(page.locator('html[data-v8-screen]')).toHaveCount(1);
  await page.goto(url('/calendar?view=day', 'day'));
  await expect(page.locator('main[data-calendar-view="day"]')).toBeVisible({timeout: readyTimeout});
  await expect(page.locator('html[data-v8-screen]')).toHaveCount(0);
});

for (const mode of ['day', 'night'] as const) {
  test.describe(mode, () => {
    test.use({viewport: phone, colorScheme: mode === 'day' ? 'light' : 'dark', hasTouch: true, deviceScaleFactor: 1,
      actionTimeout: readyTimeout, navigationTimeout: readyTimeout});
    test.beforeEach(async ({page}) => {
      await setBetaTesting(page, false);
      await page.clock.setFixedTime(new Date(MONEY_PERSONA_AS_OF));
      await page.addInitScript(({storage, snapshot}) => {
        if (!sessionStorage.getItem(storage)) sessionStorage.setItem(storage, JSON.stringify({state: snapshot}));
      }, {storage: demoMoneyStorage, snapshot: moneyScreenFixture()});
    });

    for (const group of groups) {
      test(`OS-L58 ${group.map(scene => scene.name).join(', ')}`, async ({page}, info) => {
        test.setTimeout(65_000 + group.length * 25_000);
        await group[0].setup?.(page);
        for (const scene of group) {
          try {
            await test.step(scene.name, async () => {
              if (scene.reference) info.annotations.push({type: 'v8-reference',
                description: `${referenceScreens}/${scene.reference}-phone-${mode}.png`});
              if (scene.designSpec) info.annotations.push({type: 'design-spec', description: scene.designSpec});
              await page.setViewportSize(phone);
              await openScene(page, scene, mode);
              await scene.captureReady?.(page);
              await capture(page, info, `${scene.name}-390x844-${mode}.png`);
              expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), scene.name).toBeLessThanOrEqual(phone.width);
              // The kit is test-build-only and intentionally displays component fixtures.
              const report = await auditScreen(page, {checkCopy: scene.route !== '/kit'});
              expect.soft(report, scene.name).toEqual(emptyReport);
              await prepareWideScene(page, scene);
              expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), scene.name).toBeLessThanOrEqual(wide.width);
              await scene.captureReady?.(page);
              await capture(page, info, `${scene.name}-1180x820-${mode}.png`);
            }, {timeout: 45_000});
          } catch (error) {
            expect.soft(String(error), scene.name).toBe('');
          }
        }
      });
    }

    test('OS-L58 standalone consent', async ({page}, info) => {
      info.annotations.push({type: 'v8-reference',
        description: `${referenceScreens}/${consentReference}-phone-${mode}.png`});
      await oauthCaptureFixture(page, mode, false);
      await capture(page, info, `oauth-consent-390x844-${mode}.png`);
      expect(await auditScreen(page)).toEqual(emptyReport);
      await page.setViewportSize(wide);
      await capture(page, info, `oauth-consent-1180x820-${mode}.png`);
    });

    test('shared desktop Sheets meet the viewport edges with the v6 shell', async ({page}, info) => {
      const sheet = page.locator('dialog.v8-sheet[open]');
      const v6 = '-v7Shell';
      for (const {path, captureName} of [{path: '/money/log', captureName: 'money-log'}, {path: '/read', captureName: 'reader-import'}]) {
        await page.setViewportSize(wide);
        await page.goto(url(path, mode, 'first-use', v6));
        await expect(page.locator('html')).toHaveAttribute('data-v6', '');
        await expect(page.locator('html')).not.toHaveAttribute('data-v7', '');
        if (path === '/read') await page.getByRole('button', {name: 'Add material', exact: true}).click();
        await expect(sheet).toBeVisible();
        for (const width of [900, wide.width]) {
          await page.setViewportSize({width, height: wide.height});
          await expect.poll(async () => {
            const box = await sheet.boundingBox();
            return box && [box.y, box.y + box.height, box.x + box.width];
          }).toEqual([0, wide.height, width]);
        }
        await capture(page, info, `${captureName}-v6-shell-1180x820-${mode}.png`);
      }
    });
  });
}
