import {expect, test, type Page, type TestInfo} from '@playwright/test';
import {buildMoneyPersona, MONEY_PERSONA_AS_OF, moneyId} from '../../src/data/money/persona';
import type {MoneySnapshot} from '../../src/data/money/contract';
import {demoMoneyStorage, entryPath, moneyScreenFixture, moneyScreenGroups, proposalId, reviewPath, scaffolding, statementId} from '../fixtures/os-f6-money';
import {setBetaTesting} from './helpers/beta';

type Mode = 'day' | 'night';
const moneyFlags = 'v7Shell,v6Shell,money,moneySupplies,moneyInvest,moneyChat,moneyAdvanced,captureMenu,-moneyWorkspace';
const moneyPage = (page: Page) => page.locator('main.money-page:not([data-view="loading"])');
type MoneyLook = boolean | 'inline-forecast';
const moneyUrl = (path: string, enabled: MoneyLook = true) => {
  const look = enabled === 'inline-forecast' ? 'v8Look,-v12Look' : enabled ? 'v8Look' : '-v8Look';
  return `/lemma/?demo=1&flags=${moneyFlags},${look}#${path}`;
};
const logAction = (page: Page) => page.getByRole('complementary', {name: 'App controls'}).getByRole('button', {name: 'Log money', exact: true});
const entryRow = (page: Page, title: string) => page.locator('.money-dense-entry').filter({has: page.getByText(title, {exact: true})});

async function prepare(page: Page, mode: Mode = 'day', snapshot?: MoneySnapshot) {
  await setBetaTesting(page);
  await page.clock.install({time: new Date(MONEY_PERSONA_AS_OF)});
  await page.addInitScript(({mode, snapshot, demoStorageKey}) => {
    localStorage.setItem('lemma.ui', JSON.stringify({mode}));
    if (snapshot && !sessionStorage.getItem(demoStorageKey)) {
      sessionStorage.setItem(demoStorageKey, JSON.stringify({state: snapshot}));
    }
  }, {mode, snapshot, demoStorageKey: demoMoneyStorage});
}

async function openMoney(page: Page, path: string, enabled: MoneyLook = true) {
  await page.goto(moneyUrl(path, enabled));
  await expect(moneyPage(page)).toBeVisible();
  await expect(moneyPage(page)).not.toHaveAttribute('data-view', 'unavailable');
  if (enabled) await expect(page.locator('html')).toHaveAttribute('data-v8', '');
  else await expect(page.locator('html')).not.toHaveAttribute('data-v8', '');
}

const redirects = [
  ['/money/overview', '/money'],
  ['/money/outlook', '/money/forecast'],
  ['/money/cash-outlook', '/money/forecast'],
  ['/money/forecast', '/money/forecast'],
  ['/money/forecast/chart', '/money/forecast'],
  ['/money/spend/forecast', '/money/forecast'],
  ['/money/review', reviewPath],
  ['/money/to-check', reviewPath],
  ['/money/inbox', reviewPath],
  ['/money/proposals', reviewPath],
  ['/money/spend/review', reviewPath],
  ...['inbox', 'proposals'].flatMap(segment => ['', '/approval-preview', '/reviewed', '/preview'].map(suffix =>
    [`/money/${segment}/${proposalId}${suffix}`, reviewPath])),
  ['/money/spend/bills', '/money/bills'],
  ['/money/spend/envelopes', '/money/budgets'],
  ['/money/spend/rules', '/money/rules'],
  ['/money/imports', '/money/import'],
  ['/money/accounts/new/preview', '/money/accounts'],
  ['/money/log/preview', '/money/spend'],
  ['/money/log/created', '/money/spend'],
  [`${entryPath}/replace/preview`, entryPath],
  [`${entryPath}/corrected`, entryPath],
  ['/money/invest/add/preview', '/money/invest'],
  ['/money/supplies/add/preview', '/money/supplies'],
  ['/money/receipt/preview', '/money/spend'],
  ['/money/import/preview', '/money/import'],
  ['/money/import/preview/duplicates', '/money/import'],
  ...['commit', 'committed', 'duplicates'].map(suffix => [`/money/import/${statementId}/${suffix}`, `/money/import/${statementId}`]),
  ['/money/invest/import/preview', '/money/invest/import'],
  ['/money/invest/kite/preview', '/money/invest/kite'],
  ['/money/connections/preview', '/money/connections'],
  ['/money/sample', '/money'],
  ['/money/decisions/fixture', '/money'],
];

test('OS-L53 retired Money URLs replace the route with their canonical destination', async ({page}) => {
  test.setTimeout(90_000);
  const snapshot = moneyScreenFixture();
  snapshot.settings.blurAmounts = false;
  await prepare(page, 'day', snapshot);
  for (const [oldPath, path] of redirects) await test.step(oldPath, async () => {
    await page.goto(moneyUrl(oldPath));
    await expect(page).toHaveURL(url => url.hash === `#${path}`);
    await expect(moneyPage(page)).toBeVisible();
    if (oldPath.includes(proposalId)) {
      await expect(page.getByRole('dialog', {name: 'Weekend reserve'})).toBeVisible();
      await page.keyboard.press('Escape');
    }
    if (oldPath.includes(statementId)) {
      await expect(moneyPage(page).getByRole('heading', {name: 'Statement rows'})).toBeVisible();
    }
  });
});

test('OS-L53 Money surfaces render without demonstration scaffolding', async ({page}) => {
  test.setTimeout(90_000);
  await prepare(page, 'day', moneyScreenFixture());
  const screens = [
    ['money-overview', '/money', 'overview'], ['money-log', '/money/log', 'overview'], ['money-review', reviewPath, 'review'],
    ...Object.values(moneyScreenGroups).flat(),
  ];
  for (const [, path, view] of screens) await test.step(path, async () => {
    await openMoney(page, path);
    await expect(moneyPage(page)).toHaveAttribute('data-view', view);
    await expect(moneyPage(page), path).not.toContainText(scaffolding, {useInnerText: true});
    for (const dialog of await page.getByRole('dialog').all()) {
      await expect(dialog, path).not.toContainText(scaffolding, {useInnerText: true});
    }
  });
});

test('OS-L53 Log money opens from Money and Capture, saves, and offers Undo', async ({page}) => {
  const snapshot = buildMoneyPersona();
  snapshot.settings.blurAmounts = false;
  await prepare(page, 'day', snapshot);
  await openMoney(page, '/money');
  const dialog = page.getByRole('dialog', {name: 'Log money', exact: true});
  await expect(moneyPage(page).locator('.money-answer-actions')).toHaveCount(0);
  await logAction(page).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(url => url.hash === '#/money');

  await page.goto(moneyUrl('/'));
  await page.getByRole('button', {name: 'Capture', exact: true}).click();
  await page.getByRole('menu', {name: 'Add'}).getByRole('menuitem', {name: /^(Log money|Spend)$/}).click();
  await expect(dialog).toBeVisible();
  const amount = dialog.getByLabel('Amount (₹)', {exact: true});
  await expect(amount).toHaveAttribute('inputmode', 'decimal');
  const amountLayout = await amount.evaluate(input => {
    const style = getComputedStyle(input);
    const prefix = input.parentElement!.querySelector('.money-amount-prefix')!;
    return {fontSize: parseFloat(style.fontSize), start: input.getBoundingClientRect().left + parseFloat(style.paddingInlineStart),
      prefixEnd: prefix.getBoundingClientRect().right};
  });
  expect(amountLayout.fontSize).toBeGreaterThanOrEqual(40);
  expect(amountLayout.start).toBeGreaterThanOrEqual(amountLayout.prefixEnd);
  await expect(dialog.locator('input[name="valueOn"]')).toHaveValue('2026-11-28');
  await expect(dialog.getByRole('button', {name: 'Today', exact: true})).toBeVisible();
  await expect(dialog.getByRole('button', {name: 'Chai & eating out', exact: true})).toBeVisible();
  await amount.fill('46.25');
  await dialog.getByRole('button', {name: /^(Save|Add ₹46\.25 spend)$/}).click();
  await expect(dialog).toHaveCount(0);
  const savedEntries = () => page.evaluate(key => {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? '{}') as {state?: MoneySnapshot};
    return (saved.state?.entries ?? []).filter(row => row.amountMinor === -4_625);
  }, demoMoneyStorage);
  await expect.poll(async () => (await savedEntries()).map(row => row.status)).toEqual(['posted']);
  await expect.poll(async () => (await savedEntries())[0]?.valueOn).toBe('2026-11-28');
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
  await expect.poll(async () => (await savedEntries()).filter(row => row.status === 'posted')).toEqual([]);
});

test('OS-L53 v8 off uses the legacy forecast, review, and full-page Log routes', async ({page}) => {
  await prepare(page);
  await openMoney(page, '/money/forecast', false);
  await expect(page).toHaveURL(url => url.hash === '#/money/forecast');
  await expect(moneyPage(page)).toHaveAttribute('data-view', 'forecast');
  await openMoney(page, '/money/spend/review', false);
  await expect(page).toHaveURL(url => url.hash === '#/money/spend/review');
  await expect(moneyPage(page)).toHaveAttribute('data-view', 'review');
  await openMoney(page, '/money/log', false);
  await expect(page).toHaveURL(url => url.hash === '#/money/log');
  await expect(moneyPage(page).getByLabel('Amount (₹)', {exact: true})).toBeVisible();
  await expect(page.getByRole('dialog', {name: 'Log money', exact: true})).toHaveCount(0);
});

test('BUG2104 Overview identifies its saved confidence while Forecast previews another level', async ({page}) => {
  const snapshot = buildMoneyPersona();
  snapshot.settings.blurAmounts = false;
  await prepare(page, 'day', snapshot);
  await openMoney(page, '/money', 'inline-forecast');
  const ceiling = page.locator('.money-answer-ceiling');
  await expect(ceiling).toContainText('₹3,300');
  await expect(ceiling).toContainText('Saved · 95% confidence');
  await page.locator('summary').filter({hasText: 'Forecast details'}).click();
  await page.getByRole('radio', {name: 'Strict 99%', exact: true}).check();
  await expect(page.locator('.money-answer-chart .money-chip')).toHaveText('99% · Strict');
  await expect(page.locator('.money-forecast-level').filter({has: page.getByRole('radio', {name: 'Strict 99%', exact: true})})).toContainText('₹0');
  await expect(ceiling).toContainText('₹3,300');
  await expect(ceiling).toContainText('Saved · 95% confidence');
  await page.getByRole('button', {name: 'Use Strict by default', exact: true}).click();
  await expect(ceiling).toContainText('Saved · 99% confidence');
  await expect(ceiling).toContainText('₹0');
  await expect(ceiling).not.toContainText('95%');
});

test('BUG2104 v12 keeps the saved confidence until the new level is saved from Forecast', async ({page}) => {
  const snapshot = buildMoneyPersona();
  snapshot.settings.blurAmounts = false;
  await prepare(page, 'day', snapshot);
  await openMoney(page, '/money');
  const ceiling = page.locator('.money-answer-ceiling');
  const back = page.getByRole('button', {name: 'Back to Money', exact: true});
  const save = page.getByRole('button', {name: 'Use Strict by default', exact: true});
  for (const shouldSave of [false, true]) {
    await expect(ceiling).toContainText('₹3,300');
    await expect(ceiling).toContainText('Saved · 95% confidence');
    await page.getByRole('link', {name: 'Forecast', exact: true}).click();
    await expect(moneyPage(page)).toHaveAttribute('data-view', 'forecast');
    await page.locator('summary').filter({hasText: 'Forecast details'}).click();
    await expect(page.getByRole('radio', {name: 'Careful 95%', exact: true})).toBeChecked();
    const strict = page.getByRole('radio', {name: 'Strict 99%', exact: true});
    await strict.check();
    await expect(page.locator('.money-answer-chart .money-chip')).toHaveText('99% · Strict');
    await expect(page.locator('.money-forecast-level').filter({has: strict})).toContainText('₹0');
    await expect(save).toBeVisible();
    if (shouldSave) {
      await save.click();
      await expect(save).toHaveCount(0);
    }
    await back.click();
    await expect(moneyPage(page)).toHaveAttribute('data-view', 'overview');
  }
  await expect(ceiling).toContainText('Saved · 99% confidence');
  await expect(ceiling).toContainText('₹0');
  await expect(ceiling).not.toContainText('95%');
});

test('OS-L53 cancelling Log retains the budget category, date range and local Entries search', async ({page}) => {
  const snapshot = moneyScreenFixture(); snapshot.settings.blurAmounts = false;
  await prepare(page, 'day', snapshot);
  await openMoney(page, '/money/budgets');
  await page.locator('.money-budget-card button').filter({hasText: 'Stationery'}).click();
  const filters = page.getByRole('group', {name: 'Entry filters'});
  await expect(filters.getByRole('button', {name: 'Stationery', exact: true})).toBeVisible();
  const period = await filters.locator('button').first().textContent();
  const search = page.getByRole('searchbox', {name: 'Search entries'});
  await search.fill('Notebooks');
  await expect(entryRow(page, 'Notebooks')).toBeVisible();
  await page.getByRole('complementary', {name: 'App controls'}).getByRole('button', {name: 'Log money', exact: true}).click();
  await expect(page.getByRole('dialog', {name: 'Log money', exact: true})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', {name: 'Log money', exact: true})).toHaveCount(0);
  await expect(page).toHaveURL(url => url.hash === '#/money/spend');
  await expect(search).toHaveValue('Notebooks');
  await expect(filters.getByRole('button', {name: 'Stationery', exact: true})).toBeVisible();
  await expect(filters.locator('button').first()).toHaveText(period!);
  await expect(entryRow(page, 'Chai')).toHaveCount(0);
});

test('OS-L53 cancelling Log returns to the merchant-filtered Entries link', async ({page}) => {
  const path = `/money/spend?merchant=${moneyId(24)}#ledger-2026-11-28`;
  await prepare(page);
  await openMoney(page, path);
  const merchantFilter = page.getByRole('button', {name: /Clear merchant filter Chai/});
  await expect(merchantFilter).toBeVisible();
  await expect(entryRow(page, 'Groceries')).toHaveCount(0);
  await page.getByRole('complementary', {name: 'App controls'}).getByRole('button', {name: 'Log money', exact: true}).click();
  await expect(page.getByRole('dialog', {name: 'Log money', exact: true})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(url => url.hash === `#${path}`);
  await expect(merchantFilter).toBeVisible();
  await expect(entryRow(page, 'Groceries')).toHaveCount(0);
});

test('OS-L53 the Money app bar preserves search scope for click and the keyboard shortcut', async ({page}) => {
  await prepare(page);
  await openMoney(page, '/money');
  const search = page.getByRole('dialog', {name: 'Lemma bar', exact: true});
  const moneyScope = search.getByRole('button', {name: 'Money', exact: true, pressed: true});
  await moneyPage(page).getByRole('button', {name: 'Search', exact: true}).click();
  await expect(moneyScope).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(moneyScope).toBeVisible();

  await page.goto(moneyUrl('/money').replace('#', ',-universalSearch#'));
  const legacy = page.getByRole('dialog', {name: 'Search Money', exact: true});
  await moneyPage(page).getByRole('button', {name: 'Search', exact: true}).click();
  await expect(legacy).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(legacy).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(legacy).toBeVisible();
});

test('OS-L54 undoing a completed reversal restores the debit and keeps its audit link', async ({page}) => {
  const snapshot = moneyScreenFixture();
  snapshot.settings.blurAmounts = false;
  await prepare(page, 'day', snapshot);
  await openMoney(page, entryPath);
  await page.getByRole('button', {name: 'Reverse…', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: 'Reverse this entry?'});
  await dialog.getByLabel('Reason', {exact: true}).fill('Temporary correction');
  await dialog.getByRole('button', {name: 'Reverse entry', exact: true}).click();
  await expect(page).toHaveURL(url => url.hash === '#/money/spend');
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
  const restored = entryRow(page, 'Chai');
  await expect(restored).toHaveCount(1);
  await expect(restored).toContainText('Restored');
  await expect(page.getByRole('region', {name: 'Spending summary'})).toContainText('₹2,905 spent');
  await restored.getByRole('button', {name: /^Chai/}).click();
  const audit = page.getByRole('button', {name: 'Original entry', exact: true});
  await expect(audit).toBeVisible();
  const restoredDetail = page.url();
  await audit.click();
  await expect(page).not.toHaveURL(restoredDetail);
});

test('OS-L54 Entries search stays local and intersects the account, category and date chips', async ({page}) => {
  await prepare(page);
  await openMoney(page, '/money/spend');
  const search = page.getByRole('searchbox', {name: 'Search entries'});
  const filters = page.getByRole('group', {name: 'Entry filters'});
  const bar = page.getByRole('dialog', {name: 'Lemma bar', exact: true});
  await page.keyboard.press('Control+k');
  await expect(bar.getByRole('button', {name: 'Money', exact: true, pressed: true})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);
  await moneyPage(page).getByRole('button', {name: 'Search', exact: true}).click();
  await expect(search).toBeFocused();
  await search.fill('food in November');
  await expect(entryRow(page, 'Groceries')).toBeVisible();
  await expect(entryRow(page, 'Chai')).toHaveCount(0);
  await search.fill('over 500 last week');
  await expect(entryRow(page, 'Notebooks')).toBeVisible();
  await expect(entryRow(page, 'Groceries')).toHaveCount(0);
  await filters.locator('button').first().click();
  const period = page.getByRole('dialog', {name: 'Entry period'});
  await expect(period.locator('input[name="fromOn"]')).toHaveValue('2026-11-16');
  await expect(period.locator('input[name="toOn"]')).toHaveValue('2026-11-22');
  await expect(period.getByRole('button', {name: 'This month', exact: true})).toHaveAttribute('aria-pressed', 'false');
  await expect(period.getByRole('button', {name: 'Last month', exact: true})).toHaveAttribute('aria-pressed', 'false');
  await period.getByRole('button', {name: 'Close', exact: true}).click();
  await expect(period).toHaveCount(0);
  await expect(filters.getByRole('button', {name: 'Mon 16 Nov – Sun 22 Nov', exact: true})).toBeVisible();
  await expect(search).toHaveValue('over 500 last week');
  await search.fill('chai');
  await expect(entryRow(page, 'Chai')).toBeVisible();
  await expect(entryRow(page, 'Groceries')).toHaveCount(0);
  await expect(page).toHaveURL(url => url.hash === '#/money/spend');

  await filters.getByRole('button', {name: 'All categories'}).click();
  await page.getByRole('dialog', {name: 'Filter by category'}).getByRole('button', {name: 'Food & groceries', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'No entries in this view'})).toBeVisible();
  await page.getByRole('button', {name: 'Clear search'}).click();
  await expect(entryRow(page, 'Groceries')).toBeVisible();
  await expect(entryRow(page, 'Chai')).toHaveCount(0);

  await filters.getByRole('button', {name: 'All accounts'}).click();
  await page.getByRole('dialog', {name: 'Filter by account'}).getByRole('button', {name: 'Cash', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'No entries in this view'})).toBeVisible();
  await filters.getByRole('button', {name: 'Cash', exact: true}).click();
  await page.getByRole('dialog', {name: 'Filter by account'}).getByRole('button', {name: 'All accounts', exact: true}).click();
  await expect(entryRow(page, 'Groceries')).toBeVisible();

  await filters.getByRole('button', {name: 'This month'}).click();
  await page.getByRole('dialog', {name: 'Entry period'}).getByRole('button', {name: 'Last month', exact: true}).click();
  await expect(filters.getByRole('button', {name: 'Oct', exact: true})).toBeVisible();
  await expect(page.getByRole('heading', {name: 'No entries in this view'})).toBeVisible();
  await expect(page).toHaveURL(url => url.hash === '#/money/spend');
});

test('OS-L54 Entries row menu and swipe actions open editors and offer Delete Undo', async ({page}) => {
  await prepare(page);
  await openMoney(page, '/money/spend');
  const row = entryRow(page, 'Chai');
  await row.getByRole('button', {name: 'Entry actions'}).click();
  const menu = page.getByRole('menu', {name: 'Entry actions'});
  await expect(menu.getByRole('menuitem', {name: 'Split'})).toBeVisible();
  await expect(menu.getByRole('menuitem', {name: 'Delete'})).toBeVisible();
  await menu.getByRole('menuitem', {name: 'Edit'}).click();
  await expect(page.getByRole('dialog', {name: 'Edit entry'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', {name: 'Edit entry'})).toHaveCount(0);

  async function swipe() {
    const control = row.getByRole('button', {name: /^Chai/});
    await control.scrollIntoViewIfNeeded();
    const box = (await control.boundingBox())!;
    const x = box.x + box.width * .7, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 95, y, {steps: 6});
    await page.mouse.up();
  }
  await swipe();
  const actions = row.getByRole('group', {name: 'Swipe actions'});
  await expect(actions.getByRole('button', {name: 'Edit'})).toBeVisible();
  await actions.getByRole('button', {name: 'Split'}).click();
  await expect(page.getByRole('dialog', {name: 'Split this entry'})).toBeVisible();
  await page.keyboard.press('Escape');
  await swipe();
  await actions.getByRole('button', {name: 'Delete'}).click();
  await expect(row).toHaveCount(0);
  await page.locator('.v8-snackbar').getByRole('button', {name: 'Undo', exact: true}).click();
  await expect(row).toBeVisible();
});

async function capture(page: Page, testInfo: TestInfo, screen: string) {
  await page.evaluate(() => document.fonts.ready);
  const width = page.viewportSize()?.width ?? 390;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  const path = testInfo.outputPath(`${screen}.png`);
  await page.screenshot({path, scale: 'css', animations: 'disabled'});
  await testInfo.attach(screen, {path, contentType: 'image/png'});
}

const captureViewports = [{width: 390, height: 844}, {width: 1180, height: 820}];
const modes = ['day', 'night'] as const;

for (const viewport of captureViewports) for (const mode of modes) {
  test.describe(`OS-L53 ${viewport.width}×${viewport.height} ${mode}`, () => {
    test.use({viewport, colorScheme: mode === 'day' ? 'light' : 'dark', reducedMotion: 'reduce'});

    test('answer-first overview and forecast day breakdown', async ({page}, testInfo) => {
      await prepare(page, mode);
      await openMoney(page, '/money');
      await page.getByRole('button', {name: 'Show amounts', exact: true}).click();
      await expect(page.getByText('Safe to spend', {exact: true}).first()).toBeVisible();
      await capture(page, testInfo, 'money-overview-chart');
      await page.getByRole('link', {name: 'Forecast', exact: true}).click();
      await expect(moneyPage(page)).toHaveAttribute('data-view', 'forecast');
      const showForecast = moneyPage(page).getByRole('button', {name: 'Show amounts', exact: true});
      if (await showForecast.count()) await showForecast.click();
      await page.getByRole('button', {name: /^cash on /i}).first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await capture(page, testInfo, 'money-forecast-day');
    });

    test('review queue and item sheet', async ({page}, testInfo) => {
      await prepare(page, mode, moneyScreenFixture());
      await openMoney(page, reviewPath);
      const row = page.getByRole('button', {name: /Metro fare/});
      await expect(row).toHaveCount(1);
      await capture(page, testInfo, 'money-review');
      await row.click();
      const dialog = page.getByRole('dialog', {name: 'Metro fare'});
      await expect(dialog.getByRole('button', {name: 'Approve', exact: true})).toBeVisible();
      await expect(dialog.getByRole('button', {name: 'Edit', exact: true})).toBeVisible();
      await expect(dialog.getByRole('button', {name: 'Reject', exact: true})).toBeVisible();
      await expect(dialog).toContainText(/safe to spend after this/i);
      await capture(page, testInfo, 'money-review-sheet');
      await page.keyboard.press('Escape');
      await moneyPage(page).getByRole('button', {name: 'Show amounts', exact: true}).click();
      await page.getByRole('button', {name: /Weekend reserve/}).click();
      const proposal = page.getByRole('dialog', {name: 'Weekend reserve'});
      await expect(proposal.getByRole('button', {name: 'Reject', exact: true})).toBeVisible();
      await proposal.getByRole('button', {name: 'Edit', exact: true}).click();
      await expect(page.getByRole('dialog', {name: 'Edit entry'}).getByLabel('Amount (₹)', {exact: true})).toBeVisible();
      await capture(page, testInfo, 'money-proposal-edit');
    });

    test('Log sheet', async ({page}, testInfo) => {
      await prepare(page, mode);
      await openMoney(page, '/money');
      await expect(moneyPage(page).locator('.money-answer-actions')).toHaveCount(0);
      await logAction(page).click();
      const dialog = page.getByRole('dialog', {name: 'Log money', exact: true});
      await expect(dialog).toBeVisible();
      await dialog.getByLabel('Amount (₹)', {exact: true}).fill('46.25');
      await capture(page, testInfo, 'money-log');
    });

    test('Entries filters and row sheets', async ({page}, testInfo) => {
      const snapshot = buildMoneyPersona();
      snapshot.settings.blurAmounts = false;
      await prepare(page, mode, snapshot);
      await openMoney(page, '/money/spend');
      const row = entryRow(page, 'Chai');
      const menu = page.getByRole('menu', {name: 'Entry actions'});
      await row.getByRole('button', {name: 'Entry actions'}).click();
      await expect(menu).toBeVisible();
      await capture(page, testInfo, 'money-entry-actions');
      await menu.getByRole('menuitem', {name: 'Edit'}).click();
      await expect(page.getByRole('dialog', {name: 'Edit entry'})).toBeVisible();
      await capture(page, testInfo, 'money-entry-edit-sheet');
      await page.keyboard.press('Escape');
      await row.getByRole('button', {name: 'Entry actions'}).click();
      await menu.getByRole('menuitem', {name: 'Split'}).click();
      const split = page.getByRole('dialog', {name: 'Split this entry'});
      const firstAmount = split.getByLabel('Amount 1 (₹)', {exact: true});
      await expect(split.locator('.v8-sheet-footer').getByRole('button', {name: 'Save split', exact: true})).toBeVisible();
      await expect(firstAmount).toBeInViewport({ratio: 1});
      const box = (await firstAmount.boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect(firstAmount).toBeFocused();
      await capture(page, testInfo, 'money-entry-split-sheet');
      await page.keyboard.press('Escape');
      await page.getByRole('group', {name: 'Entry filters'}).getByRole('button', {name: 'All categories'}).click();
      await expect(page.getByRole('dialog', {name: 'Filter by category'})).toBeVisible();
      await capture(page, testInfo, 'money-entry-filter');
    });

    for (const [group, screens] of Object.entries(moneyScreenGroups)) {
      test(`${group} destinations`, async ({page}, testInfo) => {
        test.setTimeout(90_000);
        const snapshot = moneyScreenFixture();
        snapshot.settings.blurAmounts = false;
        await prepare(page, mode, snapshot);
        for (const [family, path, view] of screens) await test.step(family, async () => {
          await openMoney(page, path);
          await expect(moneyPage(page)).toHaveAttribute('data-view', view);
          await expect(moneyPage(page).locator('.money-loading')).toHaveCount(0);
          await page.evaluate(() => window.scrollTo(0, 0));
          await capture(page, testInfo, family);
        });
      });
    }
  });
}

test('OS-F10J home area rows, review filter, and budgets rules menu', async ({page}) => {
  const snapshot = moneyScreenFixture();
  snapshot.settings.blurAmounts = true;
  snapshot.entries.find(row => row.merchantText === 'Groceries')!.importBatchId = statementId;
  await prepare(page, 'day', snapshot);
  await openMoney(page, '/money');
  const main = moneyPage(page);
  const areas = main.getByRole('list', {name: 'Money areas'});
  await expect(areas.locator('.v12-row-title')).toHaveText(['Spending','Budgets','Bills','Investments','Decisions','Stock','Accounts']);
  await expect(main.locator('.money-home-balances').getByRole('button', {name: 'Show amounts', exact: true})).toBeVisible();
  await expect(main.getByRole('region', {name: 'Needs you'})).toBeVisible();
  await expect(main.getByRole('navigation', {name: 'Money', exact: true})).toHaveCount(0);
  await areas.getByRole('link', {name: 'Spending', exact: true}).click();
  await expect(main.locator('header .v12-title')).toHaveText('Spending');
  await expect(main.getByRole('navigation', {name: 'Spend', exact: true})).toHaveCount(0);
  await expect(entryRow(page, 'Metro fare')).toBeVisible();
  await expect(entryRow(page, 'Chai')).toBeVisible();
  await main.getByRole('button', {name: 'To check', exact: true}).click();
  await expect(entryRow(page, 'Metro fare')).toBeVisible();
  await expect(entryRow(page, 'Chai')).toHaveCount(0);
  await main.getByRole('link', {name: /(?:entry|entries) to check · Review/}).click();
  await expect(page).toHaveURL(url => url.hash === '#/money/to-review');
  await expect(main.getByRole('button', {name: /Metro fare/})).toBeVisible();

  await openMoney(page, '/money/spend');
  await main.getByRole('button', {name: 'More entry filters'}).click();
  const filters = page.getByRole('dialog', {name: 'More entry filters'});
  await filters.getByLabel('Source', {exact: true}).selectOption('statement');
  await filters.getByRole('button', {name: 'Apply filters'}).click();
  await expect(entryRow(page, 'Chai')).toHaveCount(0);
  await expect(entryRow(page, 'Groceries')).toBeVisible();

  await openMoney(page, '/money/budgets');
  await main.getByRole('button', {name: 'Money options'}).click();
  await page.getByRole('menuitem', {name: 'Money rules', exact: true}).click();
  await expect(page).toHaveURL(url => url.hash === '#/money/rules');
});
