import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const provided = process.env.LEMMA_UI_AUDIT_BASE_URL;
const baseURL = provided ?? 'http://127.0.0.1:4178/lemma/';
const jail = process.env.CI_JUNIT_DIR;
const preview = 'test-results/ui-audit-preview';

export default defineConfig({
  testDir: root + 'tests/e2e',
  testMatch: ['**/ui-baselines.spec.ts', '**/ui-design-lint.spec.ts', '**/ui-accessibility.spec.ts'],
  outputDir: root + 'test-results/ui-audit-gates',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: root + 'playwright-report/ui-audit' }],
    ...(jail ? [['junit', { outputFile: jail + '/ui-audit-' + (process.env.CI_JUNIT_NAME ?? 'gates') + '.xml' }] as const] : []),
  ],
  snapshotPathTemplate: root + 'docs/v7/golden/ui-audit/{projectName}/{platform}/{arg}{ext}',
  updateSnapshots: 'none',
  timeout: 35_000,
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // One raster thread and whole-tile raster keep antialiased edges identical from run to run.
    { name: 'chromium', use: { browserName: 'chromium', launchOptions: { args: ['--num-raster-threads=1', '--disable-partial-raster'] } } },
    { name: 'webkit', testMatch: '**/ui-baselines.spec.ts', use: { browserName: 'webkit' } },
  ],
  webServer: provided ? undefined : {
    cwd: root,
    command: 'npm run prebuild && VITE_ALLOW_FLAG_OVERRIDES=0 VITE_FLAGS= node node_modules/vite/bin/vite.js build --outDir ' + preview +
      ' && npm run preview -- --outDir ' + preview + ' --host 127.0.0.1 --port 4178 --strictPort',
    url: baseURL,
    timeout: 120_000,
  },
});
