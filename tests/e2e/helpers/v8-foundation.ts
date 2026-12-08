import {expect, type Page} from '@playwright/test';
import {setBetaTesting} from './beta';
import {NOW} from '../v7-scenes';

export const V8_FLAGS = 'v7Shell,v6Shell,v8Look,v7Paper,reader,life,money,-captureMenu';

export async function openV8Area(page: Page, route: string, mode: 'day' | 'night') {
  await setBetaTesting(page, true);
  await page.addInitScript(mode => {
    localStorage.setItem('lemma.ui', JSON.stringify({mode}));
    if (localStorage.getItem('lemma.v7.paper') === null) localStorage.setItem('lemma.v7.paper', 'graph');
    if (localStorage.getItem('lemma.v7.sky') === null) localStorage.setItem('lemma.v7.sky', 'stars');
    localStorage.removeItem('lemma.v7.reduce-effects');
  }, mode);
  await page.clock.setFixedTime(NOW);
  await page.goto(`/lemma/?demo=1&flags=${V8_FLAGS}#${route}`);
  await expect(page.locator('html')).toHaveAttribute('data-v8', '');
  await expect(page.locator('#main-content')).toBeVisible();
  await expect(page.getByRole('heading', {name: 'Loading screen…', exact: true})).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
}

/** Inspect painted surfaces and pseudo-elements, rather than CSS source alone. */
export async function expectNoPaperGrid(page: Page) {
  const patterns = await page.evaluate(() => {
    const found: string[] = [];
    const candidates = [document.documentElement, document.body, ...document.querySelectorAll(
      '.ground,.graph-ground,.v7-page,.v7-paper,.v7-letterhead,.v7-card,.v7-atlas-sky,.reader-frame,.money-page,.life-page,.oauth-card,.local-pad-paper,.local-pad-ink',
    )];
    for (const node of candidates) for (const pseudo of [null, '::before', '::after']) {
      const style = getComputedStyle(node, pseudo);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
      if (pseudo && (style.content === 'none' || style.content === 'normal')) continue;
      const image = style.backgroundImage;
      const tiledGradient = /gradient\(/.test(image) && style.backgroundSize.split(',').some(size => {
        const dimensions = size.trim().split(/\s+/);
        return dimensions.length === 2 && dimensions.every(part => /^\d+(\.\d+)?px$/.test(part) && parseFloat(part) <= 80);
      });
      if (/repeating-linear-gradient|(?:graph|grid|ruled|stars)[-.](?:svg|png)/i.test(image) || tiledGradient) {
        found.push(`${node.tagName}.${node.className}${pseudo ?? ''}: ${image}`);
      }
    }
    return found;
  });
  expect(patterns, 'No graph, dotted, ruled or star paper is painted').toEqual([]);
  await expect(page.locator('html')).not.toHaveAttribute('data-v7-paper', /^(graph|dot|ruled)$/);
  await expect(page.locator('html')).not.toHaveAttribute('data-v7-sky', /^(graph|stars)$/);
}

/** Scroll to the real end of the page, then compare the last control with visible chrome. */
export async function expectDockClearance(page: Page, hasDock = true) {
  const last = page.locator('#main-content').locator('a:visible,button:visible,input:visible,select:visible,textarea:visible').last();
  await expect(last).toBeVisible();
  await last.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  // Returning slightly upward reveals an auto-hidden dock while keeping the final row in view.
  await page.evaluate(() => window.scrollBy(0, -12));
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const measure = await last.evaluate(element => {
    const row = element.getBoundingClientRect();
    const chrome = Array.from(document.querySelectorAll('[data-v7-navigation],.v8-shell-dock,.v8-shell-rail')).filter(node => {
      const style = getComputedStyle(node), box = node.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && box.width > 0 && box.height > 0 && box.top < innerHeight;
    }).map(node => node.getBoundingClientRect());
    return {
      row: {top: row.top, bottom: row.bottom},
      chromeCount: chrome.length,
      overlap: chrome.some(box => row.left < box.right && row.right > box.left && row.top < box.bottom && row.bottom > box.top),
      safe: getComputedStyle(document.documentElement).getPropertyValue('--dock-safe-area').trim(),
      height: innerHeight,
    };
  });
  expect(measure.safe).not.toBe('');
  if (hasDock) expect(measure.chromeCount, 'Navigation chrome must be measured, including its separate Capture button').toBeGreaterThan(0);
  expect(measure.overlap, 'The last action must remain above or beside the dock').toBe(false);
  expect(measure.row.bottom).toBeLessThanOrEqual(measure.height + 1);
  expect(measure.row.top).toBeGreaterThanOrEqual(0);
}
