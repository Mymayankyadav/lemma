import { expect, test } from '@playwright/test';
import { setBetaTesting } from './helpers/beta';

const demo = '/lemma/?demo=1&flags=v7Shell,money,moneyInvest,moneySupplies,moneyAdvanced,-v8Look';
const labels = ['Today', 'Sat', 'Sun', 'Mon 30', 'Tue 1', 'Wed', 'Thu 3'];

test.use({ locale: 'en-IN', timezoneId: 'Asia/Kolkata', viewport: { width: 390, height: 844 } });

test('the Outlook explains the salary dependency and leads to the Strict option', async ({ page }) => {
  await setBetaTesting(page);
  await page.goto(demo + '#/money');
  const outlook = page.getByRole('region', { name: 'Safe to spend until Thu 3 Dec' });
  const warning = outlook.locator('.money-forecast-assumption');
  const show = page.getByRole('button', { name: 'Show amounts', exact: true });
  await expect(outlook).toBeVisible();
  await expect(warning).toContainText('If income is late');
  await expect(outlook.locator('.money-cash-svg')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Log spend', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Ask Lemma before you buy', exact: true })).toHaveCount(1);

  await show.click();
  await expect(outlook.locator('.money-overview-amount')).toHaveText('≈ ₹3,300');
  await expect(outlook.locator('.money-overview-context')).toContainText('₹550 a day for 6 days');
  await expect(warning).toContainText('Counts on Salary arriving by Tue 1 Dec');
  await expect(warning).toContainText('₹2,590 short');
  await expect(outlook.getByRole('link', { name: 'Open cash forecast' })).toHaveCount(1);
  const breakdown = outlook.locator('.money-forecast-breakdown');
  await breakdown.getByText('How we got this').click();
  await expect(breakdown.getByText('Assumes', { exact: true })).toBeVisible();
  await expect(breakdown.locator('.money-forecast-breakdown-total dd')).toHaveText('₹3,340');
  await expect(breakdown).toContainText('Shown rounded as ≈ ₹3,300');

  await warning.getByRole('link', { name: 'Plan for that' }).click();
  await expect(page).toHaveURL(/#\/money\/forecast#forecast-confidence$/);
  const confidence = page.getByRole('heading', { name: 'How careful should Lemma be?' });
  await expect(confidence).toBeFocused();
  await expect(page.getByRole('radio', { name: 'Careful 95%' })).toBeChecked();
  await expect(page.getByText('Strict accounts for what could happen if income arrives late.', { exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: /Cash through/ })).toHaveCount(0);
  await show.click();
  await expect(page.getByRole('radio', { name: 'Careful 95%' })).toHaveAccessibleDescription('≈ ₹3,300');
  await expect(page.getByText('Why Strict leaves nothing to spend', { exact: true })).toBeVisible();
  await expect(page.getByText(/With Salary delayed, cash reaches or falls below the reserve/)).toBeVisible();

  const summary = page.locator('.money-cash-summary');
  await expect(summary.locator('dl > div')).toHaveCount(5);
  await expect(summary.locator('dl')).toContainText('≈ ₹75,100');
  await expect(summary.locator('dl')).toContainText('≈ ₹59,200');
  await expect(summary.locator('dl')).toContainText('≈ −₹2,590');
  await expect(summary.locator('dl')).not.toContainText(/\.\d{2}/);
  await summary.getByText('Show as table', { exact: true }).click();
  const exact = summary.getByRole('table', { name: 'Daily cash forecast' });
  await expect(exact.getByRole('row', { name: /safe to spend/i })).toContainText('₹3,340');
  await expect(exact.getByRole('row', { name: /Thu 3 Dec/ })).toContainText('−₹2,590.40');
  await page.getByRole('radio', { name: 'Strict 99%' }).check();
  await expect(exact.getByRole('row', { name: /safe to spend/i })).toContainText('₹0');
  await expect(page.locator('.money-cash-bracket-label')).toContainText(/below reserve/i);
  await page.getByRole('button', { name: 'Hide amounts', exact: true }).click();
  await expect(exact).toHaveCount(0);
  await expect(page.locator('.money-cash-svg')).toHaveCount(0);
  expect(await page.content()).not.toMatch(/₹3,300|₹3,340|₹75,100|₹59,200|₹2,590/);
});

for (const width of [360, 390, 412]) {
  test(`the Outlook keeps its figure size and labels every date at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await setBetaTesting(page);
    await page.goto(demo + '#/money');
    await page.getByRole('button', { name: 'Show amounts', exact: true }).click();
    const outlook = page.locator('.money-outlook');
    const amount = outlook.locator('.money-overview-amount');
    expect(await amount.evaluate(node => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(40);
    await expect(page.locator('.money-figures > .v7-card[data-v7-state="card"]')).toHaveCount(4);
    const solid = await page.locator('.money-overview-amount, .money-forecast-assumption, .money-cash-figure, .money-overview-metric, .money-overview .money-list').evaluateAll(nodes => {
      const canvas = document.createElement('canvas');
      const paint = canvas.getContext('2d')!;
      return nodes.every(node => {
        const card = node.closest('.v7-card');
        if (!card) return false;
        paint.clearRect(0, 0, 1, 1);
        paint.fillStyle = getComputedStyle(card).backgroundColor;
        paint.fillRect(0, 0, 1, 1);
        return paint.getImageData(0, 0, 1, 1).data[3] === 255;
      });
    });
    expect(solid).toBe(true);
    const dates = outlook.locator('svg [data-cash-date]');
    await expect(dates).toHaveText(labels);
    await expect.poll(() => dates.evaluateAll(nodes => nodes.every((node, index) => index === 0 ||
      node.getBoundingClientRect().left >= nodes[index - 1].getBoundingClientRect().right + 1))).toBe(true);
    const plot = outlook.locator('.money-cash-svg');
    await expect(plot.locator('.money-cash-overflow-up text')).toHaveText('↑ ₹75k Tue · ₹59k Thu');
    await expect(plot.locator('.money-cash-overflow-down text')).toHaveText('↓ ≈ −₹2,590 if late');
    const bracket = plot.locator('[data-cash-bracket]');
    await expect(bracket).toHaveAttribute('data-cash-bracket', '2026-11-30');
    const onPoint = await bracket.evaluate(path => {
      const chart = path.closest('svg')!;
      const dot = chart.querySelector('.money-cash-decision')!;
      const tick = chart.querySelector(`[data-cash-date="${path.getAttribute('data-cash-bracket')}"]`)!;
      const x = dot.getAttribute('cx');
      return x === tick.getAttribute('x') && path.getAttribute('d')!.includes(`M${x},`);
    });
    expect(onPoint).toBe(true);
    await expect(plot.locator('.money-cash-bracket-label')).toHaveText('₹3,340');
    await expect(plot).toHaveAccessibleName(/₹3,340 above reserve/);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

for (const width of [360, 1440]) {
  test(`Forecast labels and event targets fit at ${width}px and 130% text`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await setBetaTesting(page);
    await page.goto(demo + '#/money');
    await page.evaluate(() => { document.documentElement.style.fontSize = '130%'; });
    const show = page.getByRole('button', { name: 'Show amounts', exact: true });
    await show.click();
    const labelsOnPreview = page.locator('.money-outlook svg').locator('.money-cash-reserve-label, .money-cash-bracket-label');
    await expect(labelsOnPreview).toHaveCount(2);
    await expect.poll(() => labelsOnPreview.evaluateAll(([reserve, bracket]) => {
      const a = reserve.getBoundingClientRect(), b = bracket.getBoundingClientRect();
      return a.top >= b.bottom + 1 || b.top >= a.bottom + 1;
    })).toBe(true);

    await page.getByRole('link', { name: 'Open cash forecast' }).click();
    await page.getByRole('button', { name: 'Show amounts', exact: true }).click();
    const scroll = page.locator('.money-cash-scroll');
    const dates = scroll.locator('[data-cash-date]');
    await expect(dates).toHaveText(labels);
    await expect.poll(() => scroll.evaluate(node => node.scrollWidth)).toBe(await scroll.evaluate(node => node.clientWidth));
    await expect.poll(() => dates.evaluateAll(nodes => {
      const boxes = nodes.map(node => node.getBoundingClientRect());
      return boxes.every((box, index) => boxes.slice(index + 1).every(next =>
        box.right <= next.left || next.right <= box.left || box.bottom <= next.top || next.bottom <= box.top));
    })).toBe(true);
    const lastEvent = scroll.getByRole('button', { name: 'Cash events on Thu 3 Dec', exact: true });
    await expect(lastEvent).toBeInViewport({ ratio: 1 });
    await lastEvent.click();
    await expect(page.getByRole('dialog', { name: 'Cash events on Thu 3 Dec' })).toBeVisible();
  });
}
