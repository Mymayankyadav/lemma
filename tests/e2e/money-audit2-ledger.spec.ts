import { expect, test, type Page } from '@playwright/test';
import type { MoneySnapshot, ProofCard } from '../../src/data/money/contract';
import { buildMoneyPersona, moneyId } from '../../src/data/money/persona';
import { setBetaTesting } from './helpers/beta';

const demo = '/lemma/?demo=1&flags=v7Shell,money,moneySupplies,moneyInvest,-v8Look';
test.use({ viewport: { width: 360, height: 844 }, hasTouch: true });

async function seedMoney(page: Page, state: MoneySnapshot) {
  await page.addInitScript(state => sessionStorage.setItem('lemma.money-demo.v1:default', JSON.stringify({ state })), state);
}

test('Spend groups days in one card, omits repeated totals and keeps category split private', async ({ page }) => {
  await page.goto(`${demo}#/money/spend`);
  const summary = page.getByRole('region', { name: 'Spending summary' });
  await expect(summary).toContainText('November so far');
  await expect(summary.getByRole('list', { name: 'Spending by category' })).toHaveCount(0);
  const show = page.getByRole('button', { name: 'Show amounts', exact: true });
  await expect(show).toHaveCount(1);
  await show.click();
  const split = summary.getByRole('list', { name: 'Spending by category' });
  await expect(split).toContainText('Food & groceries ₹1,545');
  await expect(split).toContainText('Stationery ₹1,240');
  await expect(split).toContainText('Chai & eating out ₹120');
  const ledgerCard = page.locator('.v7-card.money-entry-list');
  await expect(ledgerCard).toHaveCount(1);
  await expect(ledgerCard.locator('.money-ledger-day')).toHaveCount(4);
  await expect(ledgerCard.locator('.money-ledger-heading .money-number')).toHaveCount(0);
  await expect(ledgerCard.getByRole('link', { name: /Campus stationery/ }).locator('svg.lucide-notebook')).toBeVisible();
  const filters = page.getByRole('group', { name: 'Entry filters' });
  await expect.poll(() => filters.evaluate(group => Array.from(group.children, child => child.getBoundingClientRect().top).every(top => top === group.firstElementChild?.getBoundingClientRect().top))).toBe(true);
  await filters.getByRole('button', { name: 'More entry filters' }).click();
  await expect(page.getByRole('dialog', { name: 'More entry filters' })).toBeVisible();
});

test('Spend’s category split covers all pages in the period', async ({ page }) => {
  const state = buildMoneyPersona();
  const first = state.entries.find(entry => entry.merchantText === 'Chai')!;
  state.entries = [...Array.from({ length: 50 }, (_, i) => ({ ...first, id: moneyId(900 + i), amountMinor: -100, splits: [] })),
    { ...first, id: moneyId(899), valueOn: '2026-11-01', amountMinor: -5_000, categoryId: moneyId(106), splits: [] }];
  await seedMoney(page, state);
  await page.goto(`${demo}#/money/spend`);
  await page.getByRole('button', { name: 'Show amounts', exact: true }).click();
  const split = page.getByRole('list', { name: 'Spending by category' });
  await expect(split).toContainText('Chai & eating out ₹50');
  await expect(split).toContainText('Stationery ₹50');
  await page.getByRole('button', { name: 'More entries' }).click();
  await expect(split).toContainText('Stationery ₹50');
  await expect(page.locator('.money-ledger-heading .money-number')).toHaveCount(0);
});

test('Invest labels the allocation and uses a switch with warning-coloured drift', async ({ page }) => {
  await setBetaTesting(page);
  await page.goto(`${demo}#/money/invest`);
  const portfolio = page.getByRole('button', { name: /^Portfolio value/ });
  await expect(portfolio).toHaveAttribute('data-v7-state', 'card');
  await page.getByRole('button', { name: 'Show amounts', exact: true }).click();
  const legend = page.getByRole('list', { name: 'Whole portfolio allocation' });
  await expect(legend.getByRole('listitem')).toHaveCount(3);
  await expect(legend).toContainText('Equity');
  await expect(legend).toContainText('Debt');
  await expect(legend).toContainText('Gold');
  await expect(page.getByRole('heading', { name: 'Allocation vs your targets' })).toHaveCSS('font-family', /Instrument Sans/);
  await expect(page.getByRole('heading', { name: 'Holdings', exact: true })).toHaveCSS('font-family', /Newsreader/);
  await expect(page.getByText('14.7 pts under target', { exact: true })).toHaveAttribute('data-tone', 'warning');
  await expect(page.getByText('≈ +₹1.47 L to target', { exact: true })).toBeVisible();
  const scope = page.getByRole('switch', { name: 'Only what I can move' });
  await expect(scope).not.toBeChecked();
  await scope.check();
  await expect(page.getByRole('list', { name: 'Movable holdings allocation' })).toBeVisible();
});

test('Stock gives near-expiry items one warning and hides Use first when there is one', async ({ page }) => {
  await page.goto(`${demo}#/money/supplies`);
  await expect(page.getByRole('heading', { name: 'Stock', exact: true }).first()).toBeAttached();
  const milk = page.locator('.money-supply-row').filter({ hasText: 'Milk' });
  await expect(milk.getByText('Use soon')).toHaveAttribute('data-tone', 'warning');
  await expect(milk.getByText('Enough', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Stock' }).getByRole('link', { name: 'Use first' })).toHaveCount(0);
});

test('Stock adds Use first when multiple items need it', async ({ page }) => {
  const state = buildMoneyPersona();
  const rice = state.supplies.find(item => item.label === 'Rice')!;
  rice.expiresOn = '2026-11-29';
  await seedMoney(page, state);
  await page.goto(`${demo}#/money/supplies`);
  await page.getByRole('navigation', { name: 'Stock' }).getByRole('link', { name: 'Use first' }).click();
  const urgent = page.locator('.money-supply-row');
  await expect(urgent).toHaveCount(2);
  await expect(urgent.first()).toContainText('Rice');
  await expect(urgent.last()).toContainText('Milk');
});

test('Accounts keeps action heights even and places full card payment details inside the account', async ({ page }) => {
  await page.goto(`${demo}#/money/accounts`);
  await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
  const add = page.getByRole('link', { name: 'Add account', exact: true });
  const importAction = page.getByRole('link', { name: 'Import', exact: true });
  await expect(add).toBeVisible();
  await expect(importAction).toBeVisible();
  expect((await add.boundingBox())?.height).toBe((await importAction.boundingBox())?.height);
  await expect(add).toHaveCSS('white-space', 'nowrap');
  await expect(importAction).toHaveCSS('white-space', 'nowrap');
  const card = page.getByRole('link', { name: /^ICICI card/ });
  await expect(card.locator('.money-entry-icon')).toBeVisible();
  await expect(card.locator('.money-account-card-summary > span')).toHaveCount(2);
  await expect(card).toContainText('Usual payment date');
  const date = card.getByText('Usual payment date Sat 5 Dec', { exact: true });
  await expect(date).toBeVisible();
  expect(await date.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await expect(card).not.toContainText('Statement payment details unavailable');
  await card.click();
  await expect(page.getByText('Statement payment details unavailable', { exact: true })).toBeVisible();
});

test('Import uses the app account picker and can unlock a password-protected PDF', async ({ page }) => {
  await page.goto(`${demo}#/money/import`);
  await page.getByRole('button', { name: 'Statement account: Choose account' }).click();
  await page.getByRole('dialog', { name: 'Statement account' }).getByRole('radio', { name: /^HDFC Savings/ }).click();
  await expect(page.getByRole('button', { name: /^Statement account: HDFC Savings/ })).toBeVisible();
  await expect(page.getByText('Choose a statement', { exact: true })).toBeVisible();
  await expect(page.getByText('Lemma reads the file on this device and saves only the extracted statement data for review.')).toBeVisible();
  await page.locator('input[type=file]').setInputFiles('tests/e2e/fixtures/locked-money-statement.pdf');
  const preview = page.getByRole('button', { name: 'Preview statement' });
  const password = page.getByLabel('PDF password', { exact: true });
  await expect(password).toHaveCount(0);
  await preview.click();
  await expect(password).toBeFocused();
  await expect(password).toHaveAttribute('type', 'password');
  await password.fill('wrong-password');
  await preview.click();
  await expect(page.getByRole('alert')).toContainText('That password could not open the statement.');
  await expect(password).toHaveValue('');
  await password.fill('example-only');
  await preview.click();
  await expect(page.getByRole('heading', { name: 'Statement proof', exact: true }).first()).toBeAttached();
});

test('Log shows a rupee prefix and uses the same style for its field labels', async ({ page }) => {
  await page.goto(`${demo}#/money/log`);
  const amount = page.getByLabel('Amount (₹)', { exact: true });
  await expect(amount).toBeFocused();
  await expect(amount).toHaveValue('');
  await expect(page.locator('.money-amount-prefix')).toHaveText('₹');
  const appearance = await page.locator('.money-log-fields').evaluate(form => {
    const labelStyles = [...form.querySelectorAll('.v7-field-group > label, .money-choice-field legend, .money-date-choices legend')]
      .map(label => { const { color, fontSize, fontWeight } = getComputedStyle(label); return `${color}/${fontSize}/${fontWeight}`; });
    const size = parseFloat(getComputedStyle(form.querySelector('.money-amount-input')!).fontSize);
    return { labelStyles, size };
  });
  expect(new Set(appearance.labelStyles).size).toBe(1);
  expect(appearance.size).toBeGreaterThanOrEqual(40);
});

test('Ask shows safe-to-spend context and at most three masked recent decisions', async ({ page }) => {
  const state = buildMoneyPersona();
  state.decisions = Array.from({ length: 4 }, (_, index): ProofCard => ({ id: moneyId(890 + index), version: 1, code: `D-${index + 1}`, kind: 'purchase',
    title: `Lunch option ${index + 1} for ₹875`, status: 'evaluated', verdict: 'buy', summary: 'Purchase check', amountMinor: 87_500,
    currency: 'INR', asOf: `2026-11-${25 + index}T12:00:00Z`, watermark: state.watermark, expiresAt: '2026-11-30T12:00:00Z', grade: 'estimated',
    facts: [], options: [], rules: [], assumptions: [], questions: [], chosenKey: null, evidenceIds: [] }));
  await seedMoney(page, state);
  await page.goto(`${demo}#/money/ask`);
  const question = page.getByLabel('What are you deciding?', { exact: true });
  await expect(question).toHaveCSS('resize', 'none');
  const context = page.getByRole('region', { name: 'Money context' });
  await expect(context).toContainText('safe to spend until');
  await expect(context).toContainText('Reserve');
  const recent = page.locator('.money-section').filter({ has: page.getByRole('heading', { name: 'Recent decisions' }) });
  await expect(recent.getByRole('link')).toHaveCount(3);
  await expect(recent.getByRole('link').first()).toContainText('Lunch option 4');
  await expect(recent.getByRole('link').last()).toContainText('Lunch option 2');
  await expect(recent).not.toContainText('₹875');
  await page.getByRole('button', { name: 'Show amounts', exact: true }).click();
  await expect(context).toContainText('₹3,300');
  await expect(context).toContainText('₹10,000');
  await expect(recent.getByRole('link').first()).toContainText('₹875');
});
