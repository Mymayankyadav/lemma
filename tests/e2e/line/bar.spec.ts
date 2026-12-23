import {fileURLToPath} from 'node:url';
import {expect, test} from '@playwright/test';
import {build} from 'vite';

// OS-L109 · the row of the open bar: every part 48 high, on one middle line, evenly spaced, nothing sticking out.
let script = '', style = '';

test.beforeAll(async () => {
  const result = await build({configFile: false, logLevel: 'silent', define: {'process.env.NODE_ENV': '"production"'},
    build: {write: false, modulePreload: false, rollupOptions: {input: fileURLToPath(new URL('./bar-harness.tsx', import.meta.url))}}});
  for (const file of (Array.isArray(result) ? result[0] : result as {output: unknown[]}).output as {type: string; fileName: string; isEntry?: boolean; code?: string; source?: string}[]) {
    if (file.type === 'chunk') script += file.isEntry ? file.code : '';
    else if (file.fileName.endsWith('.css')) style += String(file.source);
  }
});

const long = Array.from({length: 9}, (_, i) => `line ${i + 1}`).join('\n');
const states = [undefined, 'disc', 'count', 'key'].flatMap(aside => ['', '25 min'].flatMap(text => [false, true].flatMap(asking =>
  [false, true].map(night => ({aside, text, asking, night, assistant: asking ? 'claude' : undefined, action: {label: 'Do both'}})))));

for (const width of [320, 360, 393, 412]) test(`the open row holds at ${width}`, async ({page}) => {
  await page.setViewportSize({width, height: 700});
  await page.setContent('<!doctype html><html data-v8="true" data-v12="true" data-line="true"><body style="margin:0;padding:0 14px"></body></html>');
  await page.addStyleTag({content: style});
  await page.addScriptTag({content: script, type: 'module'});
  await page.waitForFunction(() => 'bar' in window);
  for (const state of states) {
    const wrong = await page.evaluate(props => {
      (window as unknown as {bar: (value: unknown) => void}).bar({...props, onMark: () => {}});
      const bar = document.querySelector<HTMLElement>('.ln-bar')!, outer = bar.getBoundingClientRect(), edge = props.asking ? 8 : 6;
      const parts = [...bar.querySelectorAll<HTMLElement>(':scope > :not(.ln-bar-write, .ln-bar-space)')]
        .map(part => ({name: part.className, box: part.getBoundingClientRect()})).filter(part => part.box.width).sort((a, b) => a.box.left - b.box.left);
      const bad: string[] = [], near = (a: number, b: number) => Math.abs(a - b) < .6;
      for (const {name, box} of parts) {
        if (!near(box.height, 48)) bad.push(`${name} is ${box.height} high`);
        if (!near(box.top, parts[0].box.top)) bad.push(`${name} is off the middle line`);
        if (box.left < outer.left + edge - .6 || box.right > outer.right - edge + .6) bad.push(`${name} sticks out`);
      }
      if (!near(parts[0].box.left - outer.left, edge) || !near(outer.bottom - parts[0].box.bottom, edge)) bad.push('the row is not at the edges');
      const last = parts[parts.length - 1].box;
      if (!near(outer.right - last.right, edge)) bad.push('the row does not end at the edge');
      // Between the signs on the right, and after the ℓ: 6. The free space between the two groups may be more.
      const gaps = parts.slice(1).map((part, i) => part.box.left - parts[i].box.right);
      const free = gaps.indexOf(Math.max(...gaps));
      if (gaps.some((gap, i) => i !== free ? !near(gap, 6) : gap < 5.4)) bad.push(`gaps ${gaps.map(Math.round)}`);
      if (!parts.some(part => part.name === 'ln-bar-say') || (props.aside && !parts.some(part => part.name === 'ln-bar-slot'))) bad.push('a part is missing');
      return bad;
    }, state);
    expect(wrong, JSON.stringify(state)).toEqual([]);
  }
});

test('grows a line at a time up to six, then scrolls inside, and keeps the field while a part is pressed', async ({page}) => {
  await page.setViewportSize({width: 393, height: 700});
  await page.setContent('<!doctype html><html data-v8="true" data-v12="true" data-line="true"><body style="margin:0;padding:0 14px"></body></html>');
  await page.addStyleTag({content: style});
  await page.addScriptTag({content: script, type: 'module'});
  await page.waitForFunction(() => 'bar' in window);
  const height = async (text: string) => {
    await page.evaluate(value => (window as unknown as {bar: (state: unknown) => void}).bar({text: value}), text);
    return (await page.locator('.ln-bar').boundingBox())!.height;
  };
  expect(await height('')).toBe(100);
  expect(await height('one')).toBe(100);
  expect(await height('one\ntwo')).toBe(128);
  expect(await height(long)).toBe(240);
  await expect(page.locator('.ln-bar-write')).toHaveAttribute('data-more', '');
  await page.getByRole('button', {name: 'Add a photo or file'}).click();
  await expect(page.locator('textarea')).toBeFocused();
  await page.locator('textarea').blur();
  expect((await page.locator('.ln-bar').boundingBox())!.height).toBe(60);
});
