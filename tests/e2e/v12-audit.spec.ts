import {mkdirSync, writeFileSync} from 'node:fs';
import {expect, test, type Page} from '@playwright/test';
import {observeImports} from './helpers/v12-import-observation';
import {setBetaTesting} from './helpers/beta';
import {V12_FLAGS, auditV12, type V12Finding} from './helpers/v12-audit';

// V12 QA gate (V11-09): every route of the live router table at 390x844 and 1180x820, day and night, with v8Look and
// v12Look on. Each screen must render its tier's bar (spec section 6): hub, detail, focus, or a sheet head over its
// screen. `any` marks a screen the spec gives no tier for; its bar must still render. The rule findings (targets,
// text sizes, marks, hub names, axe) are a non-blocking report until the Owner makes v12Look default on: each names
// its route and element and goes to test-results/v12-audit/.
type Tier = 'hub' | 'detail' | 'focus' | 'sheet' | 'any';
type Screen = {path: string; tier: Tier; route?: string; demo?: string};
const screens: Screen[] = [
  {route: '/', path: '/', tier: 'hub'},
  {route: '/study', path: '/study', tier: 'hub'},
  {route: '/projects', path: '/projects', tier: 'detail'},
  {route: '/projects/new', path: '/projects/new', tier: 'sheet'},
  {route: '/p/:slug', path: '/p/real-analysis', tier: 'detail'},
  // OS-F8 VP01: frame checkpoint draws the checkpoint as a detail page under its path (Back to Real Analysis, nav).
  {route: '/p/:slug/cp/:code', path: '/p/real-analysis/cp/CP4', tier: 'detail'},
  {route: '/s/:slug/:n', path: '/s/real-analysis/7', tier: 'detail'},
  {route: '/p/:slug/tutor', path: '/p/real-analysis/tutor', tier: 'focus'},
  {route: '/p/:slug/cp/:code/tutor', path: '/p/real-analysis/cp/CP4/tutor', tier: 'focus'},
  {route: '/proposals', path: '/proposals', tier: 'detail'},
  {route: '/proposals/:id', path: '/proposals/proposal-6', tier: 'detail'},
  {route: '/review', path: '/review', tier: 'detail'},
  {route: '/review/run', path: '/review/run', tier: 'focus'},
  {route: '/review/done', path: '/review/done', tier: 'detail'},
  {route: '/cards', path: '/cards', tier: 'detail'},
  {route: '/cards/:no', path: '/cards/1', tier: 'detail'},
  {route: '/practice', path: '/practice', tier: 'detail'},
  {route: '/atlas', path: '/atlas', tier: 'detail'},
  {route: '/calendar', path: '/calendar', tier: 'hub'},
  {path: '/calendar?view=week', tier: 'hub'},
  {route: '/tasks', path: '/tasks', tier: 'detail'},
  {route: '/week', path: '/week', tier: 'detail'},
  {route: '/notes/new', path: '/notes/new', tier: 'sheet'},
  {route: '/today/close', path: '/today/close', tier: 'focus'},
  {route: '/focus', path: '/focus', tier: 'focus'},
  {route: '/welcome', path: '/welcome', tier: 'focus', demo: 'first-use'},
  {route: '/sign-in', path: '/sign-in', tier: 'detail'},
  {route: '/insights', path: '/insights', tier: 'hub'},
  {route: '/insights/life', path: '/insights/life', tier: 'detail'},
  {route: '/log', path: '/log', tier: 'detail'},
  {route: '/life', path: '/life', tier: 'hub'},
  {route: '/life/activity', path: '/life/activity', tier: 'hub'},
  {route: '/life/mail', path: '/life/mail', tier: 'detail'},
  {route: '/life/money', path: '/life/money', tier: 'detail'},
  {route: '/life/browser', path: '/life/browser', tier: 'detail'},
  {route: '/life/web', path: '/life/web', tier: 'detail'},
  {route: '/life/memory', path: '/life/memory', tier: 'detail'},
  {route: '/life/weekly', path: '/life/weekly', tier: 'detail'},
  {route: '/money/*', path: '/money', tier: 'detail'},
  {path: '/money/spend', tier: 'detail'},
  {path: '/money/invest', tier: 'detail'},
  {path: '/money/decisions', tier: 'detail'},
  {path: '/money/supplies', tier: 'detail'},
  {path: '/money/log', tier: 'detail'},
  {route: '/more', path: '/more', tier: 'detail'},
  {route: '/more/notebook', path: '/more/notebook', tier: 'detail'},
  // OS-F8 (Q5, Q16): Goals & habits and Mindful practice "Coming soon" previews, v12Look only.
  {route: '/goals', path: '/goals', tier: 'detail'},
  {route: '/mindful', path: '/mindful', tier: 'detail'},
  {route: '/goals/:screen', path: '/goals/detail', tier: 'detail'},
  {route: '/mindful/:screen', path: '/mindful/setup', tier: 'detail'},
  {path: '/mindful/player', tier: 'focus'},
  {route: '/more/availability/:feature', path: '/more/availability/reader', tier: 'any'},
  {route: '/browser', path: '/browser', tier: 'any'},
  {route: '/read', path: '/read', tier: 'detail'},
  {route: '/read/:book/:section?', path: '/read/demo-book/1', tier: 'any'},
  {route: '/read/:book/:section/ask', path: '/read/demo-book/1/ask', tier: 'any'},
  {route: '/read/:book/:section/ask-reply', path: '/read/demo-book/1/ask-reply', tier: 'any'},
  {route: '/pad/:checkpointId?', path: '/pad', tier: 'detail'},
  {route: '/settings', path: '/settings', tier: 'detail'},
  {path: '/settings?section=appearance', tier: 'detail'},
  {route: '/connections', path: '/connections', tier: 'detail'},
  {route: '/kit', path: '/kit', tier: 'detail'},
  {route: '*', path: '/nowhere', tier: 'detail'},
];
const sizes = [{name: 'phone', width: 390, height: 844}, {name: 'wide', width: 1180, height: 820}] as const;
// Four parts per size and mode keep each test well inside its time on a busy runner.
const parts = 4, perPart = Math.ceil(screens.length / parts);
test.use({deviceScaleFactor: 1, locale: 'en-IN', timezoneId: 'Asia/Kolkata'});

async function open(page: Page, screen: Screen, ordinal: number,
  observer?: Awaited<ReturnType<typeof observeImports>>) {
  // A distinct query per screen makes every visit a fresh load (a hash change alone would keep the old screen).
  const url = `./?demo=${screen.demo ?? '1'}&flags=${V12_FLAGS}&audit=${encodeURIComponent(screen.path)}#${screen.path}`;
  observer?.visit(url, ordinal, screen.path);
  await page.goto(url);
  let predicate: 'marker' | 'bar' = 'marker';
  try {
    await expect(page.locator('html'), screen.path).toHaveAttribute('data-v12', '', {timeout: 15_000});
    predicate = 'bar';
    const bar = screen.tier === 'sheet' ? page.locator('dialog[open] .v12-sheet-head').first()
      : page.locator(screen.tier === 'any' ? 'header.v12-appbar' : `header.v12-appbar[data-tier="${screen.tier}"]`).first();
    await expect(bar, `${screen.path}: ${screen.tier} bar`).toBeVisible({timeout: 15_000});
    observer?.passed();
  } catch (error) {
    observer?.fail(predicate, error);
    throw error;
  }
}

test('the v12 audit covers the live router table', async ({page}) => {
  await setBetaTesting(page);
  await page.goto(`./?demo=1&flags=${V12_FLAGS}#/`);
  await expect.poll(() => page.evaluate(() => (Reflect.get(window, '__lemmaAuditRoutes') as string[] | undefined)?.length ?? 0),
    {timeout: 15_000}).toBeGreaterThan(0);
  const routes = await page.evaluate(() => Reflect.get(window, '__lemmaAuditRoutes') as string[]);
  expect(screens.flatMap(screen => screen.route ? [screen.route] : []).sort()).toEqual([...routes].sort());
});

for (const viewport of sizes) for (const scheme of ['light', 'dark'] as const) for (let part = 0; part < parts; part++) {
  const mode = scheme === 'light' ? 'day' : 'night', name = `${viewport.name}-${mode}-${part + 1}`;
  test(`V12 audit ${viewport.name} ${mode} part ${part + 1} of ${parts}`, async ({page}, testInfo) => {
    test.setTimeout(240_000);
    await setBetaTesting(page);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({body: ''}));
    await page.route('https://fonts.gstatic.com/**', route => route.fulfill({body: ''}));
    await page.setViewportSize(viewport);
    await page.emulateMedia({colorScheme: scheme, reducedMotion: 'reduce'});
    const report: Array<V12Finding & {route: string}> = [];
    const observer = name === 'wide-day-4' ? await observeImports(page, testInfo.project.use.baseURL, testInfo.retry) : undefined;
    let ordinal = part * perPart;
    try {
      for (const screen of screens.slice(part * perPart, (part + 1) * perPart)) {
        await open(page, screen, ++ordinal, observer);
        await page.waitForTimeout(600);
        for (const finding of await auditV12(page)) report.push({route: screen.path, ...finding});
        // OS-F10B: test the actual frontmost element, not merely whether the nav exists.
        const navigation = await page.evaluate(() => {
          const nav=document.querySelector<HTMLElement>('.v12-nav,.v12-rail');
          if(!nav?.checkVisibility({visibilityProperty:true}))return null;
          const targets=[...nav.querySelectorAll<HTMLElement>('.v12-nav-label,.v12-fab')];
          return {labels:nav.querySelectorAll('.v12-nav-label').length,covered:targets.flatMap(target=>{
            const box=target.getBoundingClientRect();
            const hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
            return hit&&nav.contains(hit)?[]:[{label:target.textContent,hit:hit?.outerHTML.slice(0,200)}];
          })};
        });
        if(screen.tier==='hub')expect(navigation,screen.path+' navigation').not.toBeNull();
        if(navigation){
          expect(navigation.labels,screen.path).toBe(5);
          expect(navigation.covered,screen.path+' covered navigation').toEqual([]);
        }
        if(screen.tier==='hub'){
          await page.evaluate(()=>{
            document.documentElement.style.setProperty('--safe-area-inset-top','40px');
            // Short/empty hubs also need enough scroll range to exercise their fixed header.
            const root=document.scrollingElement!;
            if(root.scrollHeight-root.clientHeight<240){
              const tail=document.createElement('div');tail.style.height='100vh';tail.setAttribute('aria-hidden','true');document.body.append(tail);
            }
            window.scrollTo(0,240);
          });
          await expect.poll(()=>page.evaluate(()=>window.scrollY),{message:screen.path+' scrolled'}).toBeGreaterThan(0);
          const bar=page.locator('header.v12-appbar[data-tier="hub"]').first();
          const pinned=await bar.evaluate(el=>{
            const rect=el.getBoundingClientRect(),style=getComputedStyle(el);
            const hit=document.elementFromPoint(rect.x+rect.width/2,20);
            return {top:rect.top,padding:parseFloat(style.paddingTop),background:style.backgroundColor,position:style.position,front:!!hit&&el.contains(hit)};
          });
          expect(pinned.position,screen.path).toBe('fixed');
          expect(Math.abs(pinned.top),screen.path).toBeLessThan(1);
          expect(pinned.padding,screen.path).toBeGreaterThanOrEqual(40);
          expect(pinned.background,screen.path).not.toBe('rgba(0, 0, 0, 0)');
          expect(pinned.front,screen.path+' status band').toBe(true);
        }
      }
    } finally { observer?.close(); }
    mkdirSync('test-results/v12-audit', {recursive: true});
    const path = `test-results/v12-audit/${name}.json`;
    writeFileSync(path, JSON.stringify(report, null, 1) + '\n');
    await testInfo.attach(`v12-audit-${name}`, {path, contentType: 'application/json'});
    testInfo.annotations.push({type: 'v12-audit', description: `${report.length} findings (${name})`});
  });
}
