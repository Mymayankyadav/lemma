// @vitest-environment node
import {spawnSync} from 'node:child_process';
import {expect, it} from 'vitest';

it('anchors a multi-megabyte chapter within a constrained heap', () => {
  const module = new URL('../../../src/features/reader/tools/markSurfaces.ts', import.meta.url).href;
  const code = `
    import assert from 'node:assert/strict';
    import {JSDOM} from 'jsdom';
    import {indexMarkSurface, surfaceQuoteRange} from ${JSON.stringify(module)};
    const dom = new JSDOM('<main><p></p></main>');
    globalThis.Node = dom.window.Node;
    globalThis.Element = dom.window.Element;
    const root = dom.window.document.querySelector('main');
    const text = 'A statement. '.repeat(180000) + 'unique final theorem';
    root.firstChild.textContent = text;
    const surface = indexMarkSurface(root, 'original');
    assert.equal(surface.text, text);
    const from = surface.text.indexOf('unique final theorem');
    assert.equal(surfaceQuoteRange(surface, from, surface.text.length).toString(), 'unique final theorem');
    dom.window.close();
  `;
  const result = spawnSync(process.execPath, ['--max-old-space-size=256', '--import', 'tsx', '--input-type=module', '-e', code],
    {encoding: 'utf8', timeout: 20000});
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
}, 30000);
