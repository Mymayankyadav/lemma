import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { groundForRoute } from '../../../src/ui/v7/grounds';

const sections = [
  ['/money', 'coin-stack'], ['/money/spend', 'receipt-ribbon'],
  ['/money/invest', 'terraced-field'], ['/money/decisions', 'waymark'],
] as const;
test.each(sections)('%s has complete Quiet ground artwork', (route, name) => {
  expect(groundForRoute(route)).toBe(name);
  for (const layout of ['portrait', 'wide']) for (const tone of ['dark', 'light']) {
    const source = readFileSync(join('public/grounds/money', name, layout + '-' + tone + '.svg'), 'utf8');
    expect(source).toContain(tone === 'dark' ? '#20211f' : '#f8f5ed');
    expect(source).toContain(layout === 'portrait' ? '0 0 900 1440' : '0 0 1440 900');
    expect(source).not.toMatch(/<(?:text|script|image|foreignObject)\b/);
  }
});
test('task and secondary routes have a quiet fallback', () => {
  for (const path of ['/money/log', '/money/ask', '/money/accounts', '/money/forecast']) {
    expect(groundForRoute(path)).toBe('cedar-braid');
  }
  expect(groundForRoute('/money/invest/tax')).toBe('terraced-field');
});
