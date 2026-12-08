import {expect, test, type Page} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';

// N298 (Owner: "See the header. And also the quiet background art is missing too", Warm Graphite OLED in the app).
const tutor = (theme: string) => `/lemma/?demo=1&flags=v7Shell,tutorScratch,-v8Look&theme=${theme}#/p/real-analysis/cp/CP1/tutor`;

test.beforeEach(async ({page}) => {await setBetaTesting(page);});

/** Whether the ground layer changes what is on screen, compared with the same screen with the layer removed. */
async function groundShows(page: Page) {
  const before = await page.screenshot();
  await page.addStyleTag({content: 'body::before {display: none !important;}'});
  const shown = !before.equals(await page.screenshot());
  await page.addStyleTag({content: 'body::before {display: block !important;}'});
  return shown;
}

for (const theme of ['warm-graphite', 'warm-graphite-oled']) {
  test(`the Tutor's quiet ground shows behind the conversation in ${theme}`, async ({page}) => {
    await page.setViewportSize({width: 384, height: 852});
    await page.goto(tutor(theme));
    await page.getByRole('button', {name: 'Begin session', exact: true}).click();
    const root = page.locator('html');
    await expect(root).toHaveAttribute('data-colour-theme', theme);
    await expect(root).toHaveAttribute('data-v7-ground', 'fore-edge');
    await expect(page.locator('.lemma-tutor')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage)).toContain('fore-edge/portrait-dark.svg');
    await page.evaluate(async () => {
      const src = /url\("([^"]+)"\)/.exec(getComputedStyle(document.body, '::before').backgroundImage)![1];
      const image = new Image(); image.src = src; await image.decode();
    });
    await expect.poll(() => groundShows(page)).toBe(true);
    if (theme === 'warm-graphite-oled') {
      // The artwork's own backdrop becomes true black: the empty middle of the conversation stays off on OLED.
      const shot = await page.screenshot({clip: {x: 192, y: 500, width: 1, height: 1}});
      const pixel = await page.evaluate(async data => {
        const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode();
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
        const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
        return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
      }, shot.toString('base64'));
      expect(pixel).toEqual([0, 0, 0]);
    }
  });
}

test('a long checkpoint title takes at most two lines in the Tutor header', async ({page}) => {
  await page.setViewportSize({width: 384, height: 852});
  await page.goto(tutor('warm-graphite'));
  const title = page.locator('.tutor-header-checkpoint strong');
  await expect(title).toHaveText('Metric spaces');
  const header = page.locator('.tutor-header');
  const short = (await header.boundingBox())!.height;
  await title.evaluate(node => {node.textContent = 'Set algebra, maps and indicator functions';});
  const box = await title.evaluate(node => {
    const style = getComputedStyle(node);
    return {height: node.clientHeight, full: node.scrollHeight, line: parseFloat(style.lineHeight)};
  });
  expect(box.full).toBeGreaterThan(box.height);
  expect(box.height).toBeLessThanOrEqual(box.line * 2 + 1);
  expect((await header.boundingBox())!.height).toBeLessThanOrEqual(short + box.line + 1);
});
