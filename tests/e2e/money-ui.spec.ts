import { expect, test } from '@playwright/test';
import { moneyId } from '../../src/data/money/persona';
import { setBetaTesting } from './helpers/beta';

const money = '/lemma/?demo=1&flags=v7Shell,money,moneySupplies,moneyInvest,-v8Look';
const betaMoney = '/lemma/?demo=1&flags=v7Shell,-v8Look';

test('Settings Beta testing opens Money with all its capabilities', async ({ page }) => {
  await page.goto(`${betaMoney}#/settings?section=advanced`);
  const beta = page.getByRole('switch', { name: 'Beta testing', exact: true });
  const moneyLink = page.getByRole('navigation', { name: 'Page actions' }).getByRole('link', { name: 'Money', exact: true });
  const todayLink = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Today', exact: true });
  // N302 (Owner): with Beta testing, Money opens from the + menu; Today's header no longer carries a Money link.
  const capture = page.getByRole('button', { name: 'Capture', exact: true });
  const openMoney = page.getByRole('menu', { name: 'Add', exact: true }).getByRole('menuitem', { name: 'Open Money', exact: true });
  await expect(beta).not.toBeChecked();
  await todayLink.click();
  await expect(moneyLink).toHaveCount(0);
  await expect(capture).toHaveAttribute('aria-haspopup', 'dialog');

  await page.goto(`${betaMoney}#/settings?section=advanced`);
  await beta.click();
  await expect(beta).toBeChecked();
  await todayLink.click();
  await expect(moneyLink).toHaveCount(0);
  await expect(capture).toHaveAttribute('aria-haspopup', 'menu');
  await capture.click();
  await openMoney.click();
  await expect(page.getByRole('heading', { name: /safe to spend until/i })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Log money', exact: true })).toBeVisible();

  // N304 (Owner): Beta testing turns on every Money capability.
  for (const [path, title] of [['supplies', 'Stock'], ['invest', 'Invest'], ['connections', 'Chat connections']]) {
    await page.goto(`${betaMoney}#/money/${path}`);
    await expect(page.locator('main.money-page h1').first()).toHaveText(title);
    await expect(page.getByText('This Money view is unavailable.', { exact: true })).toHaveCount(0);
  }
  // UPI handoff history needs a signed-in account, so the demo still has none.
  await page.goto(`${betaMoney}#/money/executions`);
  await expect(page.getByText('This Money view is unavailable.', { exact: true })).toBeVisible();
  await page.goto(`${betaMoney}#/money/settings`);
  await expect(page.getByRole('button', { name: 'Save settings', exact: true })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Use Advanced when calibrated', exact: true })).toBeVisible();

  await page.goto(`${betaMoney}#/settings?section=advanced`);
  await expect(beta).toBeChecked();
  await beta.click();
  await expect(beta).not.toBeChecked();
  await todayLink.click();
  await expect(moneyLink).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Page actions' })).toBeVisible();
  await expect(moneyLink).toHaveCount(0);
  await page.goto(`${betaMoney}#/money`);
  await expect(page.getByRole('heading', { name: 'Page not found', exact: true })).toBeVisible();
});

test('Money keeps the five destinations and masks figures again when a new view opens', async ({ page }) => {
  await page.goto(`${money}#/money`);
  await expect(page.getByRole('heading', { name: 'Money', exact: true })).toBeAttached();
  await expect(page.getByRole('heading', { name: /safe to spend until/i })).toBeVisible();
  const show = page.getByRole('button', { name: 'Show amounts', exact: true });
  await expect(show).toHaveCount(1);
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link')).toHaveCount(5);
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Library', exact: true })).toHaveCount(0);
  expect(await page.content()).not.toMatch(/₹3,340|₹3,300|₹62,000/);
  await show.click();
  await expect(page.locator('.money-overview-amount')).toHaveText('≈ ₹3,300');
  await expect(page.locator('.money-overview-context')).toContainText('At 95% confidence');
  const bridge = page.locator('.money-forecast-breakdown');
  await bridge.getByText('How we got this').click();
  await expect(bridge.getByText('₹3,340', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Hide amounts', exact: true }).click();
  expect(await page.content()).not.toMatch(/₹3,340|₹3,300|₹62,000/);
  await show.click();
  await page.getByRole('navigation', { name: 'Money', exact: true }).getByRole('link', { name: 'Spend' }).click();
  await expect(page.getByRole('navigation', { name: 'Spend', exact: true }).getByRole('link', { name: 'Forecast' })).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Money', exact: true }).getByRole('link', { name: 'Overview' }).click();
  await page.getByRole('link', { name: 'Open cash forecast' }).click();
  await expect(show).toBeVisible();
  await expect(page.getByRole('img', { name: /cash through/i })).toHaveCount(0);
  await show.click();
  await page.getByText('Show as table', { exact: true }).click();
  const table = page.getByRole('table', { name: 'Daily cash forecast' });
  await expect(table).toBeVisible();
  await expect(table.getByRole('row', { name: /safe to spend/i }).getByText('₹3,340', { exact: true })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: '95% range, on time' })).toBeVisible();
  await page.getByRole('radio', { name: 'Strict 99%' }).check();
  await expect(page.getByText(/With Salary delayed/)).toBeVisible();
  await expect(table.getByRole('columnheader', { name: '99% range, delayed' })).toBeVisible();
  await expect(table.getByRole('row', { name: /safe to spend/i }).getByText('₹0', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Cash events on Tue 1 Dec', exact: true }).click();
  const event = page.getByRole('dialog', { name: 'Cash events on Tue 1 Dec' });
  await expect(event.getByText('Salary', { exact: true })).toBeVisible();
  await expect(event.getByText('+₹62,000', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 320, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('An existing Beta opt-in lets Capture pre-fill and save a Money ledger entry', async ({ page }) => {
  await setBetaTesting(page);
  await page.clock.setFixedTime(new Date('2026-12-01T12:25:00Z'));
  // The full Capture drawer (still opened by N, a share or a long press) keeps its Spend pre-fill; pin the + tap to it.
  await page.goto(`${betaMoney.replace('flags=', 'flags=-captureMenu,')}#/`);
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  await page.getByRole('textbox', { name: 'What do you want to add?' }).fill('₹120 chai cash');
  await page.getByRole('button', { name: 'Spend', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Log money', exact: true })).toBeAttached();
  await expect(page.getByRole('group', { name: 'Date', exact: true }).getByRole('button', { name: 'Today', pressed: true })).toBeVisible();
  await expect(page.locator('input[name="valueOn"]')).toHaveValue('2026-11-28');
  await expect(page.getByLabel('Amount (₹)', { exact: true })).toHaveValue('120');
  await expect(page.getByRole('group', { name: 'Account', exact: true }).getByRole('button', { name: 'Cash', pressed: true })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Category', exact: true }).getByRole('button', { name: 'Chai & eating out', pressed: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add ₹120 spend', exact: true }).click();
  await expect(page).toHaveURL(/#\/money\/spend$/);
  const entry = page.getByRole('link').filter({ has: page.getByText('chai', { exact: true }) });
  await expect(entry).toHaveCount(1);
  await expect(entry).toBeVisible();
  await page.getByRole('button', { name: 'Show amounts', exact: true }).click();
  await expect(entry.getByText('Cash', { exact: true })).toBeVisible();
  await expect(entry.getByText('₹120', { exact: true })).toBeVisible();
});

test('Capture records money received as a credit', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-01T12:25:00Z'));
  await page.goto(`${money}#/`);
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  await page.getByRole('textbox', { name: 'What do you want to add?' }).fill('got 500 from Rahul');
  await page.getByRole('button', { name: 'Spend', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Received', exact: true })).toBeChecked();
  await expect(page.getByLabel('From', { exact: true })).toHaveValue('Rahul');
  await page.getByRole('group', { name: 'Account', exact: true }).getByRole('button', { name: 'Cash', exact: true }).click();
  await page.getByRole('button', { name: 'Add ₹500 income', exact: true }).click();
  await expect(page).toHaveURL(/#\/money\/spend$/);
  await page.getByRole('button', { name: 'Show amounts', exact: true }).click();
  const entry = page.getByRole('link').filter({ has: page.getByText('Rahul', { exact: true }) });
  await expect(entry.getByText('+₹500', { exact: true })).toBeVisible();
});

for (const navigation of [
  { title: 'Money uses the active Beta palette for its primary action', flags: money, osNav: true },
  { title: 'Money uses the active Beta palette with classic navigation', flags: money + ',-osNav', osNav: false },
]) test(navigation.title, async ({ page }) => {
  await setBetaTesting(page);
  await page.goto(`${navigation.flags}#/settings?section=appearance`);
  const options = page.getByRole('radiogroup', { name: 'Colour theme', exact: true });
  await options.getByRole('radio', { name: 'Catppuccin Latte Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-colour-theme', 'catppuccin-latte-dark');
  await page.goto(`${navigation.flags}#/money`);
  await expect(page.locator('html')).toHaveAttribute('data-v7-beta', '');
  const mainNavigation = page.getByRole('navigation', { name: 'Main navigation' });
  if (navigation.osNav) {
    await expect(mainNavigation.getByRole('link')).toHaveCount(5);
    await mainNavigation.getByRole('link', { name: 'Study', exact: true }).click();
    const library = page.getByRole('navigation', { name: 'Study sections' }).getByRole('link', { name: 'Library', exact: true });
    await expect(library).toBeVisible();
    await expect(library).toHaveAttribute('href', '#/read');
    await page.goBack();
    await expect(page).toHaveURL(/#\/money$/);
  } else {
    await expect(mainNavigation.getByRole('link')).toHaveCount(6);
    const library = mainNavigation.getByRole('link', { name: 'Library', exact: true });
    await expect(library).toBeVisible();
    await expect(library).toHaveAttribute('href', '#/read');
  }
  await expect(page.locator('html')).toHaveAttribute('data-colour-theme', 'catppuccin-latte-dark');
  await page.getByRole('button', { name: 'Log money', exact: true }).click();
  await page.getByRole('textbox', { name: 'Amount (₹)', exact: true }).fill('120');
  const log = page.getByRole('button', { name: 'Add ₹120 spend', exact: true });
  await expect(log).toBeEnabled();
  const colours = await log.evaluate(element => {
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--v7-role-action-bg').trim();
    const probe = document.createElement('span');
    probe.style.color = accent;
    document.body.append(probe);
    const expected = getComputedStyle(probe).color;
    probe.remove();
    return { accent, expected, actual: getComputedStyle(element).backgroundColor };
  });
  expect(colours.accent).toMatch(/^#[a-f0-9]{6}$/i);
  expect(colours.actual).toBe(colours.expected);
});

for (const universal of [false, true]) {
  const dialog = universal ? 'Lemma bar' : 'Search Money';
  test(`Money search opens a holding and a merchant-filtered ledger in ${dialog}`, async ({ page }) => {
    await setBetaTesting(page);
    await page.goto(`${money}${universal ? '' : ',-universalSearch'}#/money`);
    const search = page.getByRole('button', { name: 'Search', exact: true });
    const moneySearch = page.getByRole('dialog', { name: dialog, exact: true });
    const field = moneySearch.getByRole('combobox', { name: 'Search', exact: true });
    await search.click();
    if (universal) {
      await expect(moneySearch.getByRole('button', { name: 'Money', exact: true })).toHaveAttribute('aria-pressed', 'true');
    } else {
      await expect(moneySearch.getByRole('group', { name: 'Money', exact: true })).toBeVisible();
    }
    await expect(moneySearch.getByRole('group', { name: 'Actions', exact: true })).toHaveCount(0);
    await field.fill('Nifty 50');
    if (universal) await expect(moneySearch.getByRole('group', { name: /^Money, \d+ results?$/ })).toBeVisible();
    await moneySearch.getByRole('option', { name: universal ? /^Nifty 50 index fund:/ : 'Nifty 50 index fund', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#/money/invest/h/${moneyId(501)}$`));
    await expect(page.getByRole('button', { name: /Nifty 50 index fund.*amount hidden/i })).toBeVisible();

    await search.click();
    await field.fill('Chai');
    const merchant = page.getByText(universal ? / this month$/ : 'Merchant', { exact: true });
    await moneySearch.getByRole('option').filter({ has: merchant, hasText: 'Chai' }).click();
    await expect(page).toHaveURL(new RegExp(`#/money/spend\\?merchant=${moneyId(24)}$`));
    await expect(page.getByRole('button', { name: 'Clear merchant filter' })).toBeVisible();
    await expect(page.getByText(/· 1 entry$/)).toBeVisible();
    await expect(page.getByRole('link').filter({ has: page.getByText('Groceries', { exact: true }) })).toHaveCount(0);
  });
}

test('recording a coarse stock level preserves its meaning and can be undone', async ({ page }) => {
  await page.goto(`${money}#/money/supplies/${moneyId(402)}`);
  const observation = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Last observation', exact: true }) });
  await expect(observation.getByText('1 litres', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Update stock', exact: true }).click();
  await page.getByRole('group', { name: 'Record stock level' }).getByRole('button', { name: 'Low', exact: true }).click();
  await expect(observation.getByText('Low', { exact: true })).toBeVisible();
  await expect(observation.getByText('0 litres', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(observation.getByText('1 litres', { exact: true })).toBeVisible();
});

test('Ask compares travel quotes and records actual times to the second', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-15T08:29:45+05:30'));
  await page.goto(`${money}#/money/ask`);
  await page.getByRole('button', { name: 'Cab or train?', exact: true }).click();
  await page.getByRole('button', { name: 'Ask Lemma', exact: true }).click();
  await expect(page.locator('input[name="neededOn"]')).toHaveValue('2027-01-15');
  await page.getByLabel('Leave at', { exact: true }).fill('08:30');
  await page.getByLabel('Arrive by', { exact: true }).fill('09:00');
  await page.getByLabel('Train cost (₹)', { exact: true }).fill('35');
  await page.getByLabel('Train time (minutes)', { exact: true }).fill('15');
  await page.getByLabel('Train delay buffer (minutes)', { exact: true }).fill('5');
  await page.getByLabel('Cab cost (₹)', { exact: true }).fill('280');
  await page.getByLabel('Cab time (minutes)', { exact: true }).fill('20');
  await page.getByLabel('Cab delay buffer (minutes)', { exact: true }).fill('5');
  await page.getByRole('button', { name: 'Ask Lemma', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose Train.', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Options checked', exact: true })).toBeVisible();
  await expect(page.getByText(/Estimated arrival 08:50/)).toBeVisible();
  await page.getByText('Show arrival times as a table', { exact: true }).click();
  await expect(page.getByRole('table', { name: 'Travel options' })).toBeVisible();
  await page.getByRole('button', { name: 'Train', exact: true }).click();
  await page.getByRole('button', { name: 'Add Leave block', exact: true }).click();
  await page.getByRole('link', { name: 'Open Leave block in Calendar', exact: true }).click();
  const edit = page.getByRole('dialog', { name: 'Edit time block', exact: true });
  await expect(edit.getByRole('textbox', { name: 'Calendar block title' })).toHaveValue('Leave');
  await expect(edit.getByRole('link', { name: 'Open travel decision in Money', exact: true })).toBeVisible();
  await page.clock.setFixedTime(new Date('2027-01-15T10:00:00+05:30'));
  await edit.getByRole('link', { name: 'Open travel decision in Money', exact: true }).click();
  await page.getByRole('button', { name: 'Record trip times', exact: true }).click();
  await page.getByLabel('Actual departure', { exact: true }).fill('08:29:50');
  await page.getByLabel('Actual arrival', { exact: true }).fill('08:57:17');
  await expect(page.getByRole('button', { name: 'Report individual legs' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Save trip times', exact: true }).click();
  const recorded = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Trip times', exact: true }) });
  await expect(recorded.getByText(/08:29:50/)).toBeVisible();
  await expect(recorded.getByText(/08:57:17/)).toBeVisible();
  await page.getByRole('button', { name: 'Edit trip times', exact: true }).click();
  await expect(page.getByLabel('Actual departure', { exact: true })).toHaveValue('08:29:50');
  await expect(page.getByLabel('Actual arrival', { exact: true })).toHaveValue('08:57:17');
});

test('saved meal quotes can be compared without re-entering their prices and open the full proof', async ({ page }) => {
  await page.goto(`${money}#/money/ask`);
  await page.getByRole('button', { name: 'Cheapest meal nearby?', exact: true }).click();
  await page.getByRole('button', { name: 'Ask Lemma', exact: true }).click();
  for (const [name, price] of [['Campus café', '120'], ['Library canteen', '180']]) {
    await page.getByRole('button', { name: 'Save a meal option', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'Save a meal option', exact: true });
    await editor.getByLabel('Name', { exact: true }).fill(name);
    await editor.getByLabel('Time (minutes)', { exact: true }).fill('20');
    await editor.getByLabel('Cost (₹)', { exact: true }).fill(price);
    await editor.getByRole('button', { name: 'Save option', exact: true }).click();
    await expect(editor).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: new RegExp(name) })).toBeChecked();
  }
  await page.getByRole('button', { name: 'Ask Lemma', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose Campus café.', exact: true })).toBeVisible();
  const all = page.getByRole('button', { name: 'Show all facts', exact: true });
  await expect(all).toHaveAttribute('aria-expanded', 'false');
  await all.click();
  await expect(all).toHaveAttribute('aria-expanded', 'true');
});
