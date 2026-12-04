import {readFileSync} from 'node:fs';
import {expect, test} from 'vitest';

// N297 (Owner): the device keyboard lifts the answer box, Android keys match Gboard and the ground does not jump while scrolling.
test('the viewport resizes for the device keyboard', () => {
  const meta = readFileSync('index.html', 'utf8').match(/<meta name="viewport" content="([^"]+)"/)?.[1] ?? '';
  expect(meta.split(/,\s*/)).toContain('interactive-widget=resizes-content');
});

test('Android, in a browser or the app, takes Gboard\'s measured key geometry in CSS pixels', () => {
  const css = readFileSync('src/features/tutor/keyboard.css', 'utf8');
  expect(css).not.toMatch(/:root\[data-native-app\] \.lemma-tutor \.kb/);
  const android = css.slice(css.indexOf('/* N297'));
  const rule = (selector: string) => android.match(new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\{([^}]*)\\}'))?.[1] ?? '';
  const scope = ':root:is([data-native-app],[data-android]) .lemma-tutor .kb';
  // Rows 50.4 px apart with 40.4 px caps, the last cap 5 px above the 48 px navigation band, independent of the toolbar.
  expect(rule(scope)).toContain('--cell: clamp(40px, 6.7lvh, 50.4px)');
  expect(rule(scope)).toContain('--cap-gap-y: calc(var(--cell) * .1976)');
  expect(rule(scope)).toContain('padding-bottom: calc(5px + max(min(48px, 6.4lvh), var(--v7-safe-bottom, env(safe-area-inset-bottom))))');
  expect(rule(scope + ' .strip')).toContain('margin-bottom: calc(47.3px - var(--v7-touch))');
  expect(rule(scope + ' .k::before')).toContain('border-radius: 6px');
  expect(rule(scope + ' .k:not(.lbl)')).toContain('font-size: clamp(17px, 6.2vw, 24px)');
  expect(css).toContain('left: calc(43px - var(--v7-touch) / 2); bottom: calc(24px - var(--v7-touch) / 2)');
});

test('the quiet ground is a fixed large-viewport layer rather than a fixed body background', () => {
  const css = readFileSync('src/ui/v7/paper.css', 'utf8');
  expect(css).not.toContain('background-attachment:fixed');
  const layer = css.slice(css.indexOf('body::before {'));
  expect(layer).toMatch(/position:fixed/);
  expect(layer).toMatch(/height:100lvh/);
  expect(layer).toMatch(/transform:translateZ\(0\)/);
});
