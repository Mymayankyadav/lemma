import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { contrast } from '../../scripts/brand/lemma-mark.mjs';
import { DEFAULT_MONEY_SETTINGS } from '../../src/data/money/persona';
import { contrastAt } from './helpers/contrast';
import { setBetaTesting } from './helpers/beta';
import { liveTutorFixtureResponse, prepareLiveTutor } from './helpers/live-tutor';

const demo = '/lemma/?demo=1&flags=v7Shell,money,moneyInvest,moneySupplies,moneyChat,moneyAdvanced,moneyExecute,-v8Look';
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

test.describe('Signed-in Money Connections audit', () => {
  test.use({ serviceWorkers: 'block', colorScheme: 'light' });

  test('makes permissions, expiry and recent connection activity visible', async ({ page, context }, info) => {
    await setBetaTesting(page);
    const { owner, payload } = await prepareLiveTutor(page);
    const now = Date.now(), day = 86_400_000;
    const iso = (offset: number) => new Date(now + offset).toISOString();
    const activeId = 'a6100000-0000-4000-8000-000000000001';
    const calls: string[] = [];
    const writes: unknown[] = [];
    await context.route('https://**/*', route => {
      // Every non-local response belongs to this isolated fixture or the fake auth route above.
      const request = route.request(), path = new URL(request.url()).pathname;
      if (!path.startsWith('/rest/v1/')) return route.abort();
      const resource = path.slice('/rest/v1/'.length);
      if (resource.startsWith('rpc/money_')) {
        const token = request.headers().authorization?.split('.')[1] ?? '';
        const claims = token ? JSON.parse(Buffer.from(token, 'base64url').toString()) as { sub?: string } : {};
        expect(claims.sub).toBe(owner);
      }
      if (resource === 'rpc/money_snapshot') return route.fulfill({ json: {
        asOf: iso(0), settings: DEFAULT_MONEY_SETTINGS,
        connections: [
          { id: activeId, version: 1, label: 'Fixture ChatGPT', scopes: ['money.context.basic', 'money.query.entries'],
            purposes: ['general', 'review'], expiresAt: iso(9 * day), lastUsedAt: iso(-6 * 60_000), revokedAt: null },
          { id: 'a6100000-0000-4000-8000-000000000002', version: 1, label: 'Fixture Claude', scopes: ['money.context.basic'],
            purposes: ['general'], expiresAt: iso(-day), lastUsedAt: null, revokedAt: null },
        ],
      } });
      if (resource === 'rpc/money_grant_audit') {
        const id = request.postDataJSON().p_id as string;
        calls.push(id);
        expect(id).toBe(activeId);
        return route.fulfill({ json: [{ at: iso(-6 * 60_000), tool: 'money.query', purpose: 'review', summary: 'Read posted spending totals' }] });
      }
      if (resource === 'rpc/money_command') {
        writes.push(request.postDataJSON());
        return route.fulfill({ status: 403, json: { message: 'Connection changes are blocked in the screenshot fixture' } });
      }
      return route.fulfill({ json: liveTutorFixtureResponse(payload, resource, request.headers().accept) });
    });
    await page.goto('/lemma/?demo=0&flags=v7Shell,money,moneyChat,-v8Look#/money/connections');
    await expect(page.locator('html')).toHaveAttribute('data-colour-theme', 'warm-paper');
    const main = page.locator('main.money-page');
    const active = main.locator('.money-connection-row').filter({ hasText: 'Fixture ChatGPT' });
    await expect(active.getByText('Read-only', { exact: true })).toBeVisible();
    await expect(active).toContainText('Money summary · Spending and income');
    await expect(active).toContainText('Topics General questions, Spending reviews');
    await expect(active).toContainText(/Expires .+ · Last used/);
    await expect(active.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();
    await capture(page, info, 'connections-signed-in-warm-paper');

    await active.getByRole('button', { name: 'View activity' }).click();
    const activity = page.getByRole('dialog', { name: 'Connection activity' });
    await expect(activity.getByText('Read posted spending totals', { exact: true })).toBeVisible();
    await expect(activity.getByText(/Spending reviews/)).toBeVisible();
    expect(calls).toEqual([activeId]);
    await capture(page, info, 'connections-activity-warm-paper', true);
    await page.keyboard.press('Escape');
    await expect(activity).not.toBeVisible();

    await main.getByText('Past connections', { exact: true }).click();
    const expired = main.locator('.money-connection-row').filter({ hasText: 'Fixture Claude' });
    await expect(expired).toContainText(/Expired .+ · Never used/);
    await expect(expired.getByRole('button', { name: 'Disconnect', exact: true })).toHaveCount(0);
    await expired.scrollIntoViewIfNeeded();
    await capture(page, info, 'connections-expiry-warm-paper', true);

    await main.getByRole('button', { name: 'Connect a chat' }).click();
    const setup = page.getByRole('dialog', { name: 'Connect a chat' });
    await expect(setup.getByRole('checkbox', { name: /Money summary/ })).toBeChecked();
    await expect(setup.getByRole('checkbox', { name: /Account balances/ })).not.toBeChecked();
    await expect(setup.getByRole('checkbox', { name: 'General questions', exact: true })).toBeChecked();
    const days = setup.getByRole('spinbutton', { name: 'Access expires in (days)' });
    await expect(days).toHaveValue('30');
    await expect(days).toHaveAttribute('max', '30');
    await capture(page, info, 'connections-permissions-warm-paper', true);
    await setup.getByText('Allow changes', { exact: true }).click();
    await expect(setup.getByRole('checkbox', { name: /Record reported activity/ })).not.toBeChecked();
    await days.scrollIntoViewIfNeeded();
    await capture(page, info, 'connections-write-permissions-warm-paper', true);
    expect(writes).toEqual([]);
  });
});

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
        const ticks = labels.map(label => Number(label.getAttribute('x')));
        const chart = labels[0].closest('.money-cash-scroll')!.getBoundingClientRect();
        return {
          ordered: ticks.every((tick, index) => index === 0 || tick > ticks[index - 1]),
          separated: bounds.every((label, index) => bounds.slice(0, index).every(other =>
            label.left >= other.right + 1 || label.top >= other.bottom + 1 || other.top >= label.bottom + 1)),
          visible: bounds.every(label =>
            label.left >= Math.max(0, chart.left) && label.right <= Math.min(innerWidth, chart.right) &&
            label.top >= Math.max(0, chart.top) && label.bottom <= Math.min(innerHeight, chart.bottom)),
        };
      })).toEqual({ ordered: true, separated: true, visible: true });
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
  { name: 'ruled', theme: 'warm-paper', paper: 'ruled', texture: 'linear-gradient(' },
  { name: 'stars', theme: 'warm-graphite', sky: 'stars', texture: 'url(' },
  { name: 'reduce effects', theme: 'warm-paper', reduced: true, plain: true },
  { name: 'high contrast', theme: 'warm-paper', contrast: true, plain: true },
  { name: 'Beta off', theme: 'warm-paper', betaOff: true, grid: true },
] as const;

const moneyGrounds = [
  ['/money', 'coin-stack', 'money'], ['/money/spend', 'receipt-ribbon', 'money'],
  ['/money/invest', 'terraced-field', 'money'], ['/money/decisions', 'waymark', 'money'],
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
      layer: normalise(layer.backgroundImage), layerSurface: layer.backgroundColor, layerSize: layer.backgroundSize,
      position: layer.position, filter: layer.filter, content: layer.content };
  });
}

async function expectGroundImage(page: Page, asset: string) {
  const url = await page.evaluate(async () => {
    const source = /url\("([^"]+)"\)/.exec(getComputedStyle(document.body, '::before').backgroundImage);
    if (!source) throw Error('Missing ground illustration');
    const image = new Image();
    image.src = source[1];
    await image.decode();
    return new URL(image.src).pathname;
  });
  expect(url).toBe('/lemma/grounds/' + asset + '.svg');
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
      await expect(root).toHaveAttribute('data-v7-paper', settings.paper ?? (settings.betaOff ? 'graph' : 'grounds'));
      await expect(root).toHaveAttribute('data-v7-sky', settings.sky ?? (settings.betaOff ? 'graph' : 'grounds'));
      if (settings.contrast) {
        const [surface, primary, secondary, tertiary] = await root.evaluate(node => {
          node.setAttribute('data-contrast', 'high');
          const style = getComputedStyle(node);
          return ['surface-page', 'text-primary', 'text-secondary', 'text-tertiary']
            .map(role => style.getPropertyValue('--v7-role-' + role).trim());
        });
        const primaryContrast = contrast(primary, surface);
        expect(contrast(secondary, surface)).toBeGreaterThanOrEqual(primaryContrast);
        expect(contrast(tertiary, surface)).toBeGreaterThanOrEqual(primaryContrast);
      }
      if (settings.reduced) await expect(root).toHaveAttribute('data-v7-reduce-effects', '');
    }
    await open('/', 'first-terrace');
    const today = await pagePaint(page);
    const tone = settings.theme === 'warm-paper' ? 'light' : 'dark';
    if (settings.ground) {
      expect(today.body).toBe('none');
      expect(today.layer).toContain('/grounds/portrait-' + tone);
      expect(today.layerSize).toBe('cover');
      expect(today.position).toBe('fixed');
      if (settings.theme.endsWith('oled')) expect(today.filter).not.toBe('none');
      await expectGroundImage(page, 'study/first-terrace/portrait-' + tone);
    } else {
      expect(today.layer).toBe('none');
      if (settings.plain) expect(today.body).toBe('none');
      if (settings.grid) expect(today.body.match(/linear-gradient\(/g)).toHaveLength(2);
      if (settings.texture) expect(today.body).toContain(settings.texture);
      if (settings.paper === 'ruled') {
        expect(today.body.match(/linear-gradient\(/g)).toHaveLength(1);
        expect(today.size).toBe('100% 28px');
      }
    }
    const routes = settings.capture ? [...moneyGrounds, ['/money/forecast', 'cedar-braid', 'progress'] as const] : moneyGrounds.slice(0, 2);
    for (const [route, ground, group] of routes) {
      await open(route, ground);
      expect(await pagePaint(page)).toEqual(today);
      if (settings.ground) await expectGroundImage(page, group + '/' + ground + '/portrait-' + tone);
      if (settings.capture) {
        const eye = page.locator('main.money-page > header').getByRole('button', { name: 'Show amounts' });
        await expect(eye).toBeVisible();
        await eye.click();
        await capture(page, info, 'audit2-' + (route.split('/')[2] ?? 'overview') + '-' + settings.name.replaceAll(' ', '-').toLowerCase());
      }
    }
  });
}

test('wide Money sections use their matching artwork and keep Money current in the Library', async ({ page }) => {
  await setBetaTesting(page);
  await page.setViewportSize({ width: 1280, height: 768 });
  const library = page.getByRole('navigation', { name: 'Library', exact: true });
  for (const [theme, tone] of [['warm-paper', 'light'], ['warm-graphite', 'dark']]) {
    for (const [route, ground, group] of moneyGrounds) {
      await page.goto(demo + '&theme=' + theme + '#' + route);
      await expect(page.locator('html')).toHaveAttribute('data-v7-ground', ground);
      await expectGroundImage(page, group + '/' + ground + '/wide-' + tone);
      await expect(library.getByRole('link', { name: 'Money', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(page.getByRole('navigation', { name: 'Library location' })).toHaveCount(0);
    }
  }
});

test('revealing Money amounts expires on direct fragment navigation and on Back', async ({ page }) => {
  await setBetaTesting(page);
  const eye = page.locator('main.money-page > header [data-money-visibility]');
  await page.goto(demo + '#/money');
  await expect(eye).toHaveAccessibleName('Show amounts');
  await eye.click();
  const hero = page.locator('.money-overview-amount');
  await expect(hero).toHaveText('≈ ₹3,300');
  await page.evaluate(() => { location.hash = '#/money/spend'; });
  const summary = page.getByRole('region', { name: 'Spending summary' });
  await expect(summary).toContainText('4 entries');
  await expect(eye).toHaveAccessibleName('Show amounts');
  await expect(summary).not.toContainText('₹2,905');
  await page.goBack();
  await expect(hero).toContainText('Amount hidden');
  await expect(eye).toHaveAccessibleName('Show amounts');
});

test('Money dock opens a focused log and puts Money first in the full picker', async ({ page }) => {
  await pickTheme(page, 'Warm Paper');
  const amount = page.getByRole('textbox', { name: 'Amount (₹)', exact: true });
  for (const route of ['/money', '/money/spend', '/money/invest', '/money/decisions']) {
    await page.goto(demo + '#' + route);
    const log = page.getByRole('button', { name: 'Log money', exact: true });
    await expect(log).toBeVisible();
    await log.click();
    await expect(page).toHaveURL(/#\/money\/log$/);
    await expect(amount).toBeFocused();
    await expect(page.getByRole('group', { name: 'Date', exact: true }).getByRole('button', { name: 'Today', pressed: true })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Account', exact: true }).getByRole('button', { name: 'Cash', pressed: true })).toBeVisible();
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
    await expect(picker).toBeHidden();
    await expect(log).toBeFocused();
  }
  await page.getByRole('button', { name: 'Log money', exact: true }).focus();
  await page.keyboard.press('n');
  await expect(page).toHaveURL(/#\/money\/log$/);
  await expect(amount).toBeFocused();
});

test.describe('Money touch Capture', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('the held picker stays open on release and restores focus to the dock', async ({ page }) => {
    await setBetaTesting(page);
    await page.goto(demo + '#/money');
    const log = page.getByRole('button', { name: 'Log money', exact: true });
    await expect(log).toBeInViewport({ ratio: 1 });
    const box = (await log.boundingBox())!;
    const input = await page.context().newCDPSession(page);
    await input.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    });
    const picker = page.getByRole('dialog', { name: 'Capture', exact: true });
    try {
      await expect(picker.getByRole('group').first()).toHaveAccessibleName('Money capture');
    } finally {
      await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    await expect(picker).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(log).toBeFocused();
    await log.tap();
    await expect(page.getByRole('textbox', { name: 'Amount (₹)', exact: true })).toBeFocused();
  });
});

test('financial content has a solid surface over the quiet ground', async ({ page }) => {
  await setBetaTesting(page);
  for (const route of ['', '/spend', '/forecast', '/invest', '/decisions', '/supplies', '/accounts', '/log', '/ask', '/import', '/connections']) {
    await page.goto(demo + '#/money' + route);
    const main = page.locator('main.money-page');
    const eye = main.locator(':scope > header').getByRole('button', { name: 'Show amounts' });
    await expect(main.locator('[data-money-visibility]')).toHaveCount(1);
    await expect(eye).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('navigation', { name: 'Library location' })).toHaveCount(0);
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
  const faces = await glance.evaluate(heading => {
    const probe = document.createElement('span');
    heading.append(probe);
    const font = (token: string) => { probe.style.fontFamily = 'var(' + token + ')'; return getComputedStyle(probe).fontFamily; };
    const serif = font('--v7-serif'), sans = font('--v7-sans');
    probe.remove();
    return { serif, sans, heading: getComputedStyle(heading).fontFamily,
      amount: getComputedStyle(document.querySelector('.money-overview-amount')!).fontFamily };
  });
  expect(faces.heading).toBe(faces.serif);
  expect(faces.amount).toBe(faces.sans);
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

test('Money lists share Today’s mobile dock geometry and tasks leave the keyboard space clear', async ({ page }) => {
  await setBetaTesting(page);
  await page.goto(demo + '#/');
  const dock = page.getByRole('complementary', { name: 'App controls' });
  const shape = () => dock.evaluate(root => {
    const round = (value: number) => Math.round(value * 2) / 2;
    const measure = (element: Element) => {
      const box = element.getBoundingClientRect(), style = getComputedStyle(element);
      return [round(box.left), round(box.top), round(box.width), round(box.height), style.borderRadius, style.backgroundColor];
    };
    return ['.v7-dock-row', '.v7-capture'].map(selector => measure(root.querySelector(selector)!));
  });
  await expect(dock.getByRole('button', { name: 'Capture', exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const expected = await shape();
  for (const route of ['', '/spend', '/invest', '/decisions', '/forecast', '/accounts', '/supplies']) {
    await page.goto(demo + '#/money' + route);
    await expect(dock.getByRole('button', { name: 'Log money', exact: true })).toBeVisible();
    await expect.poll(shape).toEqual(expected);
  }
  for (const route of ['/log', '/ask', '/import', '/accounts/new']) {
    await page.goto(demo + '#/money' + route);
    await expect(page.locator('main.money-page form').first()).toBeVisible();
    await expect(dock).toHaveCount(0);
  }
});
