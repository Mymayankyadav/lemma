import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {expect, test, type Page} from '@playwright/test';
import {build} from 'vite';

type Harness = {
  show: (id: string, options?: {night?: boolean}) => boolean;
  lineScreenGroups: Record<string, string[]>;
};
const here = fileURLToPath(new URL('.', import.meta.url));
const areas = existsSync(here + 'screens') ? readdirSync(here + 'screens').filter(file => file.endsWith('.tsx')).map(file => file.slice(0, -4)).sort() : [];
const files = new Map<string, string>();
let entry = '', style = '';
test.describe.configure({mode: 'serial'});
test.use({serviceWorkers: 'block', reducedMotion: 'reduce'});

test.beforeAll(async () => {
  const built = await build({configFile: false, logLevel: 'silent', define: {
    'process.env.NODE_ENV': '"production"', 'import.meta.env.VITE_ALLOW_FLAG_OVERRIDES': '"1"',
  }, build: {write: false, modulePreload: false, cssCodeSplit: false,
    rollupOptions: {input: fileURLToPath(new URL('./today-harness.tsx', import.meta.url))}}});
  for (const file of (Array.isArray(built) ? built[0] : built as {output: unknown[]}).output as {
    type: string; fileName: string; isEntry?: boolean; code?: string; source?: string | Uint8Array;
  }[]) {
    if (file.type === 'chunk') {
      files.set('/' + file.fileName, file.code!);
      if (file.isEntry) entry = file.fileName;
    } else if (file.fileName.endsWith('.css')) style += String(file.source);
  }
});

async function openHarness(page: Page) {
  await page.route('https://line.test/**', async route => {
    const {pathname} = new URL(route.request().url());
    if (pathname === '/') return route.fulfill({contentType: 'text/html', body: `<!doctype html>
      <html lang="en" data-v7 data-v8="true" data-v12="true" data-line="true"><head><meta charset="utf-8">
      <link rel="stylesheet" href="/lemma/fonts/line/fonts.css"><style>${style}
      body{margin:0}*,*::before,*::after{box-sizing:border-box}</style></head>
      <body><script type="module" src="/${entry}"></script></body></html>`});
    if (files.has(pathname)) return route.fulfill({contentType: 'text/javascript', body: files.get(pathname)});
    if (pathname.startsWith('/lemma/fonts/line/')) {
      const file = fileURLToPath(new URL('../../../public' + pathname.slice('/lemma'.length), import.meta.url));
      if (existsSync(file)) return route.fulfill({body: readFileSync(file), contentType: file.endsWith('.css') ? 'text/css' : 'font/woff2'});
    }
    return route.fulfill({status: 404, body: ''});
  });
  await page.goto('https://line.test/?demo=1&flags=v7Shell,v8Look,v12Look,lineLook');
  await page.waitForFunction(() => 'show' in window);
}

async function show(page: Page, id: string, night = false) {
  expect(await page.evaluate(({id, night}) => (window as unknown as Harness).show(id, {night}), {id, night})).toBe(true);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

test('an unknown screen is refused without replacing the current view', async ({page}) => {
  await openHarness(page);
  await show(page, '__frame');
  expect(await page.evaluate(() => (window as unknown as Harness).show('__not_a_screen'))).toBe(false);
  await expect(page.getByRole('main', {name: 'Empty page'})).toBeVisible();
});

test('the frame keeps a high status bar and navigation area clear', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await openHarness(page);
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--safe-area-inset-top', '52px');
    document.documentElement.style.setProperty('--safe-area-inset-bottom', '48px');
  });
  await show(page, '__frame');
  const title = await page.getByRole('heading', {name: 'Empty page'}).boundingBox();
  const places = await page.getByRole('navigation', {name: 'Places'}).boundingBox();
  const bar = await page.locator('.ln-frame .ln-bar').boundingBox();
  expect(title).not.toBeNull();
  expect(places).not.toBeNull();
  expect(bar).not.toBeNull();
  expect(title!.y).toBeCloseTo(64, 1);
  expect(844 - places!.y - places!.height).toBeCloseTo(48, 1);
  expect(bar!.height).toBeCloseTo(60, 1);
  expect(bar!.y + bar!.height).toBeLessThanOrEqual(places!.y);
});

for (const area of areas) test(`${area}: every registered screen fits its frame by day and at night`, async ({page}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openHarness(page);
  const ids = await page.evaluate(area => (window as unknown as Harness).lineScreenGroups[area], area);
  expect(ids.length).toBeGreaterThan(0);
  for (const width of [320, 390, 1180]) for (const night of [false, true]) for (const id of ids) {
    await page.setViewportSize({width, height: width === 1180 ? 820 : 844});
    await show(page, id, night);
    const context = `${area}/${id}, ${width} wide, ${night ? 'night' : 'day'}`;
    expect(errors, context).toEqual([]);
    await expect(page.getByRole('main'), context).toHaveCount(1);
    const checks = await page.evaluate(() => {
      const visible = (element: HTMLElement) => {
        const rect = element.getBoundingClientRect(), style = getComputedStyle(element);
        return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none' &&
          !element.closest('[hidden], [inert], [aria-hidden="true"]');
      };
      const inputs = [...document.querySelectorAll<HTMLElement>('input, textarea, [contenteditable="true"]')]
        .filter(element => visible(element) && !(element instanceof HTMLInputElement && ['hidden', 'checkbox', 'radio', 'range', 'button', 'submit', 'file'].includes(element.type)));
      const controls = [...document.querySelectorAll<HTMLElement>('a[href], button, input:not([type="hidden"]), textarea, select, summary, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"]')].filter(visible);
      const small: string[] = [];
      controls.forEach((element, index) => {
        const rect = element.getBoundingClientRect(), minimumWidth = element.closest('[data-days]') ? 38 : 48;
        if (rect.width < minimumWidth - .5 || rect.height < 47.5) small.push(`${element.tagName.toLowerCase()} ${index}: ${Math.round(rect.width)} x ${Math.round(rect.height)}`);
      });
      return {inputs: inputs.length, overflow: document.documentElement.scrollWidth - innerWidth, small};
    });
    expect(checks.inputs, context).toBeLessThanOrEqual(1);
    expect(checks.overflow, context).toBeLessThanOrEqual(0);
    expect(checks.small, context).toEqual([]);
  }
});

test('the study answer names the table without a second clipped text reading',async({page})=>{
  await openHarness(page);
  await show(page,'23');
  const table=page.getByRole('table');
  await expect(table).toHaveAccessibleName('Minutes studied each day by subject');
  await expect(table.locator('caption')).toHaveText('');
});
