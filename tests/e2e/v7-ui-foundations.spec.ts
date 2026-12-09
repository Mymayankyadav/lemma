import {setBetaTesting} from './helpers/beta';
import { expect, test, type Locator } from '@playwright/test';

test.use({ reducedMotion: 'no-preference' });
test.beforeEach(async({page})=>{await setBetaTesting(page);});

const channels = (color: string) => color.match(/[\d.]+/g)?.map(Number) ?? [];
function luminance(color: string) {
 const [r, g, b] = channels(color).slice(0, 3).map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4);
 return .2126 * r + .7152 * g + .0722 * b;
}
function contrast(foreground: string, background: string) {
 const a = luminance(foreground), b = luminance(background);
 return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}
function paint(locator: Locator) {
 return locator.evaluate(el => {
  const { backgroundColor, backgroundImage, color, scale } = getComputedStyle(el);
  return { backgroundColor, backgroundImage, color, scale };
 });
}

async function paintedContrast(item: Locator, surfaceSelector: string) {
 const [color, background] = await item.evaluate(async (el, surface) => {
  await Promise.all(el.getAnimations().map(animation => animation.finished.catch(() => undefined)));
  const style = getComputedStyle(el);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
  ctx.fillRect(0, 0, 1, 1);
  ctx.fillStyle = getComputedStyle(el.closest(surface)!).backgroundColor;
  ctx.fillRect(0, 0, 1, 1);
  ctx.fillStyle = style.backgroundColor;
  ctx.fillRect(0, 0, 1, 1);
  const overlay = style.backgroundImage.match(/(?:rgba?|color)\([^)]*\)/)?.[0];
  if (overlay) {
   ctx.fillStyle = overlay;
   ctx.fillRect(0, 0, 1, 1);
  }
  const pixel = ctx.getImageData(0, 0, 1, 1).data;
  return [style.color, `rgb(${pixel[0]}, ${pixel[1]}, ${pixel[2]})`];
 }, surfaceSelector);
 return contrast(color, background);
}

for (const theme of ['graph', 'graph-night']) {
 test(`foundation colour and interaction on the ${theme} kit`, async ({ page }) => {
  await page.goto('/lemma/?demo=1&flags=v7Shell,-v8Look#/kit');
  await expect(page.locator('html[data-v7-beta]')).toHaveCount(1);
  const kit = page.locator(`.v7-split-panel[data-theme="${theme}"]`).filter({ has: page.getByRole('group', { name: 'medium buttons' }) });
  const selected = kit.getByRole('button', { name: 'Due today', exact: true });
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await selected.scrollIntoViewIfNeeded();
  const rest = await paint(selected);
  expect(contrast(rest.color, rest.backgroundColor)).toBeGreaterThanOrEqual(4.5);
  await selected.hover();
  await expect.poll(async () => (await paint(selected)).backgroundColor).not.toBe(rest.backgroundColor);
  const hovered = await paint(selected);
  expect(hovered.color).toBe(rest.color);
  expect(contrast(hovered.color, hovered.backgroundColor)).toBeGreaterThanOrEqual(4.5);
  await page.mouse.down();
  await expect.poll(async () => (await paint(selected)).scale).toBe('0.98');
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.up();
  await expect(selected).toHaveAttribute('aria-pressed', 'false');

  const standard = kit.getByRole('group', { name: 'medium buttons' }).getByRole('button', { name: 'secondary' });
  await standard.scrollIntoViewIfNeeded();
  const plain = await paint(standard);
  await standard.hover();
  await expect.poll(async () => (await paint(standard)).backgroundImage).not.toBe(plain.backgroundImage);
  const hover = await paint(standard);
  await page.mouse.down();
  await expect.poll(async () => (await paint(standard)).backgroundImage).not.toBe(hover.backgroundImage);
  await page.mouse.up();

  const badge = kit.getByText('Saved on this device', { exact: true });
  const info = await paint(badge);
  expect(contrast(info.color, info.backgroundColor)).toBeGreaterThanOrEqual(4.5);
  const token = await kit.evaluate(el => {
   const style = getComputedStyle(el);
   return ['surface-raised', 'surface-overlay', 'paper-line', 'focus-ring'].map(role => {
    const value = style.getPropertyValue(`--v7-role-${role}`).trim().toUpperCase();
    return value.replace(/^#([0-9A-F])([0-9A-F])([0-9A-F])$/, '#$1$1$2$2$3$3');
   });
  });
  expect(token).toEqual(theme === 'graph' ? ['#FFFFFF', '#FFFFFF', '#EFEDE7', '#181716'] : ['#343432', '#3B3B39', '#2B2B29', '#F9F9F5']);
 });
}

for (const theme of ['graph', 'graph-night']) {
 test(`lifted selection and destructive task actions retain contrast in ${theme}`, async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 900 });
  const base = `/lemma/?demo=1&flags=v7Shell,-v8Look&theme=${theme}#`;
  await page.goto(base + '/kit');
  const specimen = page.locator(`.v7-split-panel[data-theme="${theme}"]`).filter({ has: page.getByRole('group', { name: 'medium buttons' }) });
  await specimen.getByRole('button', { name: 'Subject: Analysis', exact: true }).click();
  const option = page.getByRole('listbox', { name: 'Subject' }).getByRole('option', { name: 'Analysis' });
  await expect(option).toHaveAttribute('aria-selected', 'true');
  await page.mouse.move(0, 0);
  const rest = await paint(option);
  expect(await paintedContrast(option, '.v7-popover')).toBeGreaterThanOrEqual(4.5);
  await option.hover();
  await expect.poll(async () => (await paint(option)).backgroundColor).not.toBe(rest.backgroundColor);
  expect(await paintedContrast(option, '.v7-popover')).toBeGreaterThanOrEqual(4.5);
  await page.keyboard.press('Escape');

  await page.goto(base + '/tasks');
  await page.getByRole('button', { name: /^More actions for / }).first().click();
  const destructive = page.getByRole('menuitem', { name: 'Delete task', exact: true });
  await expect(destructive).toBeVisible();
  expect(await paintedContrast(destructive, '.v7-popover')).toBeGreaterThanOrEqual(4.5);
  await destructive.hover();
  expect(await paintedContrast(destructive, '.v7-popover')).toBeGreaterThanOrEqual(4.5);
  await page.mouse.down();
  expect(await paintedContrast(destructive, '.v7-popover')).toBeGreaterThanOrEqual(4.5);
  await page.mouse.move(0, 0);
  await page.mouse.up();
 });
}

for (const theme of ['graph', 'graph-night']) {
 test(`released Review hints and disabled Pad labels are readable in ${theme}`, async ({ page }) => {
  await setBetaTesting(page,false);
  await page.setViewportSize({ width: 1180, height: 900 });
  const base = `/lemma/?demo=1&flags=v7Shell,v7Spread,padLocal,-v8Look&theme=${theme}#`;
  await page.goto(base + '/review');
  await page.getByRole('button', { name: /^(Start review, \d+ cards?|Resume)/ }).first().click();
  const hint = page.getByRole('button', { name: 'Show answer' }).locator('kbd');
  await expect(hint).toBeVisible();
  expect(await paintedContrast(hint, '.v7-primary')).toBeGreaterThanOrEqual(4.5);

  await page.goto(base + '/pad?path=real-analysis&checkpoint=CP4');
  for (const [label, surface] of [['Undo text', '.pad-math-keyboard'], ['Redo text', '.pad-math-keyboard'], ['Next slot', '.pad-math-keyboard'], ['Undo ink', '.local-pad-controls'], ['Clear ink', '.local-pad-controls']]) {
   const tool = page.getByRole('button', { name: label, exact: true });
   await expect(tool).toBeDisabled();
   await expect(tool).toHaveCSS('opacity', '1');
   expect(await paintedContrast(tool, surface)).toBeGreaterThanOrEqual(3);
  }
 });
}

test('shared controls use keyboard semantics, real targets and the phone keylines', async ({ page }) => {
  await page.goto('/lemma/?demo=1&flags=v7Shell,-v8Look#/kit');
 const kit = page.locator('.v7-split-panel[data-theme="graph"]').filter({ has: page.getByRole('group', { name: 'medium buttons' }) });
 for (const [size, height] of [['large', 48], ['medium', 44], ['small', 44]] as const) {
  const button = kit.getByRole('group', { name: `${size} buttons` }).getByRole('button', { name: 'primary' });
  const box = await button.boundingBox();
  expect(box?.height).toBe(height);
  expect(box?.width).toBeGreaterThanOrEqual(44);
  if (size === 'small') await expect.poll(() => button.evaluate(el => getComputedStyle(el, '::before').height)).toBe('36px');
 }
 const card = kit.locator('.v7-card-anatomy');
 const keylines = await card.evaluate(el => {
  const cardLeft = el.getBoundingClientRect().left;
  const titleLeft = el.querySelector('.v7-card-title')!.getBoundingClientRect().left;
  const labelLeft = el.querySelector('.v7-list-title')!.getBoundingClientRect().left;
  return [titleLeft - cardLeft, labelLeft - cardLeft];
 });
 expect(keylines).toEqual([16, 52]);

 const tabs = kit.getByRole('tablist', { name: 'Library views' });
 const selected = tabs.getByRole('tab', { name: 'Cards' });
 const practice = tabs.getByRole('tab', { name: 'Practice' });
 const indicator = tabs.locator('.v7-selection-indicator');
 await expect(indicator).toHaveAttribute('data-ready', '');
 const initial = await indicator.evaluate(el => getComputedStyle(el).translate);
 await selected.focus();
 await selected.press('ArrowRight');
 await expect(practice).toBeFocused();
 await expect(practice).toHaveAttribute('aria-selected', 'true');
 await expect(selected).toHaveAttribute('tabindex', '-1');
 await expect.poll(() => indicator.evaluate(el => getComputedStyle(el).translate)).not.toBe(initial);
 await expect(practice).toHaveCSS('outline-color', 'rgb(24, 23, 22)');

 const input = kit.getByLabel('Session intention', { exact: true });
 await input.focus();
 await expect(input).toHaveCSS('outline-style', 'none');
 await expect(input).toHaveCSS('border-top-color', 'rgb(24, 23, 22)');
 const remove = kit.getByRole('button', { name: 'Remove Topology' });
 await remove.press('Enter');
 await expect(kit.getByRole('button', { name: 'Add Topology' })).toBeVisible();
 await expect(kit.getByText('Read-only label')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

 await page.emulateMedia({ reducedMotion: 'reduce' });
 const primary = kit.getByRole('group', { name: 'medium buttons' }).getByRole('button', { name: 'primary' });
 await primary.hover();
 await page.mouse.down();
 expect((await paint(primary)).scale).toBe('none');
 await page.mouse.up();
});

test('the released kit keeps its surface ladder with Beta testing disabled', async ({ page }) => {
 await setBetaTesting(page,false);
  await page.goto('/lemma/?demo=1&flags=v7Shell,-v8Look#/kit');
 await expect(page.locator('html')).not.toHaveAttribute('data-v7-beta');
 await expect(page.locator('.v7-foundations-specimens')).toHaveCount(0);
 const night = page.locator('.v7-split-panel[data-theme="graph-night"]').first();
 await expect(night).toBeVisible();
 await expect.poll(() => night.evaluate(el => getComputedStyle(el).getPropertyValue('--v7-role-surface-raised').trim().toUpperCase())).toBe('#30302E');
});
