import { expect, test } from '@playwright/test';
import { moneyId } from '../../src/data/money/persona';
import { setBetaTesting } from './helpers/beta';

const money = '/lemma/?demo=1&flags=v7Shell,money,moneySupplies,moneyInvest';

test('Money keeps the five destinations and masks figures again when a new view opens', async ({ page }) => {
  await page.goto(`${money}#/money`);
  await expect(page.getByRole('heading', { name: 'Money', exact: true })).toBeAttached();
  const hero = page.getByRole('button', { name: /safe to spend until.*amount hidden/i });
  await expect(hero).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link')).toHaveCount(5);
  expect(await page.content()).not.toContain('₹3,340');
  await hero.click();
  await expect(page.getByText('₹3,340', { exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Money', exact: true }).getByRole('link', { name: 'Spend' }).click();
  await page.getByRole('navigation', { name: 'Spend', exact: true }).getByRole('link', { name: 'Forecast' }).click();
  await expect(page.getByRole('button', { name: 'Show cash forecast' })).toBeVisible();
  await page.getByRole('button', { name: 'Show cash forecast' }).click();
  await page.getByText('Show as table', { exact: true }).click();
  await expect(page.getByRole('table', { name: 'Daily cash forecast' })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('Capture pre-fills a Money ledger entry and the saved entry appears in Spend', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-01T12:25:00Z'));
  await page.goto(`${money}#/`);
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  await page.getByRole('textbox', { name: 'What do you want to add?' }).fill('₹120 chai cash');
  await page.getByRole('button', { name: 'Spend', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Log spend', exact: true })).toBeAttached();
  await expect(page.getByLabel('Date', { exact: true })).toHaveValue('2026-11-28');
  await expect(page.getByLabel('Amount (₹)', { exact: true })).toHaveValue('120');
  await expect(page.getByLabel('Account', { exact: true })).not.toHaveValue('');
  await expect(page.getByRole('combobox', { name: 'Account', exact: true })).toHaveValue(moneyId(3));
  await expect(page.getByRole('combobox', { name: 'Category', exact: true })).toHaveValue(moneyId(101));
  await page.getByRole('button', { name: 'Add spend', exact: true }).click();
  await expect(page).toHaveURL(/#\/money\/spend$/);
  const entry = page.getByRole('link').filter({ has: page.getByText('chai cash', { exact: true }) });
  await expect(entry).toHaveCount(1);
  await expect(entry).toBeVisible();
  await page.getByRole('button', { name: 'Show amounts', exact: true }).click();
  await expect(entry.getByText(/^Cash · /)).toBeVisible();
  await expect(entry.getByText('−₹120', { exact: true })).toBeVisible();
});

test('Capture records money received as a credit', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-01T12:25:00Z'));
  await page.goto(`${money}#/`);
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  await page.getByRole('textbox', { name: 'What do you want to add?' }).fill('got 500 from Rahul');
  await page.getByRole('button', { name: 'Spend', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Received', exact: true })).toBeChecked();
  await expect(page.getByLabel('From · Optional', { exact: true })).toHaveValue('Rahul');
  await page.getByRole('combobox', { name: 'Account', exact: true }).selectOption(moneyId(3));
  await page.getByRole('button', { name: 'Record money received', exact: true }).click();
  await expect(page).toHaveURL(/#\/money\/spend$/);
  await page.getByRole('button', { name: 'Show amounts', exact: true }).click();
  const entry = page.getByRole('link').filter({ has: page.getByText('Rahul', { exact: true }) });
  await expect(entry.getByText('+₹500', { exact: true })).toBeVisible();
});

test('Money uses the active Beta palette for its primary action', async ({ page }) => {
  await setBetaTesting(page);
  await page.goto(`${money}#/settings?section=appearance`);
  const options = page.getByRole('radiogroup', { name: 'Colour theme', exact: true });
  await options.getByRole('radio', { name: 'Catppuccin Latte Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-colour-theme', 'catppuccin-latte-dark');
  await page.goto(`${money}#/money`);
  await expect(page.locator('html')).toHaveAttribute('data-v7-beta', '');
  const ask = page.getByRole('link', { name: 'Ask Lemma', exact: true });
  await expect(ask).toBeVisible();
  const colours = await ask.evaluate(element => {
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
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link')).toHaveCount(5);
});

test('Money search opens a holding and a merchant-filtered ledger with Beta testing enabled', async ({ page }) => {
  await setBetaTesting(page);
  await page.goto(`${money}#/money`);
  const search = page.getByRole('button', { name: 'Search', exact: true });
  const field = page.getByRole('combobox', { name: 'Search', exact: true });
  await search.click();
  await field.fill('Nifty 50');
  await page.getByRole('option', { name: 'Nifty 50 index fund', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/money/invest/h/${moneyId(501)}$`));
  await expect(page.getByRole('button', { name: /Nifty 50 index fund.*amount hidden/i })).toBeVisible();

  await search.click();
  await field.fill('Chai');
  await page.getByRole('option').filter({ has: page.getByText('Merchant', { exact: true }), hasText: 'Chai' }).click();
  await expect(page).toHaveURL(new RegExp(`#/money/spend\\?merchant=${moneyId(24)}$`));
  await expect(page.getByRole('button', { name: 'Clear merchant filter' })).toBeVisible();
  await expect(page.getByText(/^1 entry/)).toBeVisible();
  await expect(page.getByRole('link').filter({ has: page.getByText('Groceries', { exact: true }) })).toHaveCount(0);
});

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
  await page.getByRole('radio', { name: 'Cab or train?', exact: true }).click();
  await page.getByLabel('Travel date', { exact: true }).fill('2027-01-15');
  await page.getByLabel('Leave at', { exact: true }).fill('08:30');
  await page.getByLabel('Arrive by', { exact: true }).fill('09:00');
  await page.getByLabel('Train cost (₹)', { exact: true }).fill('35');
  await page.getByLabel('Train time (minutes)', { exact: true }).fill('15');
  await page.getByLabel('Train delay buffer (minutes)', { exact: true }).fill('5');
  await page.getByLabel('Cab cost (₹)', { exact: true }).fill('280');
  await page.getByLabel('Cab time (minutes)', { exact: true }).fill('20');
  await page.getByLabel('Cab delay buffer (minutes)', { exact: true }).fill('5');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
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
  await page.getByRole('radio', { name: 'What to eat?', exact: true }).click();
  for (const [name, price] of [['Campus café', '120'], ['Library canteen', '180']]) {
    await page.getByRole('button', { name: 'Save a meal option', exact: true }).click();
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.getByLabel('Time (minutes)', { exact: true }).fill('20');
    await page.getByLabel('Cost (₹)', { exact: true }).fill(price);
    await page.getByRole('button', { name: 'Save option', exact: true }).click();
    await expect(page.getByRole('checkbox', { name: new RegExp(name) })).toBeChecked();
  }
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose Campus café.', exact: true })).toBeVisible();
  const all = page.getByRole('button', { name: 'Show all facts', exact: true });
  await expect(all).toHaveAttribute('aria-expanded', 'false');
  await all.click();
  await expect(all).toHaveAttribute('aria-expanded', 'true');
});
