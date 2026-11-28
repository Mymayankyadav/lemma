import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contrast } from '../../../scripts/brand/lemma-mark.mjs';
import { FLAG_DEFAULTS, resolveFlags } from '../../../src/flags';
import source from '../../../src/ui/v7/design-tokens.json';

type Colors = Record<string, { $value: string }>;
const layers = ['page', 'raised', 'overlay', 'lifted'];
const textModes = ['day', 'night', 'day-hc', 'night-hc'] as const;

function colorFor(mode: typeof textModes[number], enabled: boolean) {
 const theme = mode.startsWith('night') ? 'night' : 'day';
 const base: Colors = source.raw[theme];
 const override: Colors = enabled ? source.uiFoundations.raw[theme] : {};
 return (role: string) => {
  const high = mode.endsWith('-hc');
  const key = high && ['text.secondary', 'text.tertiary'].includes(role) ? 'text.primary'
   : high && role === 'border.default' ? 'border.strong' : role;
  return (override[key] ?? base[key]).$value;
 };
}

function mix(foreground: string, background: string, alpha: number) {
 const channels = [1, 3, 5].map(offset => {
  const first = Number.parseInt(foreground.slice(offset, offset + 2), 16);
  const rest = Number.parseInt(background.slice(offset, offset + 2), 16);
  return Math.round(first * alpha + rest * (1 - alpha)).toString(16).padStart(2, '0');
 });
 return `#${channels.join('')}`;
}

describe('v7 UI foundations', () => {
 it('keeps both audit flags off by default and independently previewable', () => {
  expect(FLAG_DEFAULTS.uiFoundations).toBe(false);
  expect(FLAG_DEFAULTS.uiScreens).toBe(false);
  expect(resolveFlags({ allowOverrides: true, search: '?flags=uiFoundations' })).toMatchObject({ uiFoundations: true, uiScreens: false });
  expect(resolveFlags({ allowOverrides: true, search: '?flags=uiScreens' })).toMatchObject({ uiFoundations: false, uiScreens: true });
 });

 it.each(['day', 'night'] as const)('meets the unrounded %s surface and paper ratios', mode => {
  const color = colorFor(mode, true);
  const card = contrast(color('surface.raised'), color('surface.page'));
  const edge = contrast(color('border.subtle'), color('surface.raised'));
  const paper = contrast(color('paper.line'), color('surface.page'));
  expect(card).toBeGreaterThanOrEqual(mode === 'night' ? 1.2 : 1.1);
  expect(edge).toBeGreaterThanOrEqual(mode === 'night' ? 1.5 : 1.4);
  expect(paper).toBeLessThanOrEqual(.7 * edge);
  expect(color('focus.ring')).toBe(color('text.primary'));
  expect(color('action.bg')).toBe(colorFor(mode, false)('action.bg'));
  if (mode === 'night') {
   expect(color('surface.page')).toBe('#262624');
   expect(contrast(color('surface.overlay'), color('surface.raised'))).toBeGreaterThan(1.1);
   expect(contrast(color('surface.lifted'), color('surface.overlay'))).toBeGreaterThan(1.1);
  }
 });

 it.each(textModes)('keeps the %s declared roles and composited states readable', mode => {
  const color = colorFor(mode, true);
  for (const { $extensions } of Object.values(source.role)) {
   if (!('lemma.contrastPairs' in $extensions)) continue;
   for (const pair of $extensions['lemma.contrastPairs']) {
    expect(contrast(color(pair.foreground), color(pair.background)), `${pair.foreground} on ${pair.background}`)
     .toBeGreaterThanOrEqual(pair.minimum);
   }
  }
  for (const layer of layers) {
   const role = `selection.on-${layer}`;
   const foreground = color(`${role}-fg`);
   const hover = color(`${role}-hover`);
   const surface = color(`surface.${layer}`);
   expect(color(role)).toMatch(/^#[0-9a-f]{6}$/i);
   expect(hover).not.toBe(color(role));
   expect(contrast(foreground, mix(surface, hover, .12)), `selected press on ${layer}`).toBeGreaterThanOrEqual(4.5);
   expect(contrast(color('focus.ring'), surface), `focus on ${layer}`).toBeGreaterThanOrEqual(3);
   expect(contrast(color('text.disabled'), surface), `disabled on ${layer}`).toBeGreaterThanOrEqual(3);
  }
  const liftedPress = mix(color('text.primary'), color('surface.lifted'), .1);
  expect(contrast(color('status.danger-menu'), liftedPress)).toBeGreaterThanOrEqual(4.5);
 });

 it.each(['states.css', 'foundations.css', 'layers.css', 'action-sheet.css'])('scopes %s hover feedback to pointer devices', file => {
  const css = readFileSync(`src/ui/v7/${file}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const contexts: string[] = [];
  for (const [, selector, brace] of css.matchAll(/([^{}]*)([{}])/g)) {
   if (brace === '}') {
    contexts.pop();
   } else {
    if (!selector.trimStart().startsWith('@') && selector.includes(':hover')) {
     expect(contexts.some(rule => /@media\s*\(hover\s*:\s*hover\)/.test(rule)), selector.trim()).toBe(true);
    }
    contexts.push(selector);
   }
  }
 });
});
