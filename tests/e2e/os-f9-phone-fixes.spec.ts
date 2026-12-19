import {expect, test, type Page} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';
import {V12_FLAGS} from './helpers/v12-audit';
import {openLiveToday} from './helpers/live-today';

// OS-F9 (Owner, 13 Dec 2026, release Canary on his phone): phone fixes behind v12Look. The Android app is edge to edge:
// Capacitor's SystemBars (insetsHandling "css") provides --safe-area-inset-top while env() stays 0 in older WebViews.
test.use({serviceWorkers: 'block', deviceScaleFactor: 1});
const INSET = 40;

async function androidInset(page: Page) {
  await setBetaTesting(page);
  await page.addInitScript(inset => {
    const apply = () => {
      if (document.getElementById('os-f9-inset') || !document.documentElement) return;
      const style = document.createElement('style');
      style.id = 'os-f9-inset';
      style.textContent = `:root{--safe-area-inset-top:${inset}px;--safe-area-inset-bottom:16px}`;
      document.documentElement.append(style);
    };
    apply();
    document.addEventListener('DOMContentLoaded', apply);
  }, INSET);
}

const routes: Array<[string, string]> = [
  ['Today', '/'], ['Study', '/projects'], ['Review', '/review'], ['Calendar', '/calendar'], ['Progress', '/insights'], ['Progress Log', '/log'],
  ['Life', '/life'], ['Path', '/p/real-analysis'], ['Checkpoint', '/p/real-analysis/cp/CP4'], ['Inbox', '/proposals'], ['Settings', '/settings'],
  ['Settings page', '/settings?section=appearance'], ['More', '/more'], ['Money', '/money'], ['Goals', '/goals'], ['Not found', '/nowhere'],
];

for (const [name, path] of routes) {
  test(`${name}: the bar is drawn below the status bar inset and its colour runs under it`, async ({page}) => {
    await androidInset(page);
    await page.goto(`./?demo=1&flags=${V12_FLAGS}#${path}`);
    const bar = page.locator('header.v12-appbar').first();
    await expect(bar).toBeVisible({timeout: 15_000});
    const geometry = await bar.evaluate((element, inset) => {
      const box = element.getBoundingClientRect();
      const controls = [...element.querySelectorAll('button, a, h1, p, svg')].filter(item => item.checkVisibility()).map(item => item.getBoundingClientRect().top);
      return {top: box.top, height: box.height, first: Math.min(...controls), inset};
    }, INSET);
    // (A banner above the bar, such as the offline notice, moves the bar down; its controls never rise above the inset.)
    expect(geometry.first).toBeGreaterThanOrEqual(INSET);
    // 56 px of bar below the inset.
    expect(Math.round(geometry.height)).toBe(56 + INSET);
    // Nothing else is drawn in the status bar band at the top of the page.
    const hidden = await page.evaluate(inset => [...document.querySelectorAll('main button, main a[href], main h1, main h2')]
      .filter(item => item.checkVisibility() && item.getBoundingClientRect().top < inset - 1 && item.getBoundingClientRect().bottom > 1).length, INSET);
    expect(hidden).toBe(0);
  });
}

test('without an inset (a browser) the bar is 56 px as before', async ({page}) => {
  await setBetaTesting(page);
  await page.goto(`./?demo=1&flags=${V12_FLAGS}#/log`);
  const bar = page.locator('header.v12-appbar').first();
  await expect(bar).toBeVisible({timeout: 15_000});
  expect(Math.round((await bar.boundingBox())!.height)).toBe(56);
});

test('Today does not add the inset twice', async ({page}) => {
  await androidInset(page);
  await page.goto(`./?demo=1&flags=${V12_FLAGS}#/`);
  const bar = page.locator('header.v12-appbar').first();
  await expect(bar).toBeVisible({timeout: 15_000});
  const first = await bar.evaluate(element => Math.min(...[...element.querySelectorAll('button, a, h1, p')].filter(item => item.checkVisibility()).map(item => item.getBoundingClientRect().top)));
  // One inset (40) plus the bar's own padding (a 44 px control in 56 px): not 80.
  expect(first).toBeGreaterThanOrEqual(INSET);
  expect(first).toBeLessThan(INSET + 16);
});

test('a full-height sheet keeps its head below the inset', async ({page}) => {
  await androidInset(page);
  await page.goto(`./?demo=1&flags=${V12_FLAGS}#/money/log`);
  const head = page.locator('dialog[open] .v12-sheet-head, dialog[open] .v12-pg-head').first();
  await expect(head).toBeVisible({timeout: 15_000});
  expect((await head.boundingBox())!.y).toBeGreaterThanOrEqual(INSET - 1);
});

// Tutor keyboard (study session composer): with v12Look on the v8 screens' 48 px minimum reached each key, so ten keys
// needed 480 px and the rows ran off a phone ("top row ends at i, middle row at k, no backspace, Enter clipped").
const tutor = '/lemma/?demo=1&flags=v7Shell,v6Shell,tutorScratch#/p/real-analysis/cp/CP4/tutor';
const keyboardSizes = [{width: 320, height: 640}, {width: 360, height: 780}, {width: 390, height: 844}, {width: 430, height: 932},
  {width: 844, height: 390}, {width: 768, height: 1024}, {width: 1180, height: 820}];
for (const size of keyboardSizes) {
  test(`the tutor keyboard keeps every key inside the screen at ${size.width}x${size.height}`, async ({page}) => {
    await androidInset(page);
    await page.setViewportSize(size);
    await page.goto(tutor);
    await expect(page.locator('html')).toHaveAttribute('data-v12', '');
    await page.getByRole('button', {name: 'Write a question', exact: true}).click();
    await page.getByRole('textbox', {name: 'Your answer', exact: true}).focus();
    const keyboard = page.getByRole('group', {name: 'Answer keyboard', exact: true});
    await expect(keyboard).toBeVisible();
    const rows = await keyboard.evaluate(element => {
      const box = element.getBoundingClientRect();
      return {left: box.left, right: box.right, rows: [...element.querySelectorAll('.rows > .row')].map(row => {
        const keys = [...row.children].filter(key => key.matches('.k'));
        return {labels: keys.map(key => key.getAttribute('aria-label')), left: Math.min(...keys.map(key => key.getBoundingClientRect().left)),
          right: Math.max(...keys.map(key => key.getBoundingClientRect().right)), widths: keys.map(key => key.getBoundingClientRect().width)};
      }), scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth};
    });
    expect(rows.rows.map(row => row.labels.length)).toEqual([10, 9, 9, 6]);
    expect(rows.rows[0]!.labels.join('')).toBe('qwertyuiop');
    expect(rows.rows[1]!.labels.join('')).toBe('asdfghjkl');
    expect(rows.rows[2]!.labels[0]).toBe('Shift');
    expect(rows.rows[2]!.labels.at(-1)).toBe('Delete');
    expect(rows.rows[3]!.labels).toEqual(['?123', ',', 'Maths symbols', 'Space', '.', 'New line']);
    for (const row of rows.rows) {
      expect(row.left).toBeGreaterThanOrEqual(rows.left - 0.5);
      expect(row.right).toBeLessThanOrEqual(Math.min(rows.right, size.width) + 0.5);
    }
    // Letters share the width evenly.
    const letters = rows.rows[0]!.widths;
    expect(Math.max(...letters) - Math.min(...letters)).toBeLessThan(1);
    expect(rows.scroll).toBe(0);
    for (const name of ['Delete', 'New line', 'p', 'l']) await expect(keyboard.getByRole('button', {name, exact: true})).toBeInViewport({ratio: 1});
  });
}

test('the tutor keyboard still opens its symbol pages', async ({page}) => {
  await androidInset(page);
  await page.goto(tutor);
  await page.getByRole('button', {name: 'Write a question', exact: true}).click();
  await page.getByRole('textbox', {name: 'Your answer', exact: true}).focus();
  const keyboard = page.getByRole('group', {name: 'Answer keyboard', exact: true});
  await keyboard.getByRole('button', {name: '?123', exact: true}).click();
  await expect(keyboard.getByRole('button', {name: '7', exact: true})).toBeInViewport({ratio: 1});
  await keyboard.getByRole('button', {name: 'ABC', exact: true}).click();
  await keyboard.getByRole('button', {name: 'Maths symbols', exact: true}).click();
  await expect(keyboard.getByRole('group', {name: 'Math categories'})).toBeVisible();
});

// Today (frame today-after-phone): Needs you rows are chevron rows, and "…" is a menu of what Today has.
test('Needs you rows are the frame\'s chevron rows, with their actions kept', async ({page}) => {
  await androidInset(page);
  await page.goto(`./?demo=1&flags=${V12_FLAGS}#/`);
  const rows = page.locator('.v12-today-needs li[data-needs-kind]');
  await expect(rows.first()).toBeVisible({timeout: 15_000});
  // No outlined Open / Watch / Mark paid button beside the row.
  await expect(page.locator('.v12-today-needs .v8-today-needs-action')).toHaveCount(0);
  const first = rows.first();
  const main = first.locator('button.v8-list-main');
  await expect(main).toBeVisible();
  // Tile, title over detail, chevron; the action is the row's name for assistive technology.
  await expect(main.locator('.v8-list-leading')).toBeVisible();
  await expect(main.locator('.v8-list-value svg')).toBeVisible();
  expect(await main.getAttribute('aria-label')).toBeNull();
  const name = await main.evaluate(element => element.textContent ?? '');
  expect(name).toMatch(/Open|Watch|Mark paid|Add to calendar|Start|Open report|Continue reading/);
  // OS-F10 Part F (Owner's settled design, R9–R12): no ⋯ on the row; the whole row opens a sheet that keeps its actions.
  await expect(first.getByRole('button', {name: /^Actions for /})).toHaveCount(0);
  // The row is a 62 px-high touch row (frame), not a 44 px button in a taller row.
  expect(Math.round((await main.boundingBox())!.height)).toBeGreaterThanOrEqual(60);
  const lines = await main.evaluate(row => {
    const title = row.querySelector<HTMLElement>('.v8-today-needs-title > span:first-child')!;
    const detail = row.querySelector<HTMLElement>('.v8-list-subtitle')!;
    title.textContent = 'Algebra 1 study plan - open-ended revision for review '.repeat(6);
    detail.textContent = 'Long reason '.repeat(20);
    return [title,detail].map(node=>({height:node.clientHeight,line:parseFloat(getComputedStyle(node).lineHeight),overflow:getComputedStyle(node).textOverflow,whiteSpace:getComputedStyle(node).whiteSpace,clipped:node.scrollWidth>node.clientWidth}));
  });
  for(const line of lines){
    expect(line.overflow).toBe('ellipsis');expect(line.whiteSpace).toBe('nowrap');
    expect(line.clipped).toBe(true);expect(line.height).toBeLessThanOrEqual(Math.ceil(line.line));
  }
  const box = (await main.boundingBox())!;
  expect(box.width).toBeGreaterThan(250);
  await main.click();
  const actions = page.getByRole('dialog').getByRole('button', {name: /Open|Watch|Mark paid|Add to calendar|Start|Open report|Continue reading/});
  await expect(actions.first()).toBeVisible();
});

test('the Today More menu holds what Today has, not a single Settings row', async ({page}) => {
  await androidInset(page);
  await page.goto(`./?demo=1&flags=${V12_FLAGS}#/`);
  await page.getByRole('button', {name: 'More', exact: true}).click();
  const menu = page.getByRole('menu', {name: 'More'});
  await expect(menu).toBeVisible();
  const sheet=page.getByRole('dialog', {name:'More'});
  await expect(sheet.getByRole('button',{name:'Close',exact:true})).toBeVisible();
  await expect(sheet.getByRole('button',{name:'Cancel',exact:true})).toHaveCount(0);
  await expect(menu.getByRole('menuitem')).toHaveText(['Close the day', 'Quick note', 'All spaces', 'Settings', 'Connections', 'Security', 'Browser']);
  for (const item of await menu.getByRole('menuitem').all()) await expect(item).toBeInViewport({ratio: 1});
  await menu.getByRole('menuitem', {name: 'All spaces'}).click();
  await expect(page).toHaveURL(/#\/more$/);
});

// Loading (frame today-loading): the page has its bar at once, then one card that says what is happening; it does not
// change shape when the day arrives ("a grey skeleton, then Today's skeleton, then Finding your next step…").
test.describe('live Today', () => {
  test.use({locale: 'en-IN', timezoneId: 'Asia/Kolkata'});
  test('loading Today is the frame\'s Checking your day, with its bar, and then the real step', async ({page}, testInfo) => {
    const {releaseBoot} = await openLiveToday(page, {family: 'today-loading', scheme: 'dark'});
    try {
      await expect(page.locator('header.v12-appbar').getByRole('heading', {name: 'Today', level: 1})).toBeVisible();
      const card = page.getByRole('region', {name: 'Your next step'});
      await expect(card.getByRole('heading', {name: 'Checking your day'})).toBeVisible();
      await expect(card.getByText('Updating today')).toBeVisible();
      await expect(card.getByRole('link', {name: 'Open calendar'})).toBeVisible();
      await expect(page.getByRole('region', {name: 'Ready when you are'})).toBeVisible();
      await expect(page.getByRole('status').filter({hasText: 'Loading Today'})).toHaveCount(1);
      // No bare grey skeleton blocks, and never the old "Finding your next step…" card.
      await expect(page.locator('.v8-skeleton')).toHaveCount(0);
      await expect(page.getByText('Finding your next step…')).toHaveCount(0);
      await testInfo.attach('loading', {body: await page.screenshot(), contentType: 'image/png'});
    } finally {
      releaseBoot();
    }
    await expect(page.getByRole('region', {name: 'Your next step'}).getByRole('heading', {name: 'Review 20 of 23 cards'})).toBeVisible();
    await expect(page.locator('.v12-nav-count')).toHaveText('23');
    await expect(page.getByRole('button', {name: 'Quick focus', exact: true})).toHaveText('Quick focus');
    await expect(page.getByRole('region', {name: 'Ready when you are'})).toHaveCount(0);
    await testInfo.attach('loaded', {body: await page.screenshot(), contentType: 'image/png'});
  });
});

test.describe('live Calendar', () => {
  test.use({locale: 'en-IN', timezoneId: 'Asia/Kolkata'});
  test('the Day view shows the day although the due rows and tasks never answer', async ({page}) => {
    await openLiveToday(page, {family: 'today-connected', scheme: 'dark'});
    const stalled: string[] = [];
    await page.route(/\/rest\/v1\/rpc\/(list_tasks|list_deadlines|list_practice_topics|tasks_page|deadlines_page|practice_topics_page)|\/rest\/v1\/(tasks|deadlines|practice_topics)/, route => {
      stalled.push(new URL(route.request().url()).pathname);
      // Never answered, as a request that hangs in a WebView.
    });
    await page.evaluate(() => { location.hash = '#/calendar?view=day'; });
    await expect(page.locator('header.v12-appbar').getByRole('heading', {name: 'Calendar'})).toBeVisible();
    await expect(page.locator('.v7-cal-skeleton')).toHaveCount(0, {timeout: 8_000});
    await expect(page.getByText('Loading calendar')).toHaveCount(0);
    expect(stalled.length, 'the secondary reads were really held').toBeGreaterThan(0);
  });
});
