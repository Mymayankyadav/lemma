import {expect, type Locator, type Page} from '@playwright/test';
import {setBetaTesting} from './beta';
import {NOW} from '../v7-scenes';

/** The v8 look these specs cover; Beta testing devices now get v12 on top of it (V12), so it is pinned off here. */
export const V8_FLAGS = 'v7Shell,v6Shell,v8Look,-v12Look,v7Paper,reader,life,money,-captureMenu';

/** Resolve the browser's rendered colours, including the actual pressed overlay. */
export async function renderedContrast(target:Locator,options:{property?:'color'|'borderTopColor'|'backgroundColor';backgroundSelector?:string;pressed?:boolean}={}){
  return target.evaluate((element,{property='color',backgroundSelector,pressed})=>{
    const face=backgroundSelector?element.closest(backgroundSelector):element;
    if(!face)throw new Error('Missing background surface');
    const foreground=getComputedStyle(element)[property],style=getComputedStyle(face);
    const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
    const context=canvas.getContext('2d')!;
    const luminance=()=>{
      const rgb=Array.from(context.getImageData(0,0,1,1).data).slice(0,3).map(value=>{
        const channel=value/255;return channel<=.04045?channel/12.92:((channel+.055)/1.055)**2.4;
      });
      return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
    };
    context.fillStyle=style.backgroundColor;context.fillRect(0,0,1,1);
    if(pressed){
      if(!face.matches(':active'))throw new Error('Control must be pressed');
      const overlay=style.boxShadow.match(/rgba?\([^)]*\)|color\([^)]*\)|#[0-9a-f]{3,8}/i)?.[0];
      if(!overlay)throw new Error('Missing rendered pressed overlay');
      context.fillStyle=overlay;context.fillRect(0,0,1,1);
    }
    const background=luminance();
    context.clearRect(0,0,1,1);context.fillStyle=foreground;context.fillRect(0,0,1,1);
    const ink=luminance();
    return {foreground,background:style.backgroundColor,shadow:style.boxShadow,
      ratio:(Math.max(ink,background)+.05)/(Math.min(ink,background)+.05)};
  },options);
}

export async function expectSelectedTabFits(tab:Locator){
  await expect(tab).toBeVisible();
  await expect.poll(()=>tab.evaluate(link=>{
    const row=link.closest('[data-v8-scroll-tabs]')!;
    const viewport=row.getBoundingClientRect();
    let left=viewport.left,right=viewport.right;
    const rtl=getComputedStyle(row).direction==='rtl';
    for(const edge of row.querySelectorAll<HTMLButtonElement>(':scope > .v8-shell-tab-scroll-button:not([hidden])')){
      const box=edge.getBoundingClientRect();
      if((edge.dataset.v8TabEdge==='start')!==rtl)left=Math.max(left,box.right);
      else right=Math.min(right,box.left);
    }
    const boxes=[link.getBoundingClientRect()];
    const walker=document.createTreeWalker(link,NodeFilter.SHOW_TEXT);
    while(walker.nextNode())if(walker.currentNode.textContent?.trim()){
      const range=document.createRange();range.selectNodeContents(walker.currentNode);
      boxes.push(...Array.from(range.getClientRects()));
    }
    return boxes.filter(box=>box.width>0&&(box.left<left-1||box.right>right+1))
      .map(box=>({left:box.left,right:box.right,trackLeft:left,trackRight:right}));
  }),{message:'The selected tab and its label fit between the visible edges'}).toEqual([]);
}

export async function openV8Area(page: Page, route: string, mode: 'day' | 'night', flags = V8_FLAGS, origin = '') {
  await setBetaTesting(page, true);
  await page.addInitScript(mode => {
    localStorage.setItem('lemma.ui', JSON.stringify({mode}));
    if (localStorage.getItem('lemma.v7.paper') === null) localStorage.setItem('lemma.v7.paper', 'graph');
    if (localStorage.getItem('lemma.v7.sky') === null) localStorage.setItem('lemma.v7.sky', 'stars');
    localStorage.removeItem('lemma.v7.reduce-effects');
  }, mode);
  await page.clock.setFixedTime(NOW);
  await page.goto(`${origin}/lemma/?demo=1&flags=${flags}#${route}`);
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
  const last = page.locator('#main-content').locator('a:visible,button:visible,input:visible,select:visible,summary:visible,textarea:visible').last();
  await expect(last).toBeVisible();
  await last.scrollIntoViewIfNeeded();
  await page.evaluate(async () => {
    const afterScroll = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    window.scrollTo({top: document.documentElement.scrollHeight, behavior: 'instant'});
    // Separate the two scroll events so the auto-hide handler observes each direction.
    await afterScroll();
    window.scrollBy({top: -12, behavior: 'instant'});
    // Let the reveal reach layout before sampling the dock's bounds.
    await afterScroll();
  });
  if (hasDock) await expect(page.locator('.v8-shell-dock')).toBeInViewport();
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
