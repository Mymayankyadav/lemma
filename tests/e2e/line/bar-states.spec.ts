import {fileURLToPath} from 'node:url';
import {expect, test} from '@playwright/test';
import {build} from 'vite';

type State = {assistant?: 'claude' | 'chatgpt' | 'other'; placeholder?: string; night?: boolean; live?: boolean; text?: string; card?: boolean};
type Fixture = Window & {showBarState: (state: State) => void};

test('the closed bar measures its hint, keeps the spoken name and makes room for the timer', async ({page}) => {
  const result = await build({configFile: false, logLevel: 'silent', define: {'process.env.NODE_ENV': '"production"'},
    build: {write: false, modulePreload: false, rollupOptions: {input: fileURLToPath(new URL('./bar-harness.tsx', import.meta.url))}}});
  const files = (Array.isArray(result) ? result[0] : result).output;
  await page.setContent('<!doctype html><html data-v8 data-v12 data-line><body style="margin:0;padding:200px 14px 0"></body></html>');
  for (const file of files) {
    if (file.fileName.endsWith('.css')) await page.addStyleTag({content: String(file.source)});
    if (file.type === 'chunk' && file.isEntry) await page.addScriptTag({type: 'module', content: file.code});
  }
  await page.waitForFunction(() => 'showBarState' in window);
  const show = (state: State) => page.evaluate(props => (window as Fixture).showBarState(props), state);
  const placeholder = '“Move the seminar to 9 and bring the notebooks to the meeting”';
  for (const width of [320, 360, 393, 412]) {
    await page.setViewportSize({width, height: 700});
    for (const night of [false, true]) {
      for (const assistant of [undefined, 'claude', 'chatgpt', 'other'] as const) {
        await show({placeholder, assistant, night});
        const hint = page.getByRole('button', {name: placeholder});
        await expect(hint).toBeVisible();
        expect(await hint.innerText()).toMatch(/^(Write one line|One line)$/);
        expect(await hint.locator('span').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await expect(page.locator('.ln-bar-disc')).toHaveCount(assistant ? 1 : 0);
        await show({text: '', assistant, night});
        await page.getByRole('textbox').focus();
        await expect(page.locator('.ln-bar')).toHaveAttribute('data-open', 'true');
        if (assistant) await expect(page.locator('.ln-bar-disc')).toHaveCSS('height', '48px');
      }
      await show({placeholder, live: true, night});
      await expect(page.getByRole('button', {name: 'Open the timer'})).toHaveText('16:42');
      await expect(page.locator('.ln-bar-clip')).toHaveCount(0);
    }
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = '24px'; });
  await show({placeholder: 'Add to today', card: true});
  await expect(page.getByRole('button', {name: 'Add to today'})).toHaveText('Add');
  await expect(page.locator('.ln-bar')).toHaveCSS('height', '76px');
  await page.getByRole('button', {name: 'Undo'}).click();
  await expect(page.locator('[data-event="undo"]')).toHaveCount(1);
  await page.locator('.ln-bar-mark').click({delay: 440});
  await expect(page.locator('[data-event="hold"]')).toHaveCount(1);
});
