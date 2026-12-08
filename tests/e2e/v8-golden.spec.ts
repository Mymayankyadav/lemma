import {mkdirSync} from 'node:fs';
import {expect, test} from '@playwright/test';
import {openScene, shots} from './v7-scenes';
import {expectNoPaperGrid} from './helpers/v8-foundation';

// Owner approval candidates only. The approved docs/v7/golden directory is never written.
const output = 'docs/v7/golden-candidates/v8';
const names = ['today', 'focus', 'calendar-day', 'atlas', 'review-round', 'path-map'] as const;
const immersiveGrounds: Partial<Record<typeof names[number], string>> = {
  focus: 'constant-period', atlas: 'branch-atlas', 'review-round': 'counterprint',
};
test.use({deviceScaleFactor: 2, locale: 'en-IN', timezoneId: 'Asia/Kolkata'});
for (const name of names) for (const scheme of ['light', 'dark'] as const) {
  test(`OS-L50 golden candidate ${name} ${scheme === 'light' ? 'day' : 'night'}`, async ({page}, testInfo) => {
    const shot = shots.find(item => item.name === name)!;
    await openScene(page, {...shot, flags: [shot.flags, 'v8Look,v7Paper'].filter(Boolean).join(',')}, scheme, {width: 390, height: 844});
    const root = page.locator('html');
    await expect(root).toHaveAttribute('data-v8', '');
    if (name === 'focus') {
      await expect(page.getByTestId('focus-clock')).toBeVisible();
      await expect(page.locator('.v7-focus-emblem .v7-emblem')).toBeHidden();
    }
    const ground = immersiveGrounds[name];
    if (ground) {
      await expect(root).toHaveAttribute('data-v8-muted', '');
      await expect(root).toHaveAttribute('data-v8-ground', ground);
      const artwork = await page.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage);
      expect(artwork).toContain(`/${ground}/portrait-${scheme}.svg`);
      const surface = page.locator('#main-content');
      await expect(surface).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(surface).toHaveCSS('background-image', 'none');
    }
    const atlas = page.locator('.v7-atlas-sky canvas');
    if (name === 'atlas') await expect(atlas).toHaveCSS('mix-blend-mode', scheme === 'light' ? 'multiply' : 'screen');
    await expectNoPaperGrid(page);
    mkdirSync(output, {recursive: true});
    const path = `${output}/${name}-390x844-${scheme === 'light' ? 'day' : 'night'}.png`;
    await page.screenshot({path, animations: 'disabled'});
    await testInfo.attach(`${name}-${scheme}`, {path, contentType: 'image/png'});
    if (name === 'atlas') {
      await page.emulateMedia({forcedColors: 'active'});
      await expect(atlas).toHaveCSS('mix-blend-mode', 'normal');
    }
  });
}
