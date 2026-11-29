import { expect, test } from '@playwright/test';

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
  await page.goto(`${money}#/`);
  await page.getByRole('button', { name: 'Capture', exact: true }).click();
  await page.getByRole('textbox', { name: 'What do you want to add?' }).fill('₹120 chai cash');
  await page.getByRole('button', { name: 'Spend', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Log spend', exact: true })).toBeAttached();
  await expect(page.getByLabel('Amount (₹)', { exact: true })).toHaveValue('120');
  await expect(page.getByLabel('Account', { exact: true })).not.toHaveValue('');
  await page.getByRole('button', { name: 'Add spend', exact: true }).click();
  await expect(page.getByRole('link', { name: /chai cash/i })).toBeVisible();
});
