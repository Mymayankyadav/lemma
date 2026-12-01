import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { contrastAt } from './helpers/contrast';
import { setBetaTesting } from './helpers/beta';

const demo = '/lemma/?demo=1&flags=v7Shell,money,moneyInvest,moneySupplies,moneyChat,moneyAdvanced,moneyExecute';
test.use({ locale: 'en-IN', timezoneId: 'Asia/Kolkata', viewport: { width: 390, height: 844 } });

async function capture(page: Page, info: TestInfo, name: string) {
  const folder = join(process.env.CI_JUNIT_DIR ?? info.outputDir, 'money-ui-audit');
  await mkdir(folder, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: join(folder, name + '.png'), animations: 'disabled' });
}

async function pickTheme(page: Page, theme: string) {
  await setBetaTesting(page);
  await page.goto(demo + '#/settings?section=appearance');
  await page.getByRole('radiogroup', { name: 'Colour theme', exact: true })
    .getByRole('radio', { name: theme, exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-colour-theme', theme.toLowerCase().replaceAll(' ', '-'));
}

for (const theme of ['Warm Paper', 'Warm Graphite', 'Catppuccin Latte', 'Catppuccin Latte Dark']) {
  test('Money visibility and forecast in ' + theme, async ({ page }, info) => {
    await pickTheme(page, theme);
    const slug = theme.toLowerCase().replaceAll(' ', '-');
    for (const [route, heading] of [['/money', 'Money'], ['/money/forecast', 'Forecast']]) {
      await page.goto(demo + '#' + route);
      await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeAttached();
      const show = page.getByRole('button', { name: 'Show amounts', exact: true });
      await expect(show).toBeVisible();
      if (heading === 'Money') {
        const spoken = await page.locator('.money-overview-amount').ariaSnapshot();
        expect(spoken).toContain('Amount hidden');
        expect(spoken).not.toContain('•••••');
      }
      await show.click();
      await expect(page.getByRole('button', { name: 'Hide amounts' })).toBeVisible();
      if (heading === 'Money') {
        const log = page.getByRole('link', { name: 'Log spend', exact: true });
        expect((await contrastAt(log)).text).toBeGreaterThanOrEqual(4.5);
      } else {
        const bands = page.locator('.money-cash-band');
        await expect(bands).toHaveCount(2);
        for (const band of await bands.all()) {
          expect((await contrastAt(band, 'stroke')).text).toBeGreaterThanOrEqual(3);
        }
      }
      const view = heading.toLowerCase();
      await capture(page, info, view + '-' + slug);
      await page.getByRole('button', { name: 'Hide amounts' }).click();
      await expect(show).toBeVisible();
      if (heading === 'Forecast') await expect(page.locator('main svg[role="img"]')).toHaveCount(0);
    }
  });
}

for (const [route, title] of [
  ['spend', 'Spend'], ['invest', 'Invest'], ['supplies', 'Shopping'], ['decisions', 'Decisions'],
  ['accounts', 'Accounts'], ['connections', 'Chat connections'], ['ask', 'Ask Lemma'], ['log', 'Log money'],
]) {
  test('Money audit screen ' + title, async ({ page }, info) => {
    await pickTheme(page, 'Warm Paper');
    await page.goto(demo + '#/money/' + route);
    const screen = page.locator('main.money-page');
    await expect(screen.getByRole('heading', { name: title, exact: true }).first()).toBeAttached();
    await expect(page.getByRole('button', { name: 'Capture', exact: true })).toHaveCount(0);
    if (route === 'ask' || route === 'log') {
      await expect(page.getByRole('complementary', { name: 'App controls' })).toHaveCount(0);
      await expect(screen.locator('header button')).toHaveCount(1);
    } else {
      await expect(screen.getByRole('navigation', { name: 'Library location' })).toBeVisible();
      const show = screen.getByRole('button', { name: 'Show amounts', exact: true }).first();
      if (await show.isVisible()) await show.click();
      else if (route === 'invest') await screen.getByRole('button', { name: /Portfolio value.*amount hidden/i }).click();
      if (route === 'invest') {
        const target = screen.locator('.money-allocation-range').first();
        await expect(target).toBeAttached();
        expect((await contrastAt(target)).edge).toBeGreaterThanOrEqual(3);
      }
    }
    await capture(page, info, route + '-warm-paper');
  });
}

for (const width of [360, 390, 412]) {
  for (const scale of [100, 130]) {
    test(`Money tabs fit at ${width}px with ${scale}% text`, async ({ page }) => {
      await setBetaTesting(page);
      await page.setViewportSize({ width, height: 844 });
      await page.addInitScript(value => document.addEventListener('DOMContentLoaded', () => {
        document.documentElement.style.fontSize = value + '%';
      }), scale);
      await page.goto(demo + '#/money/invest');
      const nav = page.getByRole('navigation', { name: 'Money', exact: true });
      await expect(nav.getByRole('link')).toHaveText(['Overview', 'Spend', 'Invest', 'Decisions']);
      const links = page.locator('.money-tabs a');
      await expect(links.last()).toHaveText('Tax');
      const fits = await links.evaluateAll(nodes => nodes.every(link => {
        const label = document.createRange();
        label.selectNodeContents(link);
        const text = label.getBoundingClientRect(), rect = link.getBoundingClientRect();
        return text.left >= rect.left - 1 && text.right <= rect.right + 1 && rect.left >= 0 && rect.right <= innerWidth + 1;
      }));
      expect(fits).toBe(true);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });
  }
}

test('a valid spend stays above the bottom edge on a 360px phone', async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await pickTheme(page, 'Warm Paper');
  await page.goto(demo + '#/money/log');
  const amount = page.getByRole('textbox', { name: 'Amount (₹)', exact: true });
  const submit = page.locator('main form button[type="submit"]');
  await expect(submit).toBeDisabled();
  await amount.fill('120');
  await expect(submit).toHaveAccessibleName('Add ₹120 spend');
  await expect(submit).toBeEnabled();
  const verify = async () => {
    const clear = await submit.evaluate(button => {
      const box = button.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= (window.visualViewport?.height ?? innerHeight) + 1 &&
        button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    });
    expect(clear).toBe(true);
    expect((await contrastAt(submit)).text).toBeGreaterThanOrEqual(4.5);
  };
  await verify();
  await page.setViewportSize({ width: 360, height: 440 });
  await amount.focus();
  await verify();
  await capture(page, info, 'log-spend-360-reduced-viewport');
});
