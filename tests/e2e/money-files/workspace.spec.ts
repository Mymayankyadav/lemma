import { expect, test, type Page } from '@playwright/test';
import { buildMoneyPersona, emptyMoneySnapshot, MONEY_PERSONA_AS_OF } from '../../../src/data/money/persona';
import { demoMoneyStorage } from '../../fixtures/os-f6-money';

const path = (on: boolean, route = '/money') =>
  '/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,money,moneySupplies,moneyInvest,' + (on ? '' : '-') + 'moneyWorkspace#' + route;
async function prepare(page: Page, mode: 'day' | 'night', snapshot = buildMoneyPersona()) {
  await page.clock.install({ time: new Date(MONEY_PERSONA_AS_OF) });
  await page.addInitScript(({ mode, state, key }) => {
    localStorage.setItem('lemma.ui', JSON.stringify({ mode }));
    if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, JSON.stringify({ state }));
  }, { mode, state: snapshot, key: demoMoneyStorage });
  await page.goto(path(true));
  await expect(page.locator('main.mw-home')).toBeVisible();
}
for (const width of [390, 1180]) for (const mode of ['day', 'night'] as const) {
  test.describe('Money home ' + width + ' ' + mode, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 820 }, colorScheme: mode === 'day' ? 'light' : 'dark' });
    test('ordered widgets, privacy and keyboard layout editing at 200% text', async ({ page }) => {
      await prepare(page, mode);
      await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      const home = page.locator('main.mw-home');
      const grid = home.getByRole('region', { name: 'Money widgets' });
      await expect(grid.getByRole('heading')).toHaveText(['Available this week', 'Spending', 'Inventory']);
      await expect(grid.getByText('Amount hidden', { exact: true })).toHaveCount(3);
      expect(await grid.ariaSnapshot()).not.toMatch(/₹|HDFC|ICICI|in stock|\d+ item/);
      expect(await grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(width === 390 ? 1 : 2);
      await expect(home.getByRole('link', { name: 'Attach', exact: true })).toHaveAttribute('href', /money\/receipt/);
      await expect(home.getByRole('link', { name: 'Log money' })).toHaveAttribute('href', /money\/log/);
      await home.getByRole('button', { name: 'Edit', exact: true }).press('Enter');
      await expect(home.getByRole('button', { name: 'Move up Available this week' })).toBeDisabled();
      await expect(home.getByRole('button', { name: 'Move down Inventory' })).toBeDisabled();
      await home.getByRole('button', { name: 'Move up Inventory' }).press('Enter');
      await expect(home.locator('ol h2')).toHaveText(['Available this week', 'Inventory', 'Spending']);
      const buttons = home.locator('ol button');
      expect(await buttons.evaluateAll(nodes => nodes.every(el => el.getBoundingClientRect().height >= 48 && el.scrollWidth <= el.clientWidth + 1))).toBe(true);
      await home.getByRole('button', { name: 'Cancel' }).click();
      await expect(grid.getByRole('heading')).toHaveText(['Available this week', 'Spending', 'Inventory']);
    });
  });
}
test('undo, remove, restore display settings, original detail link and flag rollback', async ({ page }) => {
  await prepare(page, 'night');
  const home = page.locator('main.mw-home');
  const action = (name: string) => home.getByRole('button', { name, exact: true });
  await action('Edit').click();
  await action('Move up Inventory').click();
  await action('Save layout').click();
  await expect(home.locator('[data-widget] h2')).toHaveText(['Available this week', 'Inventory', 'Spending']);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(home.locator('[data-widget] h2')).toHaveText(['Available this week', 'Spending', 'Inventory']);
  await action('Edit').click();
  await action('Edit Inventory').click();
  await home.getByText('Compact', { exact: true }).click();
  await action('Apply settings').click();
  await action('Remove Inventory').click();
  await action('Save layout').click();
  await page.reload();
  await expect(home.locator('[data-widget] h2')).toHaveText(['Available this week', 'Spending']);
  await action('All Money tools').click();
  await home.getByText('Inventory', { exact: true }).click();
  await expect(page).toHaveURL(/#\/money\/supplies$/);
  await expect(page.locator('main.money-page').getByRole('heading', { name: 'Inventory' }).first()).toBeAttached();
  await page.goBack();
  await action('Add widget').click();
  await home.getByText('Inventory', { exact: true }).click();
  await expect(home.getByRole('radio', { name: 'Compact' })).toBeChecked();
  await action('Add to Money').click();
  await expect(home.locator('[data-widget=inventory]')).toBeVisible();
  await page.goto(path(false));
  await expect(page.locator('main[data-view=overview]')).toBeVisible();
  await expect(home).toHaveCount(0);
  await page.goto(path(false, '/money/supplies'));
  await expect(page.locator('main.money-page').getByRole('heading', { name: 'Stock' }).first()).toBeAttached();
  await page.goto(path(true).replace(',v12Look', ',-v12Look'));
  await expect(page.locator('main[data-view=overview]')).toBeVisible();
  await expect(home).toHaveCount(0);
});
test('empty account, offline use and layout reset do not invent a balance', async ({ page }) => {
  await prepare(page, 'day', emptyMoneySnapshot('demo', MONEY_PERSONA_AS_OF));
  const home = page.locator('main.mw-home');
  await expect(home.getByRole('link', { name: 'Add an account' })).toBeVisible();
  await expect(home).not.toContainText('₹0');
  await page.context().setOffline(true);
  await expect(home.getByText('Offline', { exact: true })).toBeVisible();
  await home.getByRole('button', { name: 'Add widget', exact: true }).click();
  await home.getByText('Available this week', { exact: true }).click();
  await home.getByRole('button', { name: 'Add to Money' }).click();
  await expect(home.locator('[data-widget=available]')).toContainText('Add an account');
  await home.getByRole('button', { name: 'Edit', exact: true }).click();
  await home.getByRole('button', { name: 'Reset layout' }).click();
  await home.getByRole('button', { name: 'Save layout' }).click();
  await expect(home.locator('[data-widget]')).toHaveCount(0);
});
