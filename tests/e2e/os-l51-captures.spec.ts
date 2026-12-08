import {expect, test} from '@playwright/test';
import {expectNoPaperGrid, openV8Area} from './helpers/v8-foundation';

const references = 'https://github.com/Mymayankyadav/lemma-control/blob/assets-v9/plan/v9/v8-reference/screens/';
const surfaces = [
  {name: 'navigation-option-b', route: '/review', reference: 'navigation-after', option: 'B'},
  {name: 'navigation-option-a', route: '/review', reference: 'navigation-a-after', option: 'A'},
  {name: 'more', route: '/more', reference: 'more', option: 'B'},
  {name: 'more-notebook', route: '/pad', reference: 'more-notebook', option: 'B'},
  {name: 'browser', route: '/browser', reference: 'life-browser', option: 'B'},
  {name: 'beta-navigation', route: '/settings?section=beta', reference: 'navigation-after', option: 'B'},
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
          await openV8Area(page, surface.name === 'more-notebook' ? '/more' : surface.route, mode);
          if (surface.name === 'more-notebook') {
            await page.getByRole('navigation', {name: 'More destinations'})
              .getByRole('link', {name: 'Notebook', exact: true}).click();
            await expect(page).toHaveURL(/#\/pad$/);
            await expect(page.getByRole('main', {name: 'Device Pad'})).toBeVisible();
            await expect(page.getByRole('heading', {name: 'Lemma Pad', exact: true}).first()).toBeVisible();
          }
          const nav = page.getByRole('navigation', {name: 'Main navigation'});
          const expected = surface.option === 'A'
            ? ['Today', 'Study', 'Calendar', 'Life', 'Progress']
            : ['Today', 'Study', 'Money', 'Browser', 'More'];
          if (surface.name !== 'more-notebook') {
            await expect(nav.getByRole('link')).toHaveCount(5);
            for (const name of expected) await expect(nav.getByRole('link', {name, exact: true})).toBeVisible();
          }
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
          if (surface.name === 'more-notebook') testInfo.annotations.push({
            type: 'existing-destination',
            description: 'The More link opens the existing device Pad; OS-L51 does not change the Notebook layout or data.',
          });
          await testInfo.attach(filename, {
            body: await page.screenshot({path: testInfo.outputPath(filename), animations: 'disabled', scale: 'css'}),
            contentType: 'image/png',
          });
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
    });
  }
}
