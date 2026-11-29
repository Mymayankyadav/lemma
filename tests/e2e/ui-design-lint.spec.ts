import { test, expect, type TestInfo } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { measureDesignLint } from '../../scripts/ui-audit/design-computed.mjs';
import { scanSource, scanStyles } from '../../scripts/ui-audit/design-static.mjs';
import { blocking, countsOf, regressions, validateRatchet } from '../../scripts/ui-audit/ratchet.mjs';
import { auditOptions, baselineDevices, scenesFor, schemes, visitAuditScene } from './helpers/ui-audit';
type Counts = Record<string, number>;
const baseline: { static: Counts; scenes: Record<string, Counts> } =
  validateRatchet(JSON.parse(readFileSync(new URL('./ui-lint-ratchet.json', import.meta.url), 'utf8')));

async function assertRatchet(testInfo: TestInfo, key: string, violations: Record<string, unknown[]>, limit: Counts | undefined) {
  const counts = countsOf(violations);
  const changes = regressions(counts, limit);
  const failures = changes.filter(change => blocking(change.rule));
  const reported = changes.filter(change => !blocking(change.rule));
  writeFileSync(testInfo.outputPath('ui-lint-observed.json'), JSON.stringify({ key, counts }));
  // Heuristic rules are reported on the test, not enforced.
  for (const change of reported) {
    testInfo.annotations.push({ type: 'design-lint report', description: change.rule + ' ' + change.count + ' (recorded ' + change.limit + ')' });
  }
  if (changes.length) {
    await testInfo.attach('design-lint-violations', {
      body: JSON.stringify(violations, null, 2), contentType: 'application/json',
    });
  }
  expect(failures, 'design lint regressions for ' + key).toEqual([]);
}

test('static style rules', async ({}, testInfo) => {
  const violations = scanSource();
  if (process.env.LEMMA_UI_AUDIT_SEED === 'lint') {
    const added = scanStyles('src/audit-seeded-regression.css', '.seed:hover { color: #012345; z-index: 9999; }');
    for (const [rule, matches] of Object.entries(added)) violations[rule].push(...matches);
  }
  await assertRatchet(testInfo, 'static', violations, baseline.static);
});

for (const device of baselineDevices) {
  for (const scheme of schemes) {
    test.describe(device + ' ' + scheme, () => {
      test.use(auditOptions(device, scheme));
      for (const scene of scenesFor(device)) {
        test(scene.id, async ({ page, browserName, baseURL }, testInfo) => {
          await visitAuditScene(page, browserName, baseURL!, device, scheme, scene);
          const key = [device, scheme, scene.id].join('/');
          const violations = await page.evaluate(measureDesignLint);
          await assertRatchet(testInfo, key, violations, baseline.scenes[key]);
        });
      }
    });
  }
}
