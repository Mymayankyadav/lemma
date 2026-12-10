import {expect} from '@playwright/test';
import {test} from './helpers/os-l51-webview';
import {expectNoPaperGrid, openV8Area, V8_FLAGS} from './helpers/v8-foundation';
import {installOsL51AndroidBrowser} from './helpers/os-l51-android';

const references = 'https://github.com/Mymayankyadav/lemma-control/blob/assets-v9/plan/v9/v8-reference/screens/';
const surfaces = [
  {name: 'navigation-option-b', route: '/review', reference: 'navigation-after', option: 'B'},
  {name: 'navigation-option-a', route: '/review', reference: 'navigation-a-after', option: 'A'},
  {name: 'more', route: '/more', reference: 'more', option: 'B'},
  {name: 'more-notebook', route: '/more/notebook', reference: 'more-notebook', option: 'B'},
  {name: 'browser', route: '/browser', reference: 'life-browser', option: 'B'},
  {name: 'beta-navigation', route: '/settings?section=beta', reference: 'navigation-after', option: 'B'},
  {name: 'money-unavailable', route: '/more/availability/money', reference: 'more', option: 'B', disabled: 'money'},
  {name: 'reader-unavailable', route: '/more/availability/reader', reference: 'more', option: 'B', disabled: 'reader'},
] as const;

for (const viewport of [{width: 390, height: 844}, {width: 1180, height: 820}]) {
  for (const mode of ['day', 'night'] as const) {
    test.describe(`OS-L51 captures ${viewport.width}x${viewport.height} ${mode}`, () => {
      test.use({viewport, colorScheme: mode === 'day' ? 'light' : 'dark', reducedMotion: 'reduce'});
      for (const surface of surfaces) {
        test(surface.name, async ({page}, testInfo) => {
          await page.addInitScript(option => {
            if (option === 'A') localStorage.setItem('lemma.os-navigation', 'A');
            else localStorage.removeItem('lemma.os-navigation');
          }, surface.option);
          if (surface.name === 'more-notebook') await page.addInitScript(() => sessionStorage.setItem('lemma.v7.demo.quick-captures.v1', JSON.stringify([
            {id: '7a47b28c-bb1a-4bcb-bf28-04d850d1fa0a', body: 'Plants for the north window\nTry a moth orchid near the window. Check the roots and leaves at the nursery.',
              attachments: [], status: 'open', outcome: null, resolvedAt: null, version: 1, createdAt: '2026-12-08T09:00:00Z'},
          ])));
          const flags = 'disabled' in surface ? `${V8_FLAGS},-${surface.disabled}` : V8_FLAGS;
          await openV8Area(page, surface.name === 'more-notebook' ? '/more' : surface.route, mode, flags);
          if ('disabled' in surface) {
            expect(new URL(page.url()).hash).toBe('#' + surface.route);
            await expect(page.getByText(surface.disabled === 'money' ? 'Money is turned off on this device.' : 'Reader is turned off on this device.', {exact: true})).toBeVisible();
            await expect(page.locator('html')).toHaveAttribute('data-v8', '');
          }
          if (surface.name === 'more-notebook') {
            await page.getByRole('navigation', {name: 'More destinations'})
              .getByRole('link', {name: 'Notebook', exact: true}).click();
            await expect(page).toHaveURL(/#\/more\/notebook$/);
            await expect(page.locator('html')).toHaveAttribute('data-v8', '');
            await expect(page.getByRole('heading', {name: 'Notebook', exact: true})).toBeVisible();
            await expect(page.getByRole('heading', {name: 'Plants for the north window', exact: true})).toBeVisible();
            await expect(page.getByRole('button', {name: 'New note', exact: true})).toBeVisible();
            await expect(page.getByRole('link', {name: 'Back to More', exact: true})).toBeVisible();
          }
          const nav = page.getByRole('navigation', {name: 'Main navigation'});
          const expected = surface.option === 'A'
            ? ['Today', 'Study', 'Calendar', 'Life', 'Progress']
            : ['Today', 'Study', 'Money', 'Browser', 'More'];
          await expect(nav.getByRole('link')).toHaveCount(5);
          for (const name of expected) await expect(nav.getByRole('link', {name, exact: true})).toBeVisible();
          if (surface.name === 'more') await expect(page.getByRole('heading', {name: 'Browser and Claude', exact: true})).toBeVisible();
          await expectNoPaperGrid(page);
          await expect(page.getByRole('heading', {name: 'Page not found', exact: true})).toHaveCount(0);
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
          await page.evaluate(() => window.scrollTo(0, 0));
          const filename = `${surface.name}-${viewport.width}x${viewport.height}-${mode}.png`;
          testInfo.annotations.push({type: 'design-reference', description: `${references}${surface.reference}-phone-${mode}.png`});
          if (surface.name === 'browser') testInfo.annotations.push({
            type: 'design-precedence',
            description: 'v9 03-browser-chrome-parity.md §11 supersedes the native life-browser reference for website/iPad.',
          });
          await testInfo.attach(filename, {
            body: await page.screenshot({path: testInfo.outputPath(filename), animations: 'disabled', scale: 'css'}),
            contentType: 'image/png',
          });
          if (surface.name === 'more-notebook') {
            await page.getByRole('link', {name: 'Open device Pad', exact: true}).click();
            await expect(page).toHaveURL(/#\/pad$/);
            await expect(page.getByRole('main', {name: 'Device Pad'})).toBeVisible();
            await expect(page.getByRole('heading', {name: 'Lemma Pad', exact: true}).first()).toBeVisible();
          }
        });
      }
      for (const item of ['Study', 'Money'] as const) {
        test(`${item} keyboard shortcuts`, async ({page}, testInfo) => {
          await openV8Area(page, '/review', mode);
          const button = page.getByRole('navigation', {name: 'Main navigation'})
            .getByRole('button', {name: `${item} shortcuts`, exact: true});
          await button.focus();
          await expect(button).toHaveAttribute('aria-haspopup', 'menu');
          await page.keyboard.press('Enter');
          await expect(page.getByRole('menu')).toBeVisible();
          await testInfo.attach(`${item.toLowerCase()}-shortcuts-${viewport.width}x${viewport.height}-${mode}.png`, {
            body: await page.screenshot({animations: 'disabled', scale: 'css'}), contentType: 'image/png',
          });
          await page.keyboard.press('Escape');
          await expect(button).toBeFocused();
        });
      }
      for (const surface of ['browser-search', 'browser-shortcuts', 'browser-new-tab', 'notebook-new-note'] as const) {
        test(surface, async ({page, webViewOrigin}, testInfo) => {
          const native = surface === 'browser-shortcuts' || surface === 'browser-new-tab';
          const origin = native ? webViewOrigin : '';
          if (native) await page.addInitScript(installOsL51AndroidBrowser, surface === 'browser-new-tab'
            ? {newTab: 'available', tabCount: 24} : {sessions: 'active'});
          await openV8Area(page, native ? '/review' : surface === 'notebook-new-note' ? '/more/notebook' : '/browser',
            mode, surface === 'browser-search' ? `${V8_FLAGS},universalSearch` : V8_FLAGS, origin);
          if (native) {
            const trigger = page.getByRole('navigation', {name: 'Main navigation'}).getByRole('button', {name: 'Browser shortcuts', exact: true});
            await trigger.focus();
            await page.keyboard.press('Enter');
            await expect(page.getByRole('menu')).toBeVisible();
            if (surface === 'browser-new-tab') {
              await page.getByRole('menuitem', {name: 'New tab', exact: true}).click();
              await expect(page.getByText('All browser tabs are in use. Close a tab and try again.')).toBeVisible();
            } else await expect(page.getByRole('menuitem', {name: 'Watch Claude', exact: true})).toBeVisible();
          } else if (surface === 'browser-search') {
            await page.getByRole('button', {name: 'Search Lemma or the web…', exact: true}).click();
            await expect(page.getByRole('dialog', {name: 'Lemma bar', exact: true})).toBeVisible();
          } else {
            await page.getByRole('button', {name: 'New note', exact: true}).click();
            await expect(page.getByRole('dialog', {name: 'Quick capture', exact: true})).toBeVisible();
          }
          await expect(page.locator('html')).toHaveAttribute('data-v8', '');
          await testInfo.attach(`${surface}-${viewport.width}x${viewport.height}-${mode}.png`, {
            body: await page.screenshot({animations: 'disabled', scale: 'css'}), contentType: 'image/png',
          });
        });
      }
    });
  }
}
