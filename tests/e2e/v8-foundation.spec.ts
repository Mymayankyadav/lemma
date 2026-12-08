import {createRequire} from 'node:module';
import {expect, test, type Page} from '@playwright/test';
import type {AxeResults} from 'axe-core';
import {expectDockClearance, expectNoPaperGrid, openV8Area, V8_FLAGS} from './helpers/v8-foundation';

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
      const clipped = await page.locator('#main-content').evaluate(main => Array.from(main.querySelectorAll('h1,h2,h3,button,label')).filter(node => {
        const style = getComputedStyle(node), box = node.getBoundingClientRect();
        if (style.display === 'none' || style.visibility === 'hidden' || !box.width || !box.height) return false;
        return (style.overflowY === 'hidden' || style.overflowY === 'clip') && node.scrollHeight > node.clientHeight + 1;
      }).map(node => node.textContent?.trim()));
      expect(clipped, `${area.name}: enlarged labels must not be clipped`).toEqual([]);
      if (area.route === '/read') {
        const formats = page.getByRole('group', {name: 'Reading formats'}).getByRole('button');
        expect(await formats.count()).toBeGreaterThan(1);
        const overflow = await formats.evaluateAll(buttons => buttons.filter(button => {
          const box = button.getBoundingClientRect(), label = button.querySelector('span')!;
          const text = document.createRange();
          text.selectNodeContents(label);
          return box.left < 0 || box.right > innerWidth || button.scrollWidth > button.clientWidth + 1 ||
            Array.from(text.getClientRects()).some(rect => rect.left < box.left || rect.right > box.right + 1);
        }).map(button => button.textContent?.trim()));
        expect(overflow, 'Enlarged reading-format labels stay inside their controls').toEqual([]);
      }
    }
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
