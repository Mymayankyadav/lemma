import {expect, test, type Page} from '@playwright/test';
import {oauthCaptureFixture, openSettingsV8, OS_L56_CAPTURE_DEVICE, pauseSettingsClock, settingsOwnerFixture} from './helpers/os-l56';

test.use({deviceScaleFactor: 1, serviceWorkers: 'block'});
test.beforeEach(async ({page}) => {
  // Capture the screen with offline installation unavailable, without attempting a blocked registration.
  await page.addInitScript(() => {Reflect.deleteProperty(Navigator.prototype, 'serviceWorker');});
});

type Screen = {
  name: string; reference: string; route: string; live?: boolean; tutor?: boolean; money?: boolean; captureDevice?: boolean;
  connectionState?: 'active' | 'suspended';
  pendingRevoke?: {title: string; action: string; undo: string};
  prepare?: (page: Page) => Promise<void>;
};

function grantRow(page: Page, title: string) {
  return page.getByRole('article').filter({has: page.getByRole('heading', {name: title, exact: true})});
}

async function showPendingRevoke(page: Page, {title, action, undo}: NonNullable<Screen['pendingRevoke']>) {
  const row = grantRow(page, title);
  const revoke = row.getByRole('button', {name: action, exact: true});
  await page.bringToFront();
  await expect(revoke).toBeEnabled();
  await revoke.evaluate(button => {button.scrollIntoView({block: 'center', behavior: 'instant'});});
  await pauseSettingsClock(page);
  await revoke.press('Enter');
  return async () => {
    await expect(row.getByText('Revoking…', {exact: true})).toBeInViewport();
    await expect(row.getByRole('button', {name: undo, exact: true})).toBeInViewport();
    await expect(page.getByRole('button', {name: 'Undo', exact: true})).toBeInViewport();
  };
}

// Each canonical screen is captured at the spec's two viewports in both modes.
// Beta and Advanced, Study and Advanced study, and Connections are shared sources;
// the alias checks below assert that they land on the same implementation.
const screens: Screen[] = [
  {name: 'settings', reference: 'settings', route: '/settings'},
  {name: 'settings-search', reference: 'settings', route: '/settings',
    prepare: async page => {await page.getByRole('searchbox', {name: 'Search settings'}).fill('reminders');}},
  {name: 'appearance', reference: 'settings-appearance', route: '/settings?section=appearance'},
  {name: 'reminders', reference: 'settings-reminders', route: '/settings?section=reminders'},
  {name: 'system-notification-settings', reference: 'settings-reminders', route: '/settings?section=reminders',
    prepare: async page => {await page.getByRole('button', {name: /System notification settings/}).click();
      await expect(page.getByRole('dialog', {name: 'System notification settings'})).toBeVisible();
      await expect(page.getByRole('dialog', {name: 'System notification settings'})).toBeInViewport();}},
  {name: 'planning', reference: 'settings-planning', route: '/settings?section=planning'},
  {name: 'capacity', reference: 'settings-capacity', route: '/settings?section=planning&capacity=1'},
  {name: 'study', reference: 'settings-study', route: '/settings?section=study'},
  {name: 'study-activity', reference: 'settings-study', route: '/settings?section=study&activity=demo-preset-1',
    prepare: async page => {await expect(page.getByRole('textbox', {name: 'Activity name'})).toBeVisible();}},
  {name: 'study-activity-new', reference: 'settings-study', route: '/settings?section=study',
    prepare: async page => {await page.getByRole('button', {name: 'Add activity', exact: true}).click();
      await expect(page.getByRole('button', {name: 'Create activity', exact: true})).toBeVisible();}},
  {name: 'study-goal', reference: 'settings-study-goal', route: '/settings?section=planning&goal=demo-goal-2',
    prepare: async page => {await expect(page.getByRole('region', {name: 'Edit goal'})).toBeVisible();}},
  {name: 'study-goal-new', reference: 'settings-study-goal', route: '/settings?section=planning',
    prepare: async page => {await page.getByRole('button', {name: 'Add a goal'}).click();
      await expect(page.getByRole('button', {name: 'Create goal'})).toBeVisible();}},
  {name: 'subjects', reference: 'settings-subjects', route: '/settings?section=subjects'},
  {name: 'subject-edit', reference: 'settings-subject-analysis', route: '/settings?section=subjects&subject=subject-analysis'},
  {name: 'tutor', reference: 'settings-tutor', route: '/settings?section=tutor'},
  {name: 'private-tutor-connector', reference: 'settings-tutor-connect', route: '/settings?section=security&view=connections&setting=tutor-connector'},
  {name: 'replace-tutor-address', reference: 'settings-tutor-connect', route: '/settings?section=security&view=connections&setting=tutor-connector',
    prepare: async page => {await page.getByRole('button', {name: 'Replace address', exact: true}).click();
      await expect(page.getByRole('dialog', {name: 'Replace connector address'})).toBeVisible();}},
  {name: 'advanced', reference: 'settings-advanced', route: '/settings?section=advanced'},
  {name: 'diagnostics', reference: 'settings-advanced', route: '/settings?section=advanced&view=diagnostics'},
  {name: 'data', reference: 'settings-data', route: '/settings?section=data'},
  {name: 'backup', reference: 'settings-backup', route: '/settings?section=data&setting=backup'},
  {name: 'capture-device', reference: 'settings-capture-token', route: '/settings?section=data&setting=capture-tokens'},
  {name: 'capture-device-issued', reference: 'settings-capture-token', route: `/settings?section=data&setting=capture-token-${OS_L56_CAPTURE_DEVICE}`,
    live: true, captureDevice: true, prepare: async page => {
      const device = page.locator(`[data-setting-id="capture-token-${OS_L56_CAPTURE_DEVICE}"]`);
      await expect(device).toContainText('Travel phone');
      await expect(device).toContainText('Active');
      await expect(device).toHaveAttribute('data-setting-highlighted', '');
    }},
  {name: 'delete-account', reference: 'settings-delete', route: '/settings?section=data', live: true,
    prepare: async page => {await page.getByRole('button', {name: 'Delete account', exact: true}).click();
      const sheet = page.getByRole('dialog', {name: 'Delete your account?'});
      await expect(sheet.locator('dl[aria-label="Data that will be deleted"]')).toBeVisible();}},
  {name: 'integrations', reference: 'settings-integrations', route: '/settings?section=integrations', live: true},
  {name: 'gmail-consent', reference: 'oauth-consent-ready', route: '/settings?section=integrations&provider=gmail&consent=1'},
  {name: 'gmail-connected', reference: 'settings-integrations-connected', route: '/settings?section=integrations&provider=gmail', live: true},
  {name: 'youtube', reference: 'settings-integrations-youtube', route: '/settings?section=integrations&provider=youtube', live: true,
    prepare: async page => {await expect(page.getByRole('textbox', {name: 'Search query', exact: true})).toHaveValue('linear algebra lectures');
      await expect(page.getByRole('button', {name: 'Follow source'})).toHaveCount(0);}},
  {name: 'arxiv', reference: 'settings-integrations-arxiv', route: '/settings?section=integrations&provider=arxiv', live: true,
    prepare: async page => {await expect(page.getByRole('textbox', {name: 'Search queries, one per line'})).toHaveValue('cat:math.GN\ncat:math.LO');
      await expect(page.getByRole('button', {name: 'Follow source'})).toHaveCount(0);}},
  {name: 'github', reference: 'settings-integrations-github', route: '/settings?section=integrations&provider=github', live: true,
    prepare: async page => {await expect(page.getByRole('textbox', {name: 'GitHub username'})).toHaveValue('example-learner');
      await expect(page.getByRole('button', {name: 'Follow source'})).toHaveCount(0);}},
  ...(['youtube', 'arxiv', 'github'] as const).map(provider => ({
    name: `${provider}-first-follow`, reference: `settings-integrations-${provider}`, route: `/settings?section=integrations&provider=${provider}`,
    prepare: async (page: Page) => {await expect(page.getByRole('button', {name: 'Follow source'})).toBeVisible();},
  })),
  {name: 'security-empty', reference: 'settings-security', route: '/settings?section=security'},
  {name: 'security-granted', reference: 'settings-security-granted', route: '/settings?section=security', live: true, tutor: true,
    prepare: async page => {await expect(page.getByRole('button', {name: 'Revoke tutor grant for Implications'})).toBeVisible();}},
  {name: 'connections', reference: 'connections', route: '/connections', live: true,
    prepare: async page => {
      await expect(page).toHaveURL(/#\/settings\?section=security&view=connections$/);
      const grants = page.getByRole('region', {name: 'Active Life chat grants', exact: true});
      const chat = grants.getByRole('article').filter({has: page.getByRole('heading', {name: 'Claude', exact: true})});
      await expect(chat.getByRole('heading', {name: 'Claude', exact: true})).toBeVisible();
      await expect(chat.getByRole('button', {name: 'Revoke Claude', exact: true})).toBeEnabled();
    }},
  {name: 'connection-suspended', reference: 'connections', route: '/connections', live: true, connectionState: 'suspended',
    prepare: async page => {await expect(page.getByRole('button', {name: 'Resume Claude'})).toBeVisible();}},
  {name: 'connection-resume', reference: 'connections', route: '/connections', live: true, connectionState: 'suspended',
    prepare: async page => {await page.getByRole('button', {name: 'Resume Claude'}).click();
      const review = page.getByRole('dialog', {name: 'Restore connection access?'});
      await expect(review).toContainText('This is a new decision to resume a suspended connection.');
      await expect(review.getByRole('button', {name: 'Keep access stopped', exact: true})).toBeEnabled();}},
  {name: 'scoped-tutor-grant', reference: 'oauth-consent-study', route: '/settings?section=security&view=connections&setting=tutor-grants', live: true, tutor: true,
    prepare: async page => {await expect(page.getByRole('button', {name: 'Revoke tutor grant for Implications'})).toBeVisible();}},
  {name: 'scoped-tutor-revoke', reference: 'oauth-consent-study', route: '/settings?section=security&view=connections&setting=tutor-grants', live: true, tutor: true,
    pendingRevoke: {title: 'Implications', action: 'Revoke tutor grant for Implications', undo: 'Undo revoke tutor grant for Implications'}},
  {name: 'connection-revoke', reference: 'connections', route: '/settings?section=security&view=connections', live: true,
    pendingRevoke: {title: 'Claude', action: 'Revoke Claude', undo: 'Undo revoke Claude'}},
  {name: 'money-chat-grant', reference: 'settings-security-granted', route: '/settings?section=security&view=connections&setting=money-chat-grants',
    live: true, money: true, prepare: async page => {
      const row = grantRow(page, 'Money chat');
      await expect(row.getByRole('button', {name: 'Revoke Money grant for Money chat', exact: true})).toBeEnabled();
      await expect(row.locator('time')).toHaveAttribute('datetime', '2026-12-09T08:00:00Z');
    }},
  {name: 'money-chat-revoke', reference: 'settings-security-granted', route: '/settings?section=security&view=connections&setting=money-chat-grants',
    live: true, money: true, pendingRevoke: {title: 'Money chat', action: 'Revoke Money grant for Money chat', undo: 'Undo revoke Money grant for Money chat'}},
  {name: 'revoke-all', reference: 'settings-security-granted', route: '/settings?section=security&view=connections', live: true, tutor: true,
    prepare: async page => {await expect(page.getByRole('button', {name: 'Revoke tutor grant for Implications'})).toBeVisible();
      await page.getByRole('button', {name: 'Revoke all Life, Tutor and Money grants', exact: true}).click();
      await expect(page.getByRole('dialog', {name: 'Revoke all Life, Tutor and Money grants?'})).toBeVisible();}},
  {name: 'disconnect-gmail', reference: 'settings-integrations-connected', route: '/settings?section=security&view=connections', live: true,
    prepare: async page => {await page.getByRole('button', {name: 'Disconnect Gmail', exact: true}).click();
      await expect(page.getByRole('dialog', {name: 'Disconnect Gmail?'})).toBeVisible();
      await expect(page.getByRole('dialog', {name: 'Disconnect Gmail?'})).toBeInViewport();}},
  {name: 'public-source-grants', reference: 'connections', route: '/settings?section=security&view=connections&setting=integration-grants', live: true,
    prepare: async page => {for (const provider of ['YouTube', 'arXiv', 'GitHub']) {
      await expect(page.getByRole('button', {name: `Stop following ${provider}`})).toBeVisible();
    }}},
  {name: 'stop-following-public-source', reference: 'connections', route: '/settings?section=security&view=connections&setting=integration-grants', live: true,
    prepare: async page => {await page.getByRole('button', {name: 'Stop following arXiv'}).click();
      await expect(page.getByRole('button', {name: 'Stop following arXiv'})).toHaveCount(0);
      await expect(page.getByRole('button', {name: 'Undo', exact: true})).toBeVisible();}},
  {name: 'site-access', reference: 'settings-security-granted', route: '/settings?section=security&view=sites', live: true},
  {name: 'site-revoke', reference: 'settings-security-granted', route: '/settings?section=security&view=sites', live: true,
    pendingRevoke: {title: 'https://catalogue.example.invalid', action: 'Revoke https://catalogue.example.invalid', undo: 'Undo revoke https://catalogue.example.invalid'}},
  {name: 'devices', reference: 'settings-security', route: '/settings?section=security&view=devices', live: true},
  {name: 'passkeys', reference: 'settings-security', route: '/settings?section=security&view=passkeys', live: true},
  {name: 'privacy', reference: 'settings-security', route: '/settings?section=privacy',
    prepare: async page => {await expect(page.getByRole('button', {name: 'Clear search history'})).toBeVisible();}},
  {name: 'audit', reference: 'settings-security-granted', route: '/settings?section=security&view=audit', live: true},
  {name: 'site-rules', reference: 'settings-security', route: '/settings?section=security&view=rules', live: true},
  {name: 'browser-safety', reference: 'settings-security', route: '/settings?section=security&view=browser-safety', live: true},
  {name: 'blocked', reference: 'settings-security', route: '/settings?section=security&view=blocked'},
];

for (const viewport of [{width: 390, height: 844}, {width: 1180, height: 820}]) {
  for (const mode of ['day', 'night'] as const) {
    test.describe(`OS-L56 captures ${viewport.width}×${viewport.height} ${mode}`, () => {
      test.use({viewport, colorScheme: mode === 'day' ? 'light' : 'dark', reducedMotion: 'reduce'});
      for (const screen of screens) {
        test(screen.name, async ({page}, testInfo) => {
          testInfo.annotations.push({type: 'v8-reference', description: `assets-v9/plan/v9/v8-reference/screens/${screen.reference}-phone-${mode}.png`});
          const owner = screen.live ? await settingsOwnerFixture(page, {
            tutor: screen.tutor, money: screen.money, captureDevice: screen.captureDevice, connectionState: screen.connectionState,
          }) : undefined;
          await openSettingsV8(page, screen.route, mode, screen.live, {controlledClock: !!screen.pendingRevoke});
          await screen.prepare?.(page);
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
          await expect(page.getByText('Offline app setup failed.', {exact: false})).toHaveCount(0);
          const path = testInfo.outputPath(`${screen.name}-${viewport.width}-${mode}.png`);
          const assertPending = screen.pendingRevoke && await showPendingRevoke(page, screen.pendingRevoke);
          await assertPending?.();
          const png = await page.screenshot({path, animations: 'disabled'});
          // Fixed sheets and sticky controls must stay in the reference viewport in the PNG.
          expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([viewport.width, viewport.height]);
          if (assertPending) {
            await assertPending();
            expect(owner?.actions).toEqual([]);
          }
          await testInfo.attach('screen', {path, contentType: 'image/png'});
        });
      }
      for (const unavailable of [true, false]) {
        const family = unavailable ? 'oauth-consent' : 'oauth-life-consent';
        test(family, async ({page}, testInfo) => {
          testInfo.annotations.push({type: 'v8-reference', description: `assets-v9/plan/v9/v8-reference/screens/oauth-consent-phone-${mode}.png`});
          if (!unavailable) testInfo.annotations.push({type: 'reference-context', description:
            'Life PKCE uses the OAuth layout and the real unchanged Life scope controls. oauth-consent-ready is the Gmail review captured separately.'});
          await oauthCaptureFixture(page, mode, unavailable);
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
          const path = testInfo.outputPath(`${family}-${viewport.width}-${mode}.png`);
          await page.screenshot({path, animations: 'disabled'});
          await testInfo.attach('screen', {path, contentType: 'image/png'});
        });
      }
    });
  }
}

test('OS-L56 legacy aliases resolve to one source per concept', async ({page}) => {
  await openSettingsV8(page, '/settings?section=beta');
  await expect(page).toHaveURL(/section=advanced/);
  await expect(page.getByRole('heading', {name: 'Advanced', exact: true})).toBeVisible();
  await openSettingsV8(page, '/settings?section=study&advanced=1');
  await expect(page.getByRole('slider', {name: 'Target recall'})).toBeVisible();
  await expect(page.locator('[data-setting-id="review-tuning"]')).toHaveAttribute('data-setting-highlighted', '');
  await openSettingsV8(page, '/connections');
  await expect(page).toHaveURL(/section=security.*view=connections/);
  await expect(page.getByRole('heading', {name: 'Active Life chat grants', exact: true})).toBeVisible();
});
