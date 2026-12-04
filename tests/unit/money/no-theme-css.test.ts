import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

test('Money leaves page textures and colour families to the shared theme', () => {
  const root = 'src/features/money';
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.css'));
  expect(files.length).toBeGreaterThan(0);
  for (const name of files) {
    const css = readFileSync(join(root, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css, name).not.toMatch(/#[\da-f]{3,8}\b|\brgba?\s*\(|\bbackground-image\s*:|\[data-(?:colour-theme|theme|v7-beta|v7-paper|v7-sky)\b/i);
  }
});
