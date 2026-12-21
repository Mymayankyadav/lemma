import { expect, test, type Page } from '@playwright/test';
import { buildMoneyPersona, emptyMoneySnapshot, moneyId } from '../../../src/data/money/persona';
import { demoMoneyStorage } from '../../fixtures/os-f6-money';

const time = '2026-12-16T03:50:00.000Z';
const url = '/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,money,moneyInvest,moneyTerms,moneyWorkspace#/money';
function money() {
  const example = buildMoneyPersona();
  const s = emptyMoneySnapshot('demo', time);
  s.settings.blurAmounts = false;
  s.settings.reserveMinor = 500_000;
  s.accounts = [
    { ...example.accounts[0], label: 'River', mask: '0042', balanceMinor: 1_880_000, availableMinor: 1_880_000, asOf: time },
    { ...example.accounts[0], id: moneyId(7), label: 'Term deposit', mask: '1271', kind: 'fd', liquidity: 'locked',
      balanceMinor: 2_500_000, availableMinor: 0, asOf: time, includeInAvailable: false },
  ];
  s.obligations = [{ ...example.obligations[0], amountMinor: 950_000, label: 'Rent', dueOn: '2026-12-20' }];
  s.holdings = [
    { ...example.holdings[0], label: 'Index fund', valueMinor: 8_460_000, costMinor: 8_000_000,
      asOf: '2026-12-14T08:00:00Z', grade: 'stale' },
    { ...example.holdings.at(-1)!, accountId: moneyId(7), costMinor: 2_500_000, valueMinor: 2_500_000,
      asOf: time, lockedUntil: '2026-12-19' },
  ];
  return s;
}
async function prepare(page: Page, mode: 'day' | 'night', state = money()) {
  await page.clock.install({ time: new Date(time) });
  await page.addInitScript(({ mode, key, state }) => {
    localStorage.setItem('lemma.ui', JSON.stringify({ mode }));
    sessionStorage.setItem(key, JSON.stringify({ state }));
  }, { mode, state, key: demoMoneyStorage });
  await page.goto(url);
  await expect(page.locator('main.mw-home')).toBeVisible();
}
for (const width of [390, 1180]) for (const mode of ['day', 'night'] as const) {
  test.describe('Money explanations ' + width + ' ' + mode, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 820 }, colorScheme: mode === 'day' ? 'light' : 'dark' });
    test('opens the calculation, distinct quotes and maturity with keyboard and masked rollback', async ({ page }) => {
      await prepare(page, mode);
      await page.addStyleTag({ content: 'html{font-size:200% !important}' });
      const main = page.locator('main.mw-home');
      const cash = main.locator('[data-widget=available]');
      await expect(cash).toContainText('₹4,300');
      await expect(cash.getByRole('img')).toHaveAccessibleName(/Spendable accounts ₹18,800.*Unpaid bills ₹9,500.*Your buffer ₹5,000.*Remaining ₹4,300/);
      await cash.press('Enter');
      const detail = main.locator('.mw-explanation');
      await expect(detail).toContainText('Through Sunday · 20 Dec');
      await expect(detail.locator('.mw-total')).toHaveText('₹4,300');
      await expect(detail.getByRole('link', { name: /Spendable accounts/ })).toHaveAttribute('href', /money\/accounts/);
      await expect(detail.getByRole('link', { name: /Unpaid bills/ })).toHaveAttribute('href', /money\/bills/);
      await expect(detail.getByRole('link', { name: /Your buffer/ })).toHaveAttribute('href', /money\/settings/);
      await expect(detail.getByRole('link', { name: /Remaining/ })).toHaveAttribute('href', /money\/forecast/);
      await expect(detail).toContainText('River ••42');
      await expect(detail).toContainText('09:20');
      await main.getByRole('button', { name: 'Hide amounts' }).click();
      await expect(main.getByText('Amount hidden', { exact: true })).toBeVisible();
      expect(await main.ariaSnapshot()).not.toMatch(/₹|River|09:20|Rent/);
      await main.getByRole('button', { name: 'Show amounts' }).click();
      await detail.getByRole('link', { name: 'Investments', exact: true }).click();
      await expect(detail).toContainText('14 Dec');
      await expect(detail.locator('.mw-total')).toHaveText('₹84,600');
      await expect(detail).toContainText('₹80,000');
      await expect(detail).toContainText('₹4,600');
      await expect(detail).toContainText('Update');
      await detail.getByRole('link', { name: 'Deposits', exact: true }).click();
      await expect(detail.locator('.mw-total')).toHaveText('₹25,000');
      await expect(detail).toContainText('3 days until the next maturity');
      await expect(detail.locator('article')).toHaveCount(1);
      await expect(detail.getByRole('link', { name: /Available now/ })).toContainText('₹0');
      await expect(main.getByRole('button', { name: 'Edit widget' })).toBeVisible();
      await detail.getByRole('link', { name: /Interest due.*Check terms/ }).click();
      await expect(page.getByRole('dialog', { name: 'Check terms' })).toBeVisible();
    });
  });
}
test('marks the cause of a shortfall, omits the bar and requires missing cost', async ({ page }) => {
  const state = money();
  state.accounts[0].availableMinor = 500_000;
  state.holdings[0].costKnown = false;
  await prepare(page, 'day', state);
  const main = page.locator('main.mw-home');
  await main.locator('[data-widget=available]').click();
  await expect(main.getByText('Shortfall ₹9,500', { exact: true }).first()).toBeVisible();
  await expect(main.getByRole('link', { name: /Unpaid bills.*Causes shortfall/ })).toBeVisible();
  await expect(main.locator('.mw-track')).toHaveCount(0);
  await main.getByRole('link', { name: 'Investments', exact: true }).click();
  await expect(main).toContainText('Add cost to see this');
});
