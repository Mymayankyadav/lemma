import { expect, test, type Page } from '@playwright/test';
import { setBetaTesting } from './helpers/beta';

/**
 * N306 (Owner): a layout audit of every Money screen, with the demo's data and with no data at all (first use), at
 * phone and tablet widths and with large text. It fails on what the Owner keeps finding by eye:
 * - buttons or chips in one row that are not the same height or do not start at the same top;
 * - form fields side by side whose inputs do not line up;
 * - text that spills out of its button, chip, tab, label or card;
 * - anything outside the screen (unless it sits in a sideways scroller), and a page that scrolls sideways;
 * - controls drawn on top of each other.
 * Every violation on a screen is listed in the failure, so one run shows all of them.
 */
const flags = 'v7Shell,money,moneySupplies,moneyInvest,moneyChat,moneyAdvanced,moneyExecute';
const profiles = { data: '1', empty: 'first-use' } as const;
const url = (profile: keyof typeof profiles, route: string) => `/lemma/?demo=${profiles[profile]}&flags=${flags}#${route}`;
const layouts = [
  { width: 360, height: 780, text: 100 },
  { width: 360, height: 780, text: 130 },
  { width: 412, height: 915, text: 115 },
  { width: 820, height: 1180, text: 100 },
];
const routes = [
  '/money', '/money/forecast', '/money/spend', '/money/review', '/money/budgets', '/money/bills', '/money/rules', '/money/log',
  '/money/accounts', '/money/accounts/new', '/money/settings', '/money/import', '/money/receipt', '/money/ask',
  '/money/decisions', '/money/wishlist', '/money/experiments',
  '/money/supplies', '/money/supplies/list', '/money/supplies/add',
  '/money/invest', '/money/invest/look', '/money/invest/goals', '/money/invest/rebalance', '/money/invest/tax',
  '/money/invest/add', '/money/invest/import', '/money/invest/kite', '/money/invest/plans', '/money/invest/plans/new',
  '/money/connections',
];
/** Detail screens, found from the links on these list screens (data only). */
const details: [list: string, pattern: RegExp][] = [
  ['/money/accounts', /#\/money\/accounts\/(?!new$)[^/]+$/],
  ['/money/spend', /#\/money\/spend\/e\/[^/]+$/],
  ['/money/decisions', /#\/money\/d\/[^/]+$/],
  ['/money/supplies', /#\/money\/supplies\/(?!add$|list$|use-first$)[^/]+$/],
  ['/money/invest', /#\/money\/invest\/h\/[^/]+$/],
  ['/money/invest/goals', /#\/money\/invest\/goals\/[^/]+$/],
  ['/money/import', /#\/money\/import\/[^/]+$/],
  ['/money/invest/plans', /#\/money\/invest\/plans\/(?!new$)[^/]+$/],
];

test.use({ locale: 'en-IN', timezoneId: 'Asia/Kolkata' });

/** Runs in the page: every layout violation inside the Money page, as readable lines. */
function auditLayout(): string[] {
  const out: string[] = [];
  const main = document.querySelector('main.money-page');
  if (!main) return ['no Money page'];
  const width = document.documentElement.clientWidth;
  const hidden = (el: Element) => Boolean(el.closest('.v7-sr-only, [aria-hidden="true"], [hidden], .money-date-native, [inert]'));
  const shown = (el: Element) => {
    const box = el.getBoundingClientRect();
    if (box.width < 1 || box.height < 1 || hidden(el)) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0.05;
  };
  const label = (el: Element) => {
    const text = (el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 36);
    const classes = [...el.classList].filter(name => /^(money|v7)-/.test(name)).slice(0, 2).map(name => '.' + name).join('');
    return `${el.tagName.toLowerCase()}${classes}${text ? ` "${text}"` : ''}`;
  };
  const scrollerOf = (el: Element) => {
    for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (/(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 1) return node;
    }
    return null;
  };
  const round = (value: number) => Math.round(value);
  if (document.documentElement.scrollWidth > width + 1) out.push(`the page scrolls sideways: ${document.documentElement.scrollWidth}px wide on a ${width}px screen`);
  const all = [...main.querySelectorAll('*')].filter(shown);

  // Outside the screen (the outermost offender only).
  for (const el of all) {
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
    const box = el.getBoundingClientRect();
    if (box.right <= width + 1 && box.left >= -1) continue;
    if (scrollerOf(el)) continue;
    const parent = el.parentElement;
    if (parent && parent !== main && main.contains(parent)) {
      const outer = parent.getBoundingClientRect();
      if (outer.right > width + 1 || outer.left < -1) continue;
    }
    out.push(`outside the screen: ${label(el)} spans ${round(box.left)}–${round(box.right)}px of ${width}px`);
  }

  // Text that spills out of its box (an intended ellipsis is fine).
  const boxSelector = 'button, a, label, legend, summary, [role="tab"], .money-choice, .money-chip, .v7-button, .v7-card, li, td, th, h1, h2, h3, h4, p, dt, dd';
  for (const el of all) {
    const texts = [...el.childNodes].filter(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
    if (!texts.length || el.closest('svg')) continue;
    const box = el.closest(boxSelector) ?? el;
    let clip: Element | null = el;
    let ellipsis = false;
    for (; clip && clip !== box.parentElement; clip = clip.parentElement) {
      const style = getComputedStyle(clip);
      if (style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none' && style.webkitLineClamp !== '') { ellipsis = true; break; }
    }
    if (ellipsis) continue;
    const bounds = box.getBoundingClientRect(), size = parseFloat(getComputedStyle(el).fontSize) || 16;
    for (const node of texts) {
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (rect.width < 1) continue;
        const sideways = rect.left < bounds.left - 1 || rect.right > bounds.right + 1;
        const vertical = rect.top < bounds.top - size * .35 || rect.bottom > bounds.bottom + size * .35;
        if (sideways || vertical) {
          out.push(`text spills out of ${label(box)}: "${node.textContent!.trim().slice(0, 30)}" reaches ${round(rect.left)}–${round(rect.right)}×${round(rect.top)}–${round(rect.bottom)}, box ${round(bounds.left)}–${round(bounds.right)}×${round(bounds.top)}–${round(bounds.bottom)}`);
          break;
        }
      }
    }
  }

  // Rows of buttons, chips or form fields that do not line up.
  const buttonish = 'button, a.v7-button, .v7-button, .money-choice, [role="tab"], a.money-chip-link, button.money-chip';
  const asButton = (el: Element): Element | null => {
    if (el.matches(buttonish)) return el;
    const kids = [...el.children].filter(shown);
    if (kids.length === 1) {
      const inner = asButton(kids[0]), a = el.getBoundingClientRect(), b = kids[0].getBoundingClientRect();
      if (inner && Math.abs(a.height - b.height) <= 1 && Math.abs(a.width - b.width) <= 1) return inner;
    }
    return null;
  };
  const control = (el: Element) => [...el.querySelectorAll('input:not([type="hidden"]), select, textarea, .money-choices, [role="radiogroup"], [role="group"]')]
    .find(shown);
  const isField = (el: Element) => el.matches('.v7-field-group, fieldset, .money-date-choices, .money-choice-field') || Boolean(control(el)) && !asButton(el);
  for (const parent of all) {
    const style = getComputedStyle(parent);
    const flexRow = /flex/.test(style.display) && !style.flexDirection.startsWith('column');
    if (!flexRow && !/grid/.test(style.display)) continue;
    if (parent.closest('svg') || parent.matches('.money-row, .money-row-wrap, .money-tabs-secondary')) continue;
    const kids = [...parent.children].filter(kid => shown(kid) && !/absolute|fixed/.test(getComputedStyle(kid).position));
    if (kids.length < 2) continue;
    const rows: Element[][] = [];
    for (const kid of kids.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)) {
      const box = kid.getBoundingClientRect(), middle = box.top + box.height / 2;
      const row = rows.find(items => items.some(item => {
        const other = item.getBoundingClientRect();
        return middle > other.top && middle < other.bottom && (box.right <= other.left + 1 || box.left >= other.right - 1);
      }));
      if (row) row.push(kid); else rows.push([kid]);
    }
    for (const row of rows.filter(items => items.length > 1)) {
      const buttons = row.map(asButton);
      if (buttons.every(Boolean)) {
        const boxes = buttons.map(button => button!.getBoundingClientRect());
        const tops = boxes.map(box => box.top), heights = boxes.map(box => box.height);
        if (Math.max(...tops) - Math.min(...tops) > 1 || Math.max(...heights) - Math.min(...heights) > 1)
          out.push(`buttons in one row do not line up in ${label(parent)}: ${buttons.map((button, index) => `${label(button!)} top ${round(tops[index])} h ${round(heights[index])}`).join(' | ')}`);
        continue;
      }
      if (row.every(isField)) {
        const controls = row.map(control).filter((item): item is Element => Boolean(item));
        if (controls.length < 2) continue;
        const tops = controls.map(item => item.getBoundingClientRect().top);
        if (Math.max(...tops) - Math.min(...tops) > 1)
          out.push(`fields side by side do not line up in ${label(parent)}: ${row.map((field, index) => `${label(field)} control top ${round(tops[index] ?? NaN)}`).join(' | ')}`);
      }
    }
  }

  // Controls drawn over each other.
  const controls = all.filter(el => el.matches('a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"]'));
  for (let i = 0; i < controls.length; i++) {
    for (let j = i + 1; j < controls.length; j++) {
      const a = controls[i], b = controls[j];
      if (a.contains(b) || b.contains(a)) continue;
      const p = a.getBoundingClientRect(), q = b.getBoundingClientRect();
      const x = Math.min(p.right, q.right) - Math.max(p.left, q.left), y = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
      if (x > 2 && y > 2 && !scrollerOf(a) && !scrollerOf(b)) out.push(`controls overlap: ${label(a)} and ${label(b)} by ${round(x)}×${round(y)}px`);
    }
  }
  return [...new Set(out)];
}

async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))));
}

async function open(page: Page, profile: keyof typeof profiles, route: string) {
  await page.setViewportSize({ width: layouts[0].width, height: layouts[0].height });
  await page.goto(url(profile, route));
  const main = page.locator('main.money-page');
  await expect(main).toBeVisible();
  await expect(page.locator('main.money-page[data-view="loading"], main.money-page .money-loading')).toHaveCount(0, { timeout: 15_000 });
  await page.waitForLoadState('networkidle').catch(() => undefined);
  const show = main.locator('header').getByRole('button', { name: 'Show amounts', exact: true });
  if (await show.count()) await show.click();
  await expect(page.locator('main.money-page .v7-skeleton')).toHaveCount(0, { timeout: 15_000 });
}

async function auditAt(page: Page, where: string): Promise<string[]> {
  const found: string[] = [];
  for (const layout of layouts) {
    await page.setViewportSize({ width: layout.width, height: layout.height });
    await page.evaluate(text => { document.documentElement.style.fontSize = text + '%'; }, layout.text);
    await settle(page);
    for (const line of await page.evaluate(auditLayout)) found.push(`${where} @${layout.width}px ${layout.text}%: ${line}`);
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
  return found;
}

test.beforeEach(async ({ page }) => { await setBetaTesting(page); });

for (const profile of Object.keys(profiles) as (keyof typeof profiles)[]) {
  for (const route of routes) {
    test(`Money layout audit · ${profile === 'empty' ? 'no data' : 'demo data'} · ${route}`, async ({ page }) => {
      await open(page, profile, route);
      expect(await auditAt(page, `${profile} ${route}`), 'layout violations').toEqual([]);
    });
  }
}

test('Money layout audit · demo data · detail screens', async ({ page }) => {
  test.setTimeout(120_000);
  const found: string[] = [];
  for (const [list, pattern] of details) {
    await open(page, 'data', list);
    const hrefs = await page.locator('main.money-page a[href]').evaluateAll(links => links.map(link => link.getAttribute('href') ?? ''));
    const href = hrefs.find(value => pattern.test(value));
    if (!href) { found.push(`${list}: no detail link matching ${pattern}`); continue; }
    await open(page, 'data', href.slice(href.indexOf('#') + 1));
    found.push(...await auditAt(page, `data ${href.slice(href.indexOf('#') + 1)}`));
  }
  expect(found, 'layout violations').toEqual([]);
});
