import { test, expect } from '@playwright/test';
import { scanAccessibility } from '../../scripts/ui-audit/accessibility.mjs';
import { auditOptions, scenesFor, schemes, visitAuditScene } from './helpers/ui-audit';

for (const device of ['phone-p', 'ipad-l'] as const) {
  for (const scheme of schemes) {
    test.describe(device + ' ' + scheme, () => {
      test.use(auditOptions(device, scheme));
      for (const scene of scenesFor(device)) {
        test(scene.id, async ({ page, browserName, baseURL }, testInfo) => {
          await visitAuditScene(page, browserName, baseURL!, device, scheme, scene);
          if (process.env.LEMMA_UI_AUDIT_SEED === 'accessibility') {
            await page.locator('main').first().evaluate(main => {
              const image = new Image(32, 32);
              image.src = './icons/lemma-192.png';
              main.prepend(image);
            });
          }
          const violations = await scanAccessibility(page);
          if (violations.length) {
            await testInfo.attach('axe-violations', {
              body: JSON.stringify(violations, null, 2), contentType: 'application/json',
            });
          }
          const serious = violations.filter(rule => rule.impact === 'serious' || rule.impact === 'critical');
          expect(serious, 'serious or critical axe violations').toEqual([]);
        });
      }
    });
  }
}
