import { expect, test, type Page } from '@playwright/test';
import { buildMoneyPersona, MONEY_PERSONA_AS_OF, moneyId } from '../../../src/data/money/persona';
import { demoMoneyStorage } from '../../fixtures/os-f6-money';

const url = (route: string, on = true) =>
  '/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,money,moneyInvest,-moneyWorkspace,' + (on ? '' : '-') + 'moneyTerms#/money/accounts' + route;
const detail = '/' + moneyId(1);
async function prepare(page: Page, mode: 'day' | 'night') {
  const snapshot = buildMoneyPersona();
  snapshot.settings.blurAmounts = false;
  snapshot.accounts[0].label = 'River savings';
  await page.clock.install({ time: new Date(MONEY_PERSONA_AS_OF) });
  await page.addInitScript(({ mode, key, snapshot }) => {
    localStorage.setItem('lemma.ui', JSON.stringify({ mode }));
    if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, JSON.stringify({ state: snapshot }));
  }, { mode, key: demoMoneyStorage, snapshot });
}
for (const width of [390, 1180]) for (const mode of ['day', 'night'] as const) {
  test.describe('Check terms ' + width + ' ' + mode, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 820 }, colorScheme: mode === 'day' ? 'light' : 'dark' });
    test('a bank name is a draft, only named approvals write and a revision preserves the ledger', async ({ page }) => {
      await prepare(page, mode);
      await page.goto(url(''));
      await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      const main = page.locator('main.money-page');
      const before = await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!).state, demoMoneyStorage);
      const name = main.getByLabel('Bank or product');
      await name.fill('River');
      await name.press('Enter');
      await expect(main.getByText('Draft — add the product to estimate interest')).toBeVisible();
      await main.getByRole('link', { name: /Check terms · River/ }).click();
      const sheet = page.getByRole('dialog', { name: 'Check terms' });
      await expect(sheet.getByText('Draft', { exact: true })).toBeVisible();
      await expect(sheet).not.toContainText('₹');
      await sheet.getByRole('button', { name: 'Add product terms' }).click();
      const field = (name: string) => sheet.getByLabel(name, { exact: true });
      const fillSource = async (from: string, rate: string) => {
        await field('Document date').fill('2026-11-01');
        await field('Retrieved').fill('2026-11-20');
        await field('Source page').fill('4');
        await field('Supporting passage · this session only').fill('Daily on closing balances.');
        await field('Effective from').fill(from);
        await field('Yearly rate (%)').fill(rate);
        await field('Yearly rate (%)').press('Enter');
        await sheet.getByRole('button', { name: 'Preview terms' }).click();
        await expect(sheet.getByText('Changed — review')).toBeVisible();
        await sheet.getByRole('button', { name: 'Review change' }).click();
      };
      await field('Issuer').fill('River');
      await field('Product').fill('Savings');
      await fillSource('2026-11-01', '3.65');
      const versions = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('lemma.money.terms.default') ?? '[]'));
      expect(await versions()).toHaveLength(0);
      await sheet.getByRole('button', { name: 'Approve terms' }).click();
      await expect(sheet.getByText('Terms approved. Earlier versions are kept in history.')).toBeVisible();
      expect(await versions()).toHaveLength(1);
      await sheet.locator('summary').filter({ hasText: 'Retrieved' }).click();
      await expect(sheet.getByText('Daily on closing balances.')).toBeVisible();
      await sheet.getByRole('button', { name: 'Revise terms' }).click();
      await fillSource('2026-11-15', '4.38');
      await expect(sheet.getByText(/Estimated difference/)).toBeVisible();
      expect(await versions()).toHaveLength(1);
      await sheet.getByRole('button', { name: 'Approve terms' }).click();
      await expect(sheet.getByText(/Through 14 Nov · 3.65% yearly/)).toBeVisible();
      await expect(sheet.getByText(/From 15 Nov · 4.38% yearly/)).toBeVisible();
      const history = await versions();
      expect(history).toHaveLength(2);
      expect(history[1].rule.replaces).toEqual([history[0].id]);
      expect(JSON.stringify(history)).not.toContain('Daily on closing balances.');
      const after = await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!).state, demoMoneyStorage);
      expect(after.accounts).toEqual(before.accounts);
      expect(after.entries).toEqual(before.entries);
    });
  });
}
test('terms off preserves the original Interest and Accounts screens', async ({ page }) => {
  await prepare(page, 'day');
  await page.goto(url(detail, false));
  await expect(page.getByRole('button', { name: 'Project interest' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check terms' })).toHaveCount(0);
  await page.goto(url('', false));
  await expect(page.getByRole('heading', { name: 'Accounts' }).first()).toBeVisible();
  await expect(page.getByLabel('Bank or product')).toHaveCount(0);
});
