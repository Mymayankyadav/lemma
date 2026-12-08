import { expect, test, type Page } from '@playwright/test';
import { setBetaTesting } from './helpers/beta';

/**
 * N306 (Owner): a layout audit of every Money screen, with the demo's data and with no data at all (first use), at
 * phone and tablet widths and with large text, first as the screen opens and again with every collapsed section open.
 * It fails on what the Owner keeps finding by eye:
 * - buttons or chips in one row that are not the same height or do not start at the same top;
 * - form fields side by side whose inputs do not line up;
 * - text that spills out of its button, chip, tab, label or card;
 * - anything outside the screen (unless it sits in a sideways scroller), and a page that scrolls sideways;
 * - controls drawn on top of each other;
 * - content that stays under a bar pinned to the bottom of the screen even when the page is scrolled to its end.
 * An open sheet is audited instead of the page behind it. Every violation is listed in the failure, so one run shows
 * all of them. Screens that need a record the demo does not have (a decision, an investment plan, a statement import)
 * are reached by making one through the app, and each step on the way is audited.
 */
const flags = 'v7Shell,money,moneySupplies,moneyInvest,moneyChat,moneyAdvanced,moneyExecute,-v8Look';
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
  '/money/supplies', '/money/supplies/list', '/money/supplies/use-first', '/money/supplies/add',
  '/money/invest', '/money/invest/look', '/money/invest/goals', '/money/invest/rebalance', '/money/invest/tax',
  '/money/invest/add', '/money/invest/import', '/money/invest/kite', '/money/invest/plans', '/money/invest/plans/new',
  '/money/connections',
];
/** Detail screens the demo's data has, found from the links on these list screens. */
const details: [list: string, pattern: RegExp][] = [
  ['/money/accounts', /#\/money\/accounts\/(?!new$)[^/]+$/],
  ['/money/spend', /#\/money\/spend\/e\/[^/]+$/],
  ['/money/supplies', /#\/money\/supplies\/(?!add$|list$|use-first$)[^/]+$/],
  ['/money/invest', /#\/money\/invest\/h\/[^/]+$/],
  ['/money/invest/goals', /#\/money\/invest\/goals\/[^/]+$/],
];

test.use({ locale: 'en-IN', timezoneId: 'Asia/Kolkata' });

/** Runs in the page: every layout violation on the Money page (or the open sheet), as readable lines. */
function auditLayout(): string[] {
  const out: string[] = [];
  const main = document.querySelector('main.money-page');
  const sheets = [...document.querySelectorAll('dialog[open]')].filter(sheet => sheet.matches(':modal') && sheet.getBoundingClientRect().height > 0);
  const roots = sheets.length ? sheets : main ? [main] : [];
  if (!roots.length) return ['no Money page'];
  const width = document.documentElement.clientWidth;
  const hidden = (el: Element) => Boolean(el.closest('.v7-sr-only, [aria-hidden="true"], [hidden], .money-date-native, [inert]'));
  const shown = (el: Element) => {
    const box = el.getBoundingClientRect();
    if (box.width < 1 || box.height < 1 || hidden(el)) return false;
    // Closed <details> content still has a box; checkVisibility knows it is not drawn.
    return el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && Number(getComputedStyle(el).opacity) > 0.05;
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
  /** The nearest fixed or sticky box around an element, if any: it moves separately from the content it covers. */
  const pinnedOf = (el: Element) => {
    for (let node: Element | null = el; node && node !== document.body; node = node.parentElement) {
      if (/^(fixed|sticky)$/.test(getComputedStyle(node).position)) return node;
    }
    return null;
  };
  const round = (value: number) => Math.round(value);
  const overlap = (p: DOMRect, q: DOMRect) => [Math.min(p.right, q.right) - Math.max(p.left, q.left), Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top)];
  const controlSelector = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"]';
  const hasText = (el: Element) => [...el.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
  if (document.documentElement.scrollWidth > width + 1) out.push(`the page scrolls sideways: ${document.documentElement.scrollWidth}px wide on a ${width}px screen`);

  for (const root of roots) {
    const all = [...root.querySelectorAll('*')].filter(shown);

    // Outside the screen (the outermost offender only).
    for (const el of all) {
      if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
      const box = el.getBoundingClientRect();
      if (box.right <= width + 1 && box.left >= -1) continue;
      if (scrollerOf(el)) continue;
      const parent = el.parentElement;
      if (parent && parent !== root && root.contains(parent)) {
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

    // Controls drawn over each other. A pinned bar over scrolling content is checked at the end of the page instead.
    const controls = all.filter(el => el.matches(controlSelector));
    for (let i = 0; i < controls.length; i++) {
      for (let j = i + 1; j < controls.length; j++) {
        const a = controls[i], b = controls[j];
        if (a.contains(b) || b.contains(a) || pinnedOf(a) !== pinnedOf(b)) continue;
        const [x, y] = overlap(a.getBoundingClientRect(), b.getBoundingClientRect());
        if (x > 2 && y > 2 && !scrollerOf(a) && !scrollerOf(b)) out.push(`controls overlap: ${label(a)} and ${label(b)} by ${round(x)}×${round(y)}px`);
      }
    }
  }

  // Scrolled to its end, nothing on the page may stay under a bar pinned to the bottom of the screen.
  if (!sheets.length && main) {
    let scroller: Element = document.scrollingElement ?? document.documentElement;
    for (let node = main.parentElement; node && node !== document.body; node = node.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 1) { scroller = node; break; }
    }
    const before = scroller.scrollTop;
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'instant' });
    const bars = [...document.querySelectorAll('body *')].filter(el => {
      if (!/^(fixed|sticky)$/.test(getComputedStyle(el).position) || !shown(el)) return false;
      const box = el.getBoundingClientRect();
      return box.bottom >= innerHeight - 2 && box.top >= innerHeight / 2 && box.width > width / 2;
    });
    const content = [...main.querySelectorAll('*')].filter(el => (el.matches(controlSelector) || hasText(el)) && shown(el) && !pinnedOf(el) && !el.closest('svg'));
    for (const bar of bars) {
      const area = bar.getBoundingClientRect();
      for (const el of content) {
        if (bar.contains(el)) continue;
        const [x, y] = overlap(area, el.getBoundingClientRect());
        if (x > 2 && y > 2) out.push(`at the end of the page ${label(el)} stays under ${label(bar)} by ${round(y)}px`);
      }
    }
    scroller.scrollTo({ top: before, behavior: 'instant' });
  }
  return [...new Set(out)];
}

async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))));
}

async function ready(page: Page) {
  const main = page.locator('main.money-page');
  await expect(main).toBeVisible();
  await expect(page.locator('main.money-page[data-view="loading"], main.money-page .money-loading')).toHaveCount(0, { timeout: 15_000 });
  await page.waitForLoadState('networkidle').catch(() => undefined);
  const show = main.locator('header').getByRole('button', { name: 'Show amounts', exact: true });
  if (await show.count()) await show.click();
  await expect(page.locator('main.money-page .v7-skeleton')).toHaveCount(0, { timeout: 15_000 });
}

async function open(page: Page, profile: keyof typeof profiles, route: string) {
  await page.setViewportSize({ width: layouts[0].width, height: layouts[0].height });
  await page.goto(url(profile, route));
  await ready(page);
}

/** Audits the current screen at every layout, then again with every collapsed section on it open. */
async function auditAt(page: Page, where: string): Promise<string[]> {
  const found: string[] = [];
  for (const sections of ['', ' (sections open)']) {
    if (sections) {
      const opened = await page.evaluate(() => {
        const root = [...document.querySelectorAll('dialog[open]')].find(sheet => sheet.matches(':modal')) ?? document.querySelector('main.money-page');
        const closed = [...root?.querySelectorAll('details:not([open])') ?? []];
        for (const details of closed) (details as HTMLDetailsElement).open = true;
        return closed.length;
      });
      if (!opened) break;
    }
    for (const layout of layouts) {
      await page.setViewportSize({ width: layout.width, height: layout.height });
      await page.evaluate(text => { document.documentElement.style.fontSize = text + '%'; }, layout.text);
      await settle(page);
      for (const line of await page.evaluate(auditLayout)) found.push(`${where}${sections} @${layout.width}px ${layout.text}%: ${line}`);
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
    await page.setViewportSize({ width: layouts[0].width, height: layouts[0].height });
  }
  return found;
}

const here = (page: Page) => decodeURIComponent(new URL(page.url()).hash.slice(1));

test.beforeEach(async ({ page }) => { await setBetaTesting(page); });

for (const profile of Object.keys(profiles) as (keyof typeof profiles)[]) {
  for (const route of routes) {
    test(`Money layout audit · ${profile === 'empty' ? 'no data' : 'demo data'} · ${route}`, async ({ page }) => {
      await open(page, profile, route);
      expect(await auditAt(page, `${profile} ${route}`), 'layout violations').toEqual([]);
    });
  }
}

test('Money layout audit · catches each kind of fault when one is planted on a Money screen', async ({ page }) => {
  // Guards against an audit that passes because it measures nothing.
  await open(page, 'data', '/money/settings');
  await page.evaluate(() => {
    const plant = document.createElement('section');
    plant.innerHTML = `
      <div style="display:flex;gap:8px"><button type="button" style="height:44px">Short</button><button type="button" style="height:60px">Tall</button></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;align-items:start">
        <div class="v7-field-group"><label>One</label><input class="v7-field"></div>
        <div class="v7-field-group"><label>Two<br>lines</label><input class="v7-field"></div>
      </div>
      <button type="button" class="money-choice" style="width:48px;white-space:nowrap;overflow:visible">Yesterday afternoon</button>
      <div style="position:relative;height:60px"><button type="button" style="position:absolute;left:0;top:0;width:120px;height:44px">First</button><button type="button" style="position:absolute;left:40px;top:8px;width:120px;height:44px">Second</button></div>
      <p style="width:200vw">Wider than the screen</p>
      <div style="position:fixed;left:0;right:0;bottom:0;height:40vh;background:black"></div>`;
    document.querySelector('main.money-page')!.append(plant);
  });
  await settle(page);
  const found = (await page.evaluate(auditLayout)).join('\n');
  for (const fault of [/buttons in one row do not line up/, /fields side by side do not line up/, /text spills out of button\.money-choice/,
    /controls overlap: button "First" and button "Second"/, /outside the screen: p "Wider than the screen"/,
    /at the end of the page .* stays under div/]) expect(found).toMatch(fault);
});

test('Money layout audit · demo data · detail screens', async ({ page }) => {
  test.setTimeout(180_000);
  const found: string[] = [];
  for (const [list, pattern] of details) {
    await open(page, 'data', list);
    const hrefs = await page.locator('main.money-page a[href]').evaluateAll(links => links.map(link => link.getAttribute('href') ?? ''));
    const href = hrefs.find(value => pattern.test(value));
    if (!href) { found.push(`${list}: no detail link matching ${pattern}`); continue; }
    const route = href.slice(href.indexOf('#') + 1);
    await open(page, 'data', route);
    found.push(...await auditAt(page, `data ${route}`));
    if (route.startsWith('/money/spend/e/')) {
      await open(page, 'data', route + '/replace');
      found.push(...await auditAt(page, `data ${route}/replace`));
    }
  }
  expect(found, 'layout violations').toEqual([]);
});

test('Money layout audit · demo data · sheets', async ({ page }) => {
  test.setTimeout(120_000);
  const found: string[] = [];
  await open(page, 'data', '/money/forecast');
  await page.locator('main.money-page .money-cash-marker-button').first().click();
  await expect(page.getByRole('dialog', { name: /^Cash events on / })).toBeVisible();
  found.push(...await auditAt(page, 'data /money/forecast cash events sheet'));
  await open(page, 'data', '/money/import');
  await page.getByRole('button', { name: /^Statement account/ }).click();
  await expect(page.getByRole('dialog', { name: 'Statement account' })).toBeVisible();
  found.push(...await auditAt(page, 'data /money/import account picker'));
  expect(found, 'layout violations').toEqual([]);
});

test('Money layout audit · demo data · a travel decision, from the question to the journal', async ({ page }) => {
  test.setTimeout(180_000);
  await page.clock.setFixedTime(new Date('2027-01-15T08:29:45+05:30'));
  const found: string[] = [];
  await open(page, 'data', '/money/ask');
  await page.getByRole('button', { name: 'Cab or train?', exact: true }).click();
  await page.getByRole('button', { name: 'Ask Lemma', exact: true }).click();
  await expect(page.locator('input[name="neededOn"]')).toBeVisible();
  found.push(...await auditAt(page, 'data /money/ask travel question'));
  await page.getByLabel('Leave at', { exact: true }).fill('08:30');
  await page.getByLabel('Arrive by', { exact: true }).fill('09:00');
  await page.getByLabel('Train cost (₹)', { exact: true }).fill('35');
  await page.getByLabel('Train time (minutes)', { exact: true }).fill('15');
  await page.getByLabel('Train delay buffer (minutes)', { exact: true }).fill('5');
  await page.getByLabel('Cab cost (₹)', { exact: true }).fill('280');
  await page.getByLabel('Cab time (minutes)', { exact: true }).fill('20');
  await page.getByLabel('Cab delay buffer (minutes)', { exact: true }).fill('5');
  await page.getByRole('button', { name: 'Ask Lemma', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose Train.', exact: true })).toBeVisible();
  await ready(page);
  found.push(...await auditAt(page, `data ${here(page)} travel answer`));
  await open(page, 'data', '/money/decisions');
  found.push(...await auditAt(page, 'data /money/decisions with a decision'));
  const href = (await page.locator('main.money-page a[href]').evaluateAll(links => links.map(link => link.getAttribute('href') ?? '')))
    .find(value => /#\/money\/d\/[^/]+$/.test(value));
  if (!href) found.push('/money/decisions: no link to the decision');
  else {
    await open(page, 'data', href.slice(href.indexOf('#') + 1));
    found.push(...await auditAt(page, 'data /money/d/<decision>'));
  }
  expect(found, 'layout violations').toEqual([]);
});

test('Money layout audit · demo data · an investment plan, from the draft to the list', async ({ page }) => {
  test.setTimeout(180_000);
  const found: string[] = [];
  await open(page, 'data', '/money/invest/plans/new');
  await page.getByLabel('Exchange symbol', { exact: true }).fill('INFY');
  await page.getByLabel('Quantity', { exact: true }).fill('2');
  await page.getByLabel('Limit price (₹)', { exact: true }).fill('1500');
  await page.getByLabel('Quoted charges (₹)', { exact: true }).fill('20');
  await page.getByRole('button', { name: 'Review per-order estimates', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Propose orders', exact: true })).toBeEnabled();
  found.push(...await auditAt(page, 'data /money/invest/plans/new reviewed'));
  await page.getByRole('button', { name: 'Propose orders', exact: true }).click();
  await expect.poll(() => here(page)).toMatch(/^\/money\/invest\/plans\/(?!new$)[^/]+$/);
  await ready(page);
  found.push(...await auditAt(page, 'data /money/invest/plans/<plan>'));
  await open(page, 'data', '/money/invest/plans');
  found.push(...await auditAt(page, 'data /money/invest/plans with a plan'));
  expect(found, 'layout violations').toEqual([]);
});

test('Money layout audit · demo data · a statement import, from the file to its proof', async ({ page }) => {
  test.setTimeout(180_000);
  const found: string[] = [];
  await open(page, 'data', '/money/import');
  await page.getByRole('button', { name: /^Statement account/ }).click();
  await page.getByRole('dialog', { name: 'Statement account' }).getByRole('radio', { name: /^HDFC Savings/ }).click();
  await page.locator('input[type=file]').setInputFiles('tests/e2e/fixtures/locked-money-statement.pdf');
  await page.getByRole('button', { name: 'Preview statement' }).click();
  const password = page.getByLabel('PDF password', { exact: true });
  await expect(password).toBeFocused();
  found.push(...await auditAt(page, 'data /money/import password'));
  await password.fill('example-only');
  await page.getByRole('button', { name: 'Preview statement' }).click();
  await expect.poll(() => here(page)).toMatch(/^\/money\/import\/[^/]+$/);
  await ready(page);
  found.push(...await auditAt(page, 'data /money/import/<statement>'));
  await open(page, 'data', '/money/import');
  found.push(...await auditAt(page, 'data /money/import with a statement'));
  expect(found, 'layout violations').toEqual([]);
});
