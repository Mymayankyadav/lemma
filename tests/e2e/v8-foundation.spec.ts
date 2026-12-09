import {createRequire} from 'node:module';
import {expect, test, type Page} from '@playwright/test';
import type {AxeResults} from 'axe-core';
import {expectDockClearance, expectNoPaperGrid, expectSelectedTabFits, openV8Area, renderedContrast, V8_FLAGS} from './helpers/v8-foundation';

const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const areas = [
  {name: 'kit', route: '/kit'},
  {name: 'Money overview', route: '/money'},
  {name: 'Settings', route: '/settings'},
  {name: 'Life', route: '/life'},
  {name: 'Reader library', route: '/read'},
] as const;

async function expectAccessible(page: Page) {
  await page.addScriptTag({path: axePath});
  const violations = await page.evaluate(async () => {
    const axe = (window as unknown as {axe: {run: () => Promise<AxeResults>}}).axe;
    const {violations} = await axe.run();
    return violations.filter(item => item.impact === 'serious' || item.impact === 'critical')
      .map(item => ({id: item.id, impact: item.impact, nodes: item.nodes.map(node => node.target)}));
  });
  expect(violations).toEqual([]);
}

async function openImportFormats(page: Page) {
  await page.getByRole('main', {name: 'Library'}).getByRole('button', {name: 'Add material', exact: true}).click();
  const formats = page.getByRole('dialog', {name: 'Add reading material', exact: true})
    .getByRole('radiogroup', {name: 'Import format', exact: true});
  await expect(formats).toBeVisible();
  return formats;
}

for (const viewport of [{width: 390, height: 844}, {width: 1180, height: 820}]) {
  for (const mode of ['day', 'night'] as const) {
    test.describe(`OS-L50 ${viewport.width}×${viewport.height} ${mode}`, () => {
      test.use({viewport, colorScheme: mode === 'day' ? 'light' : 'dark', reducedMotion: 'reduce'});
      for (const area of areas) {
        test(`${area.name}: no grid, final action clear of dock, accessible`, async ({page}, testInfo) => {
          await openV8Area(page, area.route, mode);
          await expectNoPaperGrid(page);
          await expectAccessible(page);
          await expectDockClearance(page, area.name !== 'kit');
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
          await page.screenshot({path: testInfo.outputPath('page.png'), fullPage: true, animations: 'disabled'});
        });
      }
    });
  }
}

for (const mode of ['day', 'night'] as const) {
  test(`OS-L50 rendered control borders and pressed switch text and tracks retain contrast: ${mode}`,async({page})=>{
    await page.setViewportSize({width:1180,height:820});
    await openV8Area(page,'/read',mode);
    const formats = await openImportFormats(page);
    const file = formats.getByRole('radio', {name: 'File', exact: true});
    await expect(file).toBeEnabled();
    await expect(file).toBeChecked();
    const border = await renderedContrast(file.locator('..'), {property: 'borderTopColor', backgroundSelector: '.v8-segmented'});
    expect(border.ratio,JSON.stringify(border)).toBeGreaterThanOrEqual(3);
    const groupBorder = await renderedContrast(formats, {property: 'borderTopColor', backgroundSelector: '.v8-sheet'});
    expect(groupBorder.ratio, JSON.stringify(groupBorder)).toBeGreaterThanOrEqual(3);
    await openV8Area(page,'/kit',mode);
    const panel=page.getByRole('region',{name:mode==='day'?'Day':'Night',exact:true});
    const control=panel.getByRole('switch',{name:/Muted background/}).first();
    await control.hover();
    await page.mouse.down();
    try{
      const label=await renderedContrast(control.locator('.v8-switch-state'),{backgroundSelector:'.v8-switch',pressed:true});
      expect(label.ratio,JSON.stringify(label)).toBeGreaterThanOrEqual(4.5);
    }finally{await page.mouse.up();}
    await expect(control).not.toBeChecked();
    await control.hover();
    await page.mouse.down();
    try{
      const track=await renderedContrast(control.locator('.v8-switch-track'),{property:'borderTopColor',backgroundSelector:'.v8-switch',pressed:true});
      expect(track.ratio,JSON.stringify(track)).toBeGreaterThanOrEqual(3);
      const knob=await renderedContrast(control.locator('.v8-switch-track > span'),{property:'backgroundColor',backgroundSelector:'.v8-switch-track'});
      expect(knob.ratio,JSON.stringify(knob)).toBeGreaterThanOrEqual(3);
    }finally{await page.mouse.up();}
  });

  test(`OS-L50 primary action stays readable while hovered: ${mode}`, async ({page}) => {
    await page.setViewportSize({width: 1180, height: 820});
    await openV8Area(page, '/kit', mode);
    expect(await page.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(true);
    const panel = page.getByRole('region', {name: mode === 'day' ? 'Day' : 'Night', exact: true});
    await panel.getByRole('button', {name: 'Reading preferences', exact: true}).click();
    const primary = page.getByRole('dialog', {name: 'Reading preferences'}).getByRole('button', {name: 'Done', exact: true});
    await primary.hover();
    const colours = await primary.evaluate(button => {
      const style = getComputedStyle(button);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d')!;
      const luminance = (colour: string) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = colour;
        context.fillRect(0, 0, 1, 1);
        const rgb = Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3).map(value => {
          const channel = value / 255;
          return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
        });
        return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
      };
      const foreground = luminance(style.color), background = luminance(style.backgroundColor);
      return {foreground: style.color, background: style.backgroundColor,
        ratio: (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05)};
    });
    expect(colours.ratio, JSON.stringify(colours)).toBeGreaterThanOrEqual(4.5);
  });

  test(`OS-L50 at 320 px and 200% text: ${mode}`, async ({page}) => {
    await page.setViewportSize({width: 320, height: 844});
    for (const area of areas) {
      await openV8Area(page, area.route, mode);
      await page.locator('html').evaluate(node => {node.style.fontSize = '200%';});
      expect(await page.evaluate(() => document.documentElement.scrollWidth), area.name).toBeLessThanOrEqual(320);
      const clipped = await page.locator('#main-content').evaluate(main => Array.from(main.querySelectorAll('h1,h2,h3,button,label,.v7-detail-title')).filter(node => {
        if (node.closest('.v7-sr-only,.v8-visually-hidden')) return false;
        const style = getComputedStyle(node), box = node.getBoundingClientRect();
        if (style.display === 'none' || style.visibility === 'hidden' || !box.width || !box.height) return false;
        return (style.overflowY === 'hidden' || style.overflowY === 'clip') && node.scrollHeight > node.clientHeight + 1;
      }).map(node => node.textContent?.trim()));
      expect(clipped, `${area.name}: enlarged labels must not be clipped`).toEqual([]);
      if (area.route === '/money') {
        await page.getByRole('button', {name: 'Show amounts', exact: true}).click();
        await expect(page.getByRole('button', {name: 'Hide amounts', exact: true})).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth), 'Revealed amounts').toBeLessThanOrEqual(320);
      }
      if (area.route === '/read') {
        const formats = await openImportFormats(page);
        const radios = formats.getByRole('radio');
        expect(await radios.count()).toBeGreaterThan(1);
        const overflow = await radios.locator('..').evaluateAll(segments => segments.filter(segment => {
          const box = segment.getBoundingClientRect(), label = segment.querySelector('span')!;
          const text = document.createRange();
          text.selectNodeContents(label);
          return box.left < 0 || box.right > innerWidth || segment.scrollWidth > segment.clientWidth + 1 ||
            Array.from(text.getClientRects()).some(rect => rect.left < box.left || rect.right > box.right + 1 ||
              rect.top < box.top || rect.bottom > box.bottom + 1);
        }).map(segment => segment.textContent?.trim()));
        expect(overflow, 'Enlarged reading-format labels stay inside their controls').toEqual([]);
      }
    }
  });
}

test.describe('OS-L50 touch controls', () => {
  test.use({hasTouch: true, isMobile: true});

  test('pressed On switch track stays distinct in Warm Graphite', async ({page}) => {
    await openV8Area(page, '/kit', 'night');
    expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
    const control = page.getByRole('region', {name: 'Night', exact: true})
      .getByRole('switch', {name: 'Muted background', exact: true});
    await expect(control).toBeChecked();
    await control.hover();
    await page.mouse.down();
    try {
      const track = await renderedContrast(control.locator('.v8-switch-track'), {
        property: 'borderTopColor', backgroundSelector: '.v8-switch', pressed: true,
      });
      expect(track.ratio, JSON.stringify(track)).toBeGreaterThanOrEqual(3);
    } finally {
      await page.mouse.up();
    }
  });
});

for (const view of ['forecast', 'bills', 'accounts', 'spend', 'invest']) {
  test(`OS-L50 Money ${view} amounts reflow at 320 px and 200% text`, async ({page}) => {
    await page.setViewportSize({width: 320, height: 844});
    await openV8Area(page, `/money/${view}`, 'day', `${V8_FLAGS},captureMenu`);
    await page.locator('html').evaluate(node => {node.style.fontSize = '200%';});
    if (view === 'forecast') await page.getByText('Forecast details', {exact: true}).click();
    const slotSelector = ':is(.money-row-trailing, .money-forecast-level-copy, .v8-list-value, ' +
      '.money-answer-strip dd, .money-commitment-summary dd, .money-dense-day-heading)';
    const values = page.locator(`#main-content ${slotSelector} :is(.money-mask, .money-number, .money-grade):visible`);
    const expectValuesFit = async () => {
      expect(await values.count()).toBeGreaterThan(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      const overflow = await values.evaluateAll((elements, selector) => elements.filter(element => {
        const slot = element.closest(selector)!.getBoundingClientRect();
        const value = element.getBoundingClientRect();
        return value.left < slot.left - 1 || value.right > slot.right + 1;
      }).map(element => element.textContent?.trim()), slotSelector);
      expect(overflow).toEqual([]);
    };
    await expectValuesFit();
    await page.getByRole('button', {name: 'Show amounts', exact: true}).click();
    await expect(page.getByRole('button', {name: 'Hide amounts', exact: true})).toBeVisible();
    await expectValuesFit();
  });
}

test('OS-L50 enlarged selected page tab stays inside its scrolling track',async({page})=>{
  await page.setViewportSize({width:320,height:844});
  await openV8Area(page,'/money/invest/look','day');
  await page.locator('html').evaluate(node=>{node.style.fontSize='200%';});
  const selected=page.getByRole('navigation',{name:'Invest',exact:true}).getByRole('link',{name:'What you own',exact:true});
  await expect(selected).toHaveCount(1);
  await expect(selected).toHaveAttribute('aria-current','page');
  await expectSelectedTabFits(selected);
});

async function openCalendarWithFocusRunning(page: Page) {
  await openV8Area(page,'/?quick=1','day');
  await page.getByRole('dialog', {name: 'Start a focus session'}).getByRole('button', {name: 'Start focus', exact: true}).click();
  await page.waitForURL(/#\/focus/);
  await page.evaluate(()=>{location.hash='/calendar';});
  await expect(page.locator('.v8-shell-dock .v7-session-row')).toBeVisible();
}

test('OS-L50 tablet dock keeps pause and resume controls for a running focus session', async ({page}) => {
  await page.setViewportSize({width: 800, height: 844});
  await openCalendarWithFocusRunning(page);
  // A pause needs a nonempty interval even with the fixed demo clock.
  await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 1_000));
  const dock = page.getByRole('complementary', {name: 'App controls'});
  await dock.getByRole('button', {name: 'Pause focus', exact: true}).click();
  await expect(dock.getByRole('button', {name: 'Resume focus', exact: true})).toBeEnabled();
  await dock.getByRole('button', {name: 'Resume focus', exact: true}).click();
  await expect(dock.getByRole('button', {name: 'Pause focus', exact: true})).toBeEnabled();
});

for (const [option, activeTab] of [['A', 'Calendar'], ['B', 'More']] as const) {
  test(`OS-L50 enlarged dock tab stays visible beside a running focus session in Option ${option}`, async ({page}) => {
    await page.setViewportSize({width:320,height:844});
    if (option === 'A') await page.addInitScript(() => localStorage.setItem('lemma.os-navigation', 'A'));
    await openCalendarWithFocusRunning(page);
    await page.locator('html').evaluate(node => {node.style.fontSize='200%';});
    const selected=page.locator('.v8-shell-nav a[aria-current="page"]');
    await expect(selected).toHaveAccessibleName(activeTab);
    await expectSelectedTabFits(selected);
  });
}

test('OS-L50 Muted background applies immediately and stays plain after reload', async ({page}) => {
  await openV8Area(page, '/settings?section=appearance', 'day');
  const control = page.getByRole('switch', {name: /Muted background/});
  await expect(control).toBeChecked();
  await expect(page.getByRole('radio', {name: /^(Graph|Dot|Ruled|Stars)$/})).toHaveCount(0);
  await control.click();
  await expect(control).not.toBeChecked();
  const background = () => page.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage);
  await expect.poll(background).toBe('none');
  await page.reload();
  await expect(control).not.toBeChecked();
  await expect.poll(background).toBe('none');
  await control.click();
  await expect(control).toBeChecked();
  await expect.poll(background).toContain('/grounds/');
});

for (const scene of [
  {name: 'Calendar Week', route: '/calendar?view=week', ground: 'tidal-almanac', mode: 'day'},
  {name: 'Close day', route: '/today/close', ground: 'a-settled-roost', mode: 'night'},
] as const) {
  test(`OS-L50 ${scene.name} lets Quiet Grounds show around its content`, async ({page}) => {
    await openV8Area(page, scene.route, scene.mode);
    await expect(page.locator('html')).toHaveAttribute('data-v8-ground', scene.ground);
    const artwork = await page.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage);
    expect(artwork).toContain(`/${scene.ground}/`);
    await expect(page.locator('#main-content')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expectNoPaperGrid(page);
  });
}

test('OS-L50 keeps Quiet Grounds when saved notes leave the main shell', async ({page}) => {
  await openV8Area(page, '/settings?section=data', 'day');
  await page.getByRole('link', {name: 'Open saved notes', exact: true}).click();
  await expect(page.locator('main.local-pad-page')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-v8', '');
  await expect(page.locator('html')).toHaveAttribute('data-v8-ground', 'spline-bed');
  await expectNoPaperGrid(page);
  await page.reload();
  await expect(page.locator('main.local-pad-page')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-v8-ground', 'spline-bed');
  await expectNoPaperGrid(page);
});

test('OS-L50 renders the v8 Night palette and Quiet Grounds on standalone consent', async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('lemma.ui', JSON.stringify({mode: 'night'})));
  await page.goto('/lemma/oauth/consent/?flags=v8Look');
  await expect(page.locator('html')).toHaveAttribute('data-v8-ground', 'span-study');
  await expect(page.locator('.oauth-card')).toHaveCSS('background-color', 'rgb(52, 52, 50)');
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage))
    .toContain('/grounds/study/span-study/');
  await expectNoPaperGrid(page);
});

test('OS-L50 no grounds in Reduce effects, high contrast or forced colours', async ({page}) => {
  await openV8Area(page, '/settings?section=appearance', 'day');
  const reduce = page.getByRole('switch', {name: /Reduce effects/});
  await reduce.check();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage)).toBe('none');
  await reduce.uncheck();
  await page.locator('html').evaluate(node => node.setAttribute('data-contrast', 'high'));
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage)).toBe('none');
  await page.locator('html').evaluate(node => node.removeAttribute('data-contrast'));
  await page.emulateMedia({forcedColors: 'active'});
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage)).toBe('none');
});

test('OS-L50 flag-off leaves no v8 attribute or class on the existing app', async ({page}) => {
  await openV8Area(page, '/settings', 'day');
  await page.goto(`/lemma/?demo=1&flags=${V8_FLAGS},-v8Look#/settings`);
  await expect(page.locator('#main-content')).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-v8', '');
  const changed = await page.evaluate(() => Array.from(document.querySelectorAll('*')).filter(node =>
    Array.from(node.classList).some(name => name.startsWith('v8-')) ||
    Array.from(node.attributes).some(attr => attr.name === 'data-v8' || attr.name.startsWith('data-v8-')),
  ).map(node => node.outerHTML.slice(0, 200)));
  expect(changed).toEqual([]);
});
