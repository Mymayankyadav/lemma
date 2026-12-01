import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { contrastAt } from './helpers/contrast';
import { setBetaTesting } from './helpers/beta';

const demo = '/lemma/?demo=1&flags=v7Shell,money,moneyInvest,moneySupplies,moneyChat,moneyAdvanced,moneyExecute';
test.use({ locale: 'en-IN', timezoneId: 'Asia/Kolkata', viewport: { width: 390, height: 844 } });

async function capture(page: Page, info: TestInfo, name: string, keepScroll = false) {
  const folder = join(process.env.CI_JUNIT_DIR ?? info.outputDir, 'money-ui-audit');
  await mkdir(folder, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  if (!keepScroll) {
    await page.locator('main.money-page').evaluate(main => {
      for (let container: Element | null = main; container; container = container.parentElement) container.scrollTop = 0;
    });
  }
  await page.screenshot({ path: join(folder, name + '.png'), animations: 'disabled' });
}

async function pickTheme(page: Page, theme: string) {
  await setBetaTesting(page);
  await page.goto(demo + '#/settings?section=appearance');
  await page.getByRole('radiogroup', { name: 'Colour theme', exact: true })
    .getByRole('radio', { name: theme, exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-colour-theme', theme.toLowerCase().replaceAll(' ', '-'));
}

async function auditPortfolio(page: Page, info: TestInfo, theme: string) {
  const portfolio = page.locator('main.money-page');
  const value = portfolio.getByRole('button', { name: /^Portfolio value/ });
  await portfolio.locator('header').getByRole('button', { name: 'Show amounts', exact: true }).click();

  // Keep the initial viewport in the artifact even if a later assertion fails.
  await capture(page, info, 'invest-' + theme);
  await expect(value).toBeInViewport({ ratio: 1 });
  const ranges = portfolio.locator('.money-allocation-range');
  await expect(ranges).toHaveCount(3);
  await expect(ranges.first()).toBeInViewport({ ratio: 1 });
  for (const range of await ranges.all()) {
    const paint = await contrastAt(range);
    expect(paint.edge, 'range outline against the card').toBeGreaterThanOrEqual(3);
    expect(paint.text, 'range outline and target colour against the range fill').toBeGreaterThanOrEqual(3);
  }
  for (const selector of ['.money-allocation-target', '.money-allocation-marker']) {
    const marks = portfolio.locator(selector);
    await expect(marks).toHaveCount(3);
    for (const mark of await marks.all()) {
      expect((await contrastAt(mark)).fill, selector + ' against the card').toBeGreaterThanOrEqual(3);
    }
  }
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
        const log = page.getByRole('button', { name: 'Log money', exact: true });
        await expect(page.getByRole('link', { name: 'Log spend', exact: true })).toHaveCount(0);
        await expect(log).toBeInViewport({ ratio: 1 });
        expect((await contrastAt(log)).text).toBeGreaterThanOrEqual(4.5);
        const badge = page.getByRole('navigation', { name: 'Main navigation' }).locator('.v7-tab-pip');
        if (await badge.count()) {
          const background = await badge.evaluate(node => getComputedStyle(node).backgroundColor);
          expect(background).not.toBe(await log.evaluate(node => getComputedStyle(node).backgroundColor));
          expect((await contrastAt(badge)).text).toBeGreaterThanOrEqual(4.5);
        }
      } else {
        await expect(page.getByRole('img', { name: /Cash through/i })).toBeVisible();
        const bands = page.locator('.money-cash-band');
        await expect(bands).toHaveCount(2);
        for (const band of await bands.all()) {
          expect((await contrastAt(band, 'stroke')).text).toBeGreaterThanOrEqual(3);
        }
      }
      const view = heading.toLowerCase();
      await capture(page, info, view + '-' + slug);
      if (heading === 'Money' && theme === 'Warm Paper') {
        const disclosure = page.getByText('How we got this', { exact: true });
        await disclosure.click();
        await expect(page.locator('.money-forecast-breakdown-total dd')).toContainText('₹3,340');
        await capture(page, info, 'overview-calculation-warm-paper', true);
        await disclosure.click();
      }
      await page.getByRole('button', { name: 'Hide amounts' }).click();
      await expect(show).toBeVisible();
      if (heading === 'Forecast') await expect(page.locator('main svg[role="img"]')).toHaveCount(0);
    }
    const scheme = theme === 'Warm Graphite' || theme.endsWith('Dark') ? 'dark' : 'light';
    await page.goto(demo + '#/money/import');
    const account = page.getByRole('button', { name: /^Statement account/ });
    await expect(account).toBeVisible();
    await expect(account).toHaveCSS('color-scheme', scheme);
    expect((await contrastAt(account)).text).toBeGreaterThanOrEqual(4.5);
    if (scheme === 'dark') await capture(page, info, 'import-' + slug);
    await page.goto(demo + '#/money/log');
    const yesterday = page.getByRole('button', { name: 'Yesterday', exact: true });
    await yesterday.click();
    await expect(yesterday).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('input[name="valueOn"]')).toHaveCSS('color-scheme', scheme);
    if (scheme === 'dark') await capture(page, info, 'log-' + slug);
    if (theme !== 'Warm Paper') {
      await page.goto(demo + '#/money/invest');
      await auditPortfolio(page, info, slug);
    }
  });
}

for (const [route, title] of [
  ['spend', 'Spend'], ['invest', 'Invest'], ['supplies', 'Stock'], ['decisions', 'Decisions'],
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
      await expect(screen.locator('header button')).toHaveCount(2);
      await expect(page.getByRole('button', { name: 'Log money', exact: true })).toHaveCount(0);
    } else {
      await expect(screen.getByRole('navigation', { name: 'Library location' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Log money', exact: true })).toBeVisible();
      if (route === 'invest') {
        await auditPortfolio(page, info, 'warm-paper');
        return;
      }
      const show = screen.getByRole('button', { name: 'Show amounts', exact: true }).first();
      if (await show.isVisible()) await show.click();
    }
    if (route === 'spend') await expect(screen.getByText(/4 entries/).first()).toBeVisible();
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
      const links = page.locator('.money-tabs-secondary a');
      await expect(links.last()).toHaveText('Tax');
      const fits = await links.evaluateAll(nodes => nodes.every(link => {
        const label = document.createRange();
        label.selectNodeContents(link);
        const text = label.getBoundingClientRect(), rect = link.getBoundingClientRect();
        return text.left >= rect.left - 1 && text.right <= rect.right + 1;
      }));
      expect(fits).toBe(true);
      const rows = await links.evaluateAll(items => new Set(items.map(link => Math.round(link.getBoundingClientRect().top))).size);
      expect(rows).toBe(1);
      await links.last().click();
      await expect(links.last()).toHaveAttribute('aria-current', 'page');
      await expect(links.last()).toBeInViewport({ ratio: 1 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.goto(demo + '#/money');
      const hero = page.locator('.money-overview-amount');
      await expect(hero).toBeVisible();
      expect(await hero.evaluate(node => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(40);
      await page.goto(demo + '#/money/forecast');
      await page.getByRole('button', { name: 'Show amounts', exact: true }).click();
      const dates = page.locator('svg [data-cash-date]:not([visibility="hidden"])');
      await expect(dates).toHaveText(['Today', 'Sat', 'Sun', 'Mon 30', 'Tue 1', 'Wed', 'Thu 3']);
      await expect.poll(() => dates.evaluateAll(labels => {
        const bounds = labels.map(label => label.getBoundingClientRect());
        return bounds.every((label, index) => index === 0 || label.left >= bounds[index - 1].right + 1);
      })).toBe(true);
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
  await capture(page, info, 'log-spend-360-reduced-viewport', true);
  // Some mobile keyboards reduce only the visual viewport and leave document layout at its original height.
  await page.setViewportSize({ width: 360, height: 800 });
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, 'height', { configurable: true, get: () => 440 });
    viewport.dispatchEvent(new Event('resize'));
  });
  await expect.poll(() => submit.evaluate(node => node.getBoundingClientRect().bottom)).toBeLessThanOrEqual(441);
  await verify();
});

const themes = [
  { name: 'quiet paper', theme: 'warm-paper', ground: true, capture: true },
  { name: 'quiet graphite', theme: 'warm-graphite', ground: true, capture: true },
  { name: 'quiet OLED', theme: 'warm-graphite-oled', ground: true },
  { name: 'Latte', theme: 'catppuccin-latte', grid: true, capture: true },
  { name: 'Latte Dark', theme: 'catppuccin-latte-dark', grid: true },
  { name: 'plain', theme: 'warm-paper', paper: 'plain', plain: true, capture: true },
  { name: 'dot', theme: 'warm-paper', paper: 'dot', texture: 'url(' },
  { name: 'ruled', theme: 'warm-paper', paper: 'ruled', texture: 'url(' },
  { name: 'stars', theme: 'warm-graphite', sky: 'stars', texture: 'url(' },
  { name: 'reduce effects', theme: 'warm-paper', reduced: true, plain: true },
  { name: 'high contrast', theme: 'warm-paper', contrast: true, plain: true },
  { name: 'Beta off', theme: 'warm-paper', betaOff: true, grid: true },
] as const;

interface ThemeCase {
  name: string; theme: string; ground?: boolean; grid?: boolean; capture?: boolean; paper?: string;
  sky?: string; texture?: string; reduced?: boolean; plain?: boolean; contrast?: boolean; betaOff?: boolean;
}

async function pagePaint(page: Page) {
  return page.evaluate(() => {
    const body = getComputedStyle(document.body), layer = getComputedStyle(document.body, '::before');
    // Compare the common paint recipe while each route supplies its own illustration.
    const normalise = (image: string) => image.replace(/\/grounds\/[^"]+\/(portrait|wide)-(dark|light)\.svg/g, '/grounds/$1-$2.svg');
    return { body: normalise(body.backgroundImage), surface: body.backgroundColor, size: body.backgroundSize,
      layer: normalise(layer.backgroundImage), filter: layer.filter, content: layer.content };
  });
}

for (const settings of themes as readonly ThemeCase[]) {
  test('Money inherits Today’s paper and sky — ' + settings.name, async ({ page }, info) => {
    await setBetaTesting(page, !settings.betaOff);
    await page.addInitScript(settings => {
      if (settings.paper) localStorage.setItem('lemma.v7.paper', settings.paper);
      if (settings.sky) localStorage.setItem('lemma.v7.sky', settings.sky);
      if (settings.reduced) localStorage.setItem('lemma.v7.reduce-effects', '1');
    }, settings);
    const url = demo + '&theme=' + settings.theme;
    async function open(route: string, ground: string) {
      await page.goto(url + '#' + route);
      const root = page.locator('html');
      await expect(root).toHaveAttribute('data-colour-theme', settings.theme);
      await expect(root).toHaveAttribute('data-v7-ground', ground);
      if (settings.contrast) await root.evaluate(node => node.setAttribute('data-contrast', 'high'));
      if (settings.reduced) await expect(root).toHaveAttribute('data-v7-reduce-effects', '');
    }
    await open('/', 'first-terrace');
    const today = await pagePaint(page);
    if (settings.ground) {
      expect(today.layer).toContain('/grounds/portrait-');
      if (settings.theme.endsWith('oled')) expect(today.filter).not.toBe('none');
    } else {
      expect(today.layer).toBe('none');
      if (settings.plain) expect(today.body).toBe('none');
      if (settings.grid) expect(today.body).toContain('linear-gradient');
      if (settings.texture) expect(today.body).toContain(settings.texture);
    }
    const routes = [['/money', 'coin-stack'], ['/money/spend', 'receipt-ribbon']];
    if (settings.capture) routes.push(['/money/invest', 'terraced-field'], ['/money/decisions', 'waymark'], ['/money/forecast', 'cedar-braid']);
    for (const [route, ground] of routes) {
      await open(route, ground);
      expect(await pagePaint(page)).toEqual(today);
      if (settings.capture) {
        await page.locator('main header').getByRole('button', { name: 'Show amounts' }).click();
        if (settings.ground) await page.evaluate(async () => {
          const source = /url\("([^"]+)"\)/.exec(getComputedStyle(document.body, '::before').backgroundImage);
          if (!source) throw Error('Missing ground illustration');
          const image = new Image(); image.src = source[1]; await image.decode();
        });
        await capture(page, info, 'audit2-' + (route.split('/')[2] ?? 'overview') + '-' + settings.name.replaceAll(' ', '-').toLowerCase());
      }
    }
  });
}

test('Money dock opens a focused log and puts Money first in the full picker', async ({ page }) => {
  await pickTheme(page, 'Warm Paper');
  for (const route of ['/money', '/money/spend', '/money/invest', '/money/decisions']) {
    await page.goto(demo + '#' + route);
    const log = page.getByRole('button', { name: 'Log money', exact: true });
    await expect(log).toBeVisible();
    await log.click();
    await expect(page.getByRole('textbox', { name: 'Amount (₹)', exact: true })).toBeFocused();
    await expect(log).toHaveCount(0);
  }
  for (const input of ['pointer', 'keyboard']) {
    await page.goto(demo + '#/money');
    const log = page.getByRole('button', { name: 'Log money', exact: true });
    if (input === 'keyboard') { await log.focus(); await page.keyboard.press('Shift+F10'); }
    else {
      await log.hover(); await page.mouse.down();
      try { await expect(page.getByRole('dialog', { name: 'Capture', exact: true })).toBeVisible(); }
      finally { await page.mouse.up(); }
    }
    const picker = page.getByRole('dialog', { name: 'Capture', exact: true });
    await expect(picker.getByRole('group').first()).toHaveAccessibleName('Money capture');
    for (const name of ['Spend', 'Supply', 'Ask Lemma']) await expect(picker.getByRole('button', { name, exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
  }
  await page.getByRole('button', { name: 'Log money', exact: true }).focus();
  await page.keyboard.press('n');
  await expect(page.getByRole('textbox', { name: 'Amount (₹)', exact: true })).toBeFocused();
});

test('financial content has a solid surface over the quiet ground', async ({ page }) => {
  await setBetaTesting(page);
  for (const route of ['', '/spend', '/forecast', '/invest', '/decisions', '/supplies', '/accounts', '/log', '/ask', '/import', '/connections']) {
    await page.goto(demo + '#/money' + route);
    const main = page.locator('main.money-page');
    const eye = main.locator(':scope > header').getByRole('button', { name: 'Show amounts' });
    await eye.click();
    await expect(main.locator('.v7-card').first()).toBeVisible();
    const bare = await main.evaluate(root => {
      // The grid containers leave gutters clear for the artwork. Inspect the actual content inside each grid.
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
      const painted = (node: Element) => {
        for (let el: Element | null = node; el && el !== root; el = el.parentElement) {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = getComputedStyle(el).backgroundColor;
          ctx.fillRect(0, 0, 1, 1);
          if (ctx.getImageData(0, 0, 1, 1).data[3] === 255) return true;
        }
        return false;
      };
      return [...root.querySelectorAll('p, .money-row, .money-number, .money-cash-figure, .money-entry-filter-card, .v7-field')]
        .filter(node => node.getClientRects().length && !node.closest('header, nav, h1, h2, h3') && !painted(node))
        .map(node => [node.tagName, node.className, node.textContent?.slice(0, 75)]);
    });
    expect(bare, 'Content shown directly over the illustration on /money' + route).toEqual([]);
  }
});

test('review the outlook, Strict forecast and holdings below the first viewport', async ({ page }, info) => {
  await pickTheme(page, 'Warm Paper');
  await page.goto(demo + '#/money');
  const screen = page.locator('main.money-page');
  await screen.locator(':scope > header').getByRole('button', { name: 'Show amounts' }).click();
  const glance = screen.getByRole('heading', { name: 'At a glance' });
  await glance.scrollIntoViewIfNeeded();
  await expect(screen.locator('.money-overview-metric')).toHaveCount(4);
  await screen.locator('.money-overview-metric').last().scrollIntoViewIfNeeded();
  await capture(page, info, 'audit2-overview-at-a-glance', true);
  await screen.getByRole('link', { name: 'Plan for that' }).click();
  await expect(screen.getByRole('heading', { name: 'How careful should Lemma be?' })).toBeFocused();
  await screen.locator(':scope > header').getByRole('button', { name: 'Show amounts' }).click();
  const strict = screen.getByRole('radio', { name: 'Strict 99%' });
  await strict.check();
  await expect(strict).toBeChecked();
  await expect(screen.getByText('Why Strict leaves nothing to spend')).toBeVisible();
  await capture(page, info, 'audit2-forecast-strict', true);

  await page.goto(demo + '#/money/invest');
  await screen.locator(':scope > header').getByRole('button', { name: 'Show amounts' }).click();
  await screen.getByRole('heading', { name: 'Gold', exact: true }).scrollIntoViewIfNeeded();
  await capture(page, info, 'audit2-invest-gold-range', true);
  await screen.getByRole('switch', { name: 'Only what I can move' }).check();
  await expect(screen.getByRole('list', { name: 'Movable holdings allocation' })).toBeVisible();
  await capture(page, info, 'audit2-invest-movable', true);
  const holdings = screen.locator('.money-holdings');
  await holdings.locator('.money-row').first().scrollIntoViewIfNeeded();
  await capture(page, info, 'audit2-invest-holdings', true);
});
