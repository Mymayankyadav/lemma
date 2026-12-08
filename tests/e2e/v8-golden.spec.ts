import {mkdirSync} from 'node:fs';
import {expect, test} from '@playwright/test';
import {openScene, shots} from './v7-scenes';
import {expectNoPaperGrid} from './helpers/v8-foundation';

// Owner approval candidates only. The approved docs/v7/golden directory is never written.
const output = 'docs/v7/golden-candidates/v8';
const names = ['today', 'focus', 'calendar-day', 'atlas', 'review-round', 'path-map'] as const;
test.use({deviceScaleFactor: 2, locale: 'en-IN', timezoneId: 'Asia/Kolkata'});
for (const name of names) for (const scheme of ['light', 'dark'] as const) {
  test(`OS-L50 golden candidate ${name} ${scheme === 'light' ? 'day' : 'night'}`, async ({page}, testInfo) => {
    const shot = shots.find(item => item.name === name)!;
    await openScene(page, {...shot, flags: [shot.flags, 'v8Look,v7Paper'].filter(Boolean).join(',')}, scheme, {width: 390, height: 844});
    await expect(page.locator('html')).toHaveAttribute('data-v8', '');
    if (name === 'focus') {
      await expect(page.getByTestId('focus-clock')).toBeVisible();
      await expect(page.locator('.v7-focus-emblem .v7-emblem')).toBeHidden();
    }
    await expectNoPaperGrid(page);
    mkdirSync(output, {recursive: true});
    const path = `${output}/${name}-390x844-${scheme === 'light' ? 'day' : 'night'}.png`;
    await page.screenshot({path, animations: 'disabled'});
    await testInfo.attach(`${name}-${scheme}`, {path, contentType: 'image/png'});
  });
}
