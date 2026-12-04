import { expect, test } from '@playwright/test';
import { moneyId } from '../../src/data/money/persona';

const money = '/lemma/?demo=1&flags=v7Shell,money,moneySupplies,moneyInvest';

test('the spend header searches ledger entries within the current filters', async ({ page }) => {
  await page.goto(`${money}#/money/spend`);
  const summary = page.getByRole('region', { name: 'Spending summary' });
  await expect(summary).toContainText(/November so far.*4 entries/);
  await page.getByRole('button', { name: 'All accounts', exact: true }).click();
  const accounts = page.getByRole('dialog', { name: 'Filter by account', exact: true });
  await accounts.getByRole('button', { name: 'Cash', exact: true }).click();
  const chai = page.getByRole('link').filter({ has: page.getByText('Chai', { exact: true }) });
  await expect(chai).toBeVisible();
  await expect(summary).toContainText(/November so far.*1 entry/);
  await page.locator('header').getByRole('button', { name: 'Search', exact: true }).click();
  const search = page.getByRole('dialog', { name: 'Search entries', exact: true });
  await search.getByLabel('Merchant or note', { exact: true }).fill('groceries');
  await search.getByRole('button', { name: 'Search entries', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No entries in this view', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cash', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Clear search', exact: true }).click();
  await expect(summary).toContainText(/November so far.*1 entry/);
  await expect(chai).toBeVisible();
});

test('log money puts amount first, defaults to the recent category and supports a two-account transfer', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-28T18:00:00Z'));
  await page.goto(`${money}#/money/log`);
  const amount = page.getByLabel('Amount (₹)', { exact: true });
  await expect(amount).toBeFocused();
  await expect(page.getByRole('button', { name: 'Add spend', exact: true })).toBeDisabled();
  await expect(page.getByText('Shown as Chai & eating out', { exact: true })).toBeVisible();
  await amount.fill('45.25');
  await page.getByRole('button', { name: 'Add ₹45.25 spend', exact: true }).click();
  const today = page.locator('section.money-ledger-day').filter({ has: page.locator('time[datetime="2026-11-28"]') });
  await page.getByRole('button', { name: 'Show amounts', exact: true }).click();
  await expect(today.getByRole('heading')).toContainText('₹165.25');
  const fallback = today.getByRole('link').filter({ has: page.getByText('Chai & eating out', { exact: true }) });
  await expect(fallback.getByText('₹45.25', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Log money', exact: true }).click();
  await amount.fill('90');
  await page.getByRole('radio', { name: 'Transfer', exact: true }).click();
  await expect(page.getByRole('group', { name: 'From account', exact: true }).getByRole('button', { name: 'Cash', pressed: true })).toBeVisible();
  const target = page.getByRole('group', { name: 'To account', exact: true });
  await expect(target.getByRole('button', { name: 'Cash', exact: true })).toHaveCount(0);
  await target.getByRole('button', { name: 'UPI Lite', exact: true }).click();
  await page.getByRole('button', { name: 'Move ₹90', exact: true }).click();
  await expect(today.getByRole('link').filter({ has: page.getByText('Cash → UPI Lite', { exact: true }) })).toBeVisible();
  await page.getByRole('button', { name: 'Show amounts', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Spending summary' })).toContainText(/November so far.*₹2,950\.25\s*spent.*6 entries/);
  await expect(today.getByRole('heading')).toContainText('₹165.25');
});

test('Capture keeps a backdated entry in November after midnight in India', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-30T18:50:00Z'));
  await page.goto(`${money}#/`);
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  await page.getByRole('textbox', { name: 'What do you want to add?' }).fill('₹20 chai cash 2026-11-29');
  await page.getByRole('button', { name: 'Spend', exact: true }).click();
  await expect(page.locator('input[name="valueOn"]')).toHaveValue('2026-11-29');
  await page.getByRole('button', { name: 'Add ₹20 spend', exact: true }).click();
  const savedDay = page.locator('section.money-ledger-day').filter({ has: page.locator('time[datetime="2026-11-29"]') });
  await expect(savedDay.getByText('chai', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Log money', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Date', exact: true }).getByRole('button', { name: 'Today', pressed: true })).toBeVisible();
  await expect(page.locator('input[name="valueOn"]')).toHaveValue('2026-12-01');
});

test('a Journal example opens the question with editable purchase details and saves the answer', async ({ page }) => {
  await page.goto(`${money}#/money/decisions`);
  await expect(page.getByRole('heading', { name: 'Spending trials', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Should I buy ₹450 gel pens?', exact: true }).click();
  const question = page.getByLabel('What are you deciding?', { exact: true });
  await expect(question).toHaveValue('Should I buy ₹450 gel pens?');
  await expect(page.getByLabel('Item', { exact: true })).toHaveCount(0);
  await question.fill('Should I buy ₹450 gel pens on Amazon?');
  await page.getByRole('button', { name: 'Ask Lemma', exact: true }).click();
  await expect(page.getByLabel('Item', { exact: true })).toHaveValue('gel pens');
  await expect(page.getByLabel('Store', { exact: true })).toHaveValue('Amazon');
  const price = page.getByLabel('Price (₹)', { exact: true });
  await expect(price).toHaveValue('450');
  await expect(page.getByLabel('Category', { exact: true })).toHaveValue(moneyId(106));
  await expect(page.getByLabel('Already tracked in Supplies', { exact: true })).toBeHidden();
  await price.fill('465');
  await page.getByRole('button', { name: 'Ask Lemma', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lemma’s answer', exact: true })).toBeAttached();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/#\/money\/decisions$/);
  await page.getByRole('button', { name: 'Show amounts', exact: true }).click();
  const decision = page.getByRole('link').filter({ has: page.getByText('gel pens · Amazon', { exact: true }) });
  await expect(decision.getByText('₹465', { exact: true })).toBeVisible();
});
