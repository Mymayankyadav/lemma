import {readFileSync} from 'node:fs';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {contrast} from '../../../scripts/brand/lemma-mark.mjs';
import {colourThemes} from '../../../src/styles/colourThemes';

const sheet = document.createElement('style');
beforeAll(() => {
  sheet.textContent = readFileSync('src/styles/v8-tokens.css', 'utf8');
  document.head.append(sheet);
});
afterAll(() => sheet.remove());

const requiredText = ['ink', 'secondary', 'muted', 'link'];
const requiredControl = ['control', 'focus', 'accent'];

describe.each(colourThemes)('v8 $name', theme => {
  it.each(['standard', 'high'])('has readable text and controls with %s contrast', mode => {
    const selector = `html[data-v8][data-colour-theme="${theme.id}"]`;
    const rules = Array.from(sheet.sheet!.cssRules).filter((rule): rule is CSSStyleRule => rule.type === CSSRule.STYLE_RULE);
    const styleFor = (target: string) => rules.find(rule => rule.selectorText.split(',').some(part => part.trim() === target))!.style;
    const standard = styleFor(selector);
    const high = styleFor(selector + '[data-contrast="high"]');
    const role = (name: string) => (mode === 'high' && high.getPropertyValue(`--v8-${name}`)) || standard.getPropertyValue(`--v8-${name}`);

    for (const surface of ['page', 'card']) {
      for (const text of requiredText) expect(contrast(role(text), role(surface)), `${text} text on ${surface}`).toBeGreaterThanOrEqual(4.5);
      for (const edge of requiredControl) expect(contrast(role(edge), role(surface)), `${edge} on ${surface}`).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(role('on-accent'), role('accent')), 'primary button label').toBeGreaterThanOrEqual(4.5);
    if (mode === 'high') {
      expect(role('secondary')).toBe(role('ink'));
      expect(role('muted')).toBe(role('ink'));
      expect(role('control')).not.toBe(standard.getPropertyValue('--v8-control'));
    }
  });
});
