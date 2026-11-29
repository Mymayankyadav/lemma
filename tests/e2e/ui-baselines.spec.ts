import { test, expect } from '@playwright/test';
import { auditOptions, schemes, visitAuditScene, visualDevices, visualScenesFor } from './helpers/ui-audit';

for (const device of visualDevices) {
  for (const scheme of schemes) {
    test.describe(device + ' ' + scheme, () => {
      test.use(auditOptions(device, scheme));
      for (const scene of visualScenesFor(device)) {
        test(scene.id, async ({ page, browserName, baseURL }) => {
          await visitAuditScene(page, browserName, baseURL!, device, scheme, scene);
          if (process.env.LEMMA_UI_AUDIT_SEED === 'visual') {
            await page.addStyleTag({ content: 'main h1 { outline: 1px solid #f00090 !important; }' });
          }
          await expect(page).toHaveScreenshot([device, scheme, scene.id].join('-') + '.png', {
            animations: 'disabled',
            caret: 'hide',
            mask: [page.getByTestId('focus-clock')],
            scale: 'css',
            threshold: 0,
            maxDiffPixels: 0,
          });
        });
      }
    });
  }
}
