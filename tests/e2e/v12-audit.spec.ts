import {mkdirSync, writeFileSync} from 'node:fs';
import {expect, test} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';
import {V12_FLAGS, auditV12, type V12Finding} from './helpers/v12-audit';

// V12 QA gate: every route at 390x844 and 1180x820, day and night, with v8Look and v12Look on. A non-blocking report
// until the Owner makes v12Look default on: each finding names its route and element and goes to
// test-results/v12-audit/; the test fails only when a screen does not render.
const routes = [
  '/', '/projects', '/p/real-analysis', '/review', '/cards', '/atlas', '/calendar', '/tasks', '/life', '/money', '/money/spend',
  '/money/invest', '/money/decisions', '/money/supplies', '/money/log', '/insights', '/proposals', '/settings', '/settings?section=appearance', '/nowhere',
];
const sizes = [{name: 'phone', width: 390, height: 844}, {name: 'wide', width: 1180, height: 820}] as const;
test.use({deviceScaleFactor: 1, locale: 'en-IN', timezoneId: 'Asia/Kolkata'});

for (const size of sizes) for (const scheme of ['light', 'dark'] as const) {
  test(`V12 audit ${size.name} ${scheme === 'light' ? 'day' : 'night'}`, async ({page}, testInfo) => {
    test.setTimeout(240_000);
    await setBetaTesting(page);
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({body: ''}));
    await page.route('https://fonts.gstatic.com/**', route => route.fulfill({body: ''}));
    await page.setViewportSize(size);
    await page.emulateMedia({colorScheme: scheme, reducedMotion: 'reduce'});
    const report: Array<V12Finding & {route: string}> = [];
    for (const route of routes) {
      // A distinct query per route makes every visit a fresh load (a hash change alone would keep the old screen).
      await page.goto(`./?demo=1&flags=${V12_FLAGS}&audit=${encodeURIComponent(route)}#${route}`);
      await expect(page.locator('html')).toHaveAttribute('data-v12', '');
      await expect(page.locator('header.v12-appbar').first(), route).toBeVisible({timeout: 15_000});
      await page.waitForTimeout(600);
      for (const finding of await auditV12(page)) report.push({route, ...finding});
    }
    const name = `${size.name}-${scheme === 'light' ? 'day' : 'night'}`;
    mkdirSync('test-results/v12-audit', {recursive: true});
    const path = `test-results/v12-audit/${name}.json`;
    writeFileSync(path, JSON.stringify(report, null, 1) + '\n');
    await testInfo.attach(`v12-audit-${name}`, {path, contentType: 'application/json'});
    testInfo.annotations.push({type: 'v12-audit', description: `${report.length} findings (${name})`});
  });
}
