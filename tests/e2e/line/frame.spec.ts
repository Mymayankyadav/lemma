import {expect, test} from '@playwright/test';

// OS-L109 · the frame of the new look stands on phone and tablet, by day and by night; without the flag there is none.
const sizes = {phone: {width: 393, height: 844}, tablet: {width: 1180, height: 820}};

for (const scheme of ['light', 'dark'] as const) for (const [name, viewport] of Object.entries(sizes)) {
  test(`one bar and four places on a ${name}, ${scheme}`, async ({page}) => {
    await page.emulateMedia({colorScheme: scheme});
    await page.setViewportSize(viewport);
    await page.goto('/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,lineLook#/');
    const bar = page.locator('.ln-bar'), places = page.getByRole('navigation', {name: 'Places'});
    await expect(bar).toBeVisible();
    await expect(places.getByRole('link')).toHaveText(['Today', 'Tutor', 'Life', 'Web']);
    await expect(places.getByRole('link', {name: 'Today'})).toHaveAttribute('aria-current', 'page');
    expect((await bar.boundingBox())!.height).toBe(name === 'phone' ? 60 : 62);
    for (const part of await page.locator('.ln-frame-foot :is(a, button)').all()) expect((await part.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`the tablet bar stays 64 high in Life, ${scheme}`, async ({page}) => {
    await page.emulateMedia({colorScheme: scheme});
    await page.setViewportSize(sizes.tablet);
    await page.goto('/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,lineLook#/');
    const life = page.getByRole('navigation', {name: 'Places'}).getByRole('link', {name: 'Life', exact: true});
    await life.click();
    await expect(life).toHaveAttribute('aria-current', 'page');
    const bar = page.locator('.ln-bar');
    await expect(bar).toBeVisible();
    expect((await bar.boundingBox())!.height).toBe(64);
  });
}

test('at large text the places show their signs and keep their words', async ({page}) => {
  await page.setViewportSize(sizes.phone);
  await page.goto('/lemma/?demo=1&flags=v7Shell,v8Look,v12Look,lineLook#/');
  await expect(page.locator('.ln-bar')).toBeVisible();
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await expect(page.locator('.ln-place-sign').first()).toBeVisible();
  await expect(page.getByRole('navigation', {name: 'Places'}).getByRole('link', {name: 'Tutor'})).toBeVisible();
});

test('without the flag there is no new frame', async ({page}) => {
  await page.goto('/lemma/?demo=1&flags=v7Shell,v8Look,v12Look#/');
  await expect(page.locator('main')).toBeVisible();
  await expect(page.locator('.ln-bar')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.hasAttribute('data-line'))).toBe(false);
});
