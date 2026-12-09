import {once} from 'node:events';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {expect, test, type Locator} from '@playwright/test';
import {openSettingsV8, OS_L56_CAPTURE_DEVICE, OS_L56_FLAGS, pauseSettingsClock, prepareSettingsV8, settingsOwnerFixture, waitForSettingsV8} from './helpers/os-l56';

test.use({serviceWorkers: 'block'});

test('OS-L56 Search privacy remains reachable from the Lemma bar and Settings search', async ({page}) => {
  await prepareSettingsV8(page, 'day');
  await page.goto(`/lemma/?demo=1&flags=${OS_L56_FLAGS}#/settings`, {waitUntil: 'domcontentloaded'});
  await waitForSettingsV8(page);
  await expect(page.getByRole('searchbox', {name: 'Search settings'})).toBeVisible();
  const historyKey = 'lemma.v7.search-history:v2:["demo","default"]';
  const otherProfile = 'lemma.v7.search-history:v2:["demo","stress"]';
  const history = {
    recents: [{id: 'fixture-path', title: 'Fixture study path', group: 'Lemma', remember: true,
      action: {type: 'navigate', to: '/projects'}, score: 0.7}],
    pins: [], openCounts: {'fixture-path': 1},
  };
  await page.evaluate(({historyKey, otherProfile, history}) => {
    localStorage.setItem(historyKey, JSON.stringify(history));
    localStorage.setItem(otherProfile, JSON.stringify(history));
  }, {historyKey, otherProfile, history});

  await page.keyboard.press('Control+k');
  const bar = page.getByRole('dialog', {name: 'Lemma bar'});
  const command = bar.getByRole('combobox', {name: 'Search'});
  await command.fill('/settings privacy');
  await expect(bar.getByRole('group', {name: 'Commands, 1 result'})).toBeVisible();
  await command.press('Enter');
  await expect(page).toHaveURL(/#\/settings\?section=privacy$/);
  const clear = page.getByRole('button', {name: 'Clear search history', exact: true});
  await expect(clear).toBeVisible();

  await page.getByRole('button', {name: 'Search settings', exact: true}).click();
  await page.getByRole('searchbox', {name: 'Search settings'}).fill('Clear search history');
  await page.getByRole('link', {name: /Clear search history/}).click();
  await expect(clear).toHaveAttribute('data-setting-highlighted', '');
  await clear.click();
  await expect(page.getByText('Search history cleared on this device.')).toBeVisible();
  const stored = await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), [historyKey, otherProfile]);
  expect(stored).toEqual([null, JSON.stringify(history)]);
});

async function chooseRadio(control: Locator) {
  await control.focus();
  await control.press('Space');
  await expect(control).toBeChecked();
}

test('OS-L56 search finds a synonym and the Starts label, then highlights that control', async ({page}) => {
  await openSettingsV8(page, '/settings');
  const search = page.getByRole('searchbox', {name: 'Search settings'});
  const result = page.locator('a[href*="setting=quiet-hours-start"]');
  await search.fill('do not disturb');
  await expect(result).toBeVisible();
  await search.fill('quiet hours starts');
  await expect(result).toContainText('Settings');
  await expect(result).toContainText('Reminders');
  await result.click();
  await expect(page).toHaveURL(/section=reminders.*setting=quiet-hours-start/);
  const row = page.locator('[data-setting-id="quiet-hours-start"]');
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute('data-setting-highlighted', '');
  await expect(row.getByLabel('Starts', {exact: true})).toHaveValue(/\d{2}:\d{2}/);
});

test('OS-L56 Appearance previews independent palettes, saves 200% text, and offers Undo', async ({page}) => {
  await openSettingsV8(page, '/settings?section=appearance');
  const modes = page.getByRole('radiogroup', {name: 'Theme mode'});
  await chooseRadio(modes.getByRole('radio', {name: 'Day', exact: true}));
  await chooseRadio(page.getByRole('group', {name: 'Day colour theme'}).getByRole('radio', {name: 'Catppuccin Latte', exact: true}));
  const preview = page.getByRole('region', {name: 'Theme colours'});
  await expect(preview).toHaveAttribute('data-v8-theme', 'catppuccin-latte');
  await chooseRadio(page.getByRole('group', {name: 'Night colour theme'}).getByRole('radio', {name: 'Warm Graphite OLED', exact: true}));
  await expect(preview).toHaveAttribute('data-v8-theme', 'warm-graphite-oled');
  await expect(page.getByRole('group', {name: 'Day colour theme'}).getByRole('radio', {name: 'Catppuccin Latte', exact: true})).toBeChecked();
  await chooseRadio(modes.getByRole('radio', {name: 'Night', exact: true}));
  const size = page.getByRole('slider', {name: 'Text size'});
  await size.focus();
  await size.press('End');
  await expect(size).toHaveValue('200');
  await expect(size).toHaveAttribute('aria-valuetext', '200%');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const contrast = page.getByRole('switch', {name: 'High contrast'});
  await contrast.check();
  await expect(contrast).toBeChecked();
  await expect(page.getByRole('status').filter({hasText: 'Saved'})).toBeVisible();
  await page.getByRole('button', {name: 'Undo', exact: true}).click();
  await expect(contrast).not.toBeChecked();
  await page.reload({waitUntil: 'domcontentloaded'});
  await waitForSettingsV8(page);
  await expect(size).toHaveValue('200');
  await expect(modes.getByRole('radio', {name: 'Night', exact: true})).toBeChecked();
  await expect(preview).toHaveAttribute('data-v8-theme', 'warm-graphite-oled');
});

test('OS-L56 search finds a named capture device and highlights its metadata row', async ({page}) => {
  await settingsOwnerFixture(page, {captureDevice: true});
  await openSettingsV8(page, '/settings', 'day', true);
  await page.getByRole('searchbox', {name: 'Search settings'}).fill('Travel phone');
  const result = page.locator(`a[href*="setting=capture-token-${OS_L56_CAPTURE_DEVICE}"]`);
  await expect(result).toContainText('Travel phone');
  await expect(result).toContainText('Active');
  await expect(result).toContainText('Data and account');
  await result.click();
  const device = page.locator(`[data-setting-id="capture-token-${OS_L56_CAPTURE_DEVICE}"]`);
  await expect(device).toContainText('Travel phone');
  await expect(device).toHaveAttribute('data-setting-highlighted', '');
});

test('OS-L56 reminders master disables dependent fields and Undo restores it', async ({page}) => {
  await openSettingsV8(page, '/settings?section=reminders');
  const master = page.getByRole('switch', {name: 'Allow reminders', exact: true});
  await master.check();
  const quiet = page.locator('[data-setting-id="quiet-hours-start"] input');
  await expect(quiet).toBeEnabled();
  await master.uncheck();
  await expect(master).not.toBeChecked();
  await expect(quiet).toBeDisabled();
  await expect(page.getByRole('combobox', {name: 'Schedule', exact: true})).toBeDisabled();
  await expect(page.getByRole('button', {name: 'Increase Maximum per day'})).toBeDisabled();
  await page.getByRole('button', {name: 'Undo', exact: true}).click();
  await expect(master).toBeChecked();
  await expect(quiet).toBeEnabled();
  await page.getByRole('button', {name: /System notification settings/}).press('Enter');
  await expect(page.getByRole('dialog', {name: 'System notification settings'})).toBeVisible();
});

test('OS-L56 Delete account shows real counts and requires the exact phrase and backup acknowledgement', async ({page}) => {
  const fixture = await settingsOwnerFixture(page);
  await openSettingsV8(page, '/settings?section=data', 'day', true);
  await page.getByRole('button', {name: 'Delete account', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: 'Delete your account?'});
  await expect(dialog).toBeVisible();
  const counts = dialog.locator('dl[aria-label="Data that will be deleted"]');
  await expect(counts).toContainText('Study paths');
  await expect(counts).toContainText('Cards');
  await expect(counts.locator('div').filter({has: page.locator('dt', {hasText: /^Cards$/})}).locator('dd')).toHaveText('12');
  const deletion = dialog.getByRole('button', {name: 'Delete account permanently'});
  const phrase = dialog.getByRole('textbox', {name: 'Type delete confirmation'});
  await expect(deletion).toBeDisabled();
  await phrase.fill('DELETE MY ACCOUNT');
  await expect(deletion).toBeDisabled();
  const acknowledged = dialog.getByRole('checkbox', {name: 'I have a backup, or I chose not to keep one.'});
  await acknowledged.focus();
  await acknowledged.press('Space');
  await expect(acknowledged).toBeChecked();
  await expect(deletion).toBeEnabled();
  await phrase.fill('delete my account');
  await expect(deletion).toBeDisabled();
  await phrase.fill('DELETE MY ACCOUNT ');
  await expect(deletion).toBeDisabled();
  expect(fixture.deletions).toEqual([]);
  await dialog.getByRole('button', {name: 'Keep account'}).click();
  await expect(dialog).toHaveCount(0);
  expect(fixture.deletions).toEqual([]);
});

test('OS-L56 Life Revoke waits five seconds and Undo cancels it before dispatch', async ({page}) => {
  const fixture = await settingsOwnerFixture(page);
  await openSettingsV8(page, '/settings?section=security&view=connections', 'day', true, {controlledClock: true});
  await expect(page.getByRole('heading', {name: 'Active Life chat grants'})).toBeVisible();
  await expect(page.getByText('2 grants · 2 expiring within 2 days')).toBeVisible();
  const row = page.getByRole('article').filter({has: page.getByRole('heading', {name: 'Claude', exact: true})});
  const revoke = row.getByRole('button', {name: 'Revoke Claude', exact: true});
  const undo = page.getByRole('button', {name: 'Undo', exact: true});
  await expect(revoke).toBeEnabled();
  await pauseSettingsClock(page);

  await revoke.press('Enter');
  await expect(row.getByRole('button', {name: 'Revoking Claude…', exact: true})).toBeDisabled();
  await expect(undo).toBeVisible();
  await page.clock.runFor(4_999);
  expect(fixture.actions).toEqual([]);
  expect(fixture.state()).toBe('active');

  await undo.press('Enter');
  await page.clock.runFor(5_000);
  await expect(revoke).toBeEnabled();
  await expect(page.getByRole('dialog', {name: 'Restore connection access?'})).toHaveCount(0);
  expect(fixture.actions).toEqual([]);
  expect(fixture.state()).toBe('active');

  await revoke.press('Enter');
  await expect(undo).toBeVisible();
  await page.clock.runFor(4_999);
  expect(fixture.actions).toEqual([]);
  await page.clock.runFor(1);
  await expect.poll(() => fixture.actions).toEqual(['revoke']);
  expect(fixture.state()).toBe('revoked');
  await page.clock.resume();
  await expect(undo).toHaveCount(0);
});

test('OS-L56 Life Revoke drops a changed grant before dispatch', async ({page}) => {
  const fixture = await settingsOwnerFixture(page);
  await openSettingsV8(page, '/settings?section=security&view=connections', 'day', true, {controlledClock: true});
  const revoke = page.getByRole('button', {name: 'Revoke Claude', exact: true});
  await expect(revoke).toBeEnabled();
  await pauseSettingsClock(page);
  await revoke.press('Enter');
  await expect(page.getByRole('button', {name: 'Undo', exact: true})).toBeVisible();
  await page.clock.runFor(4_999);
  expect(fixture.actions).toEqual([]);
  fixture.replaceLifeProposalGrant();
  await page.clock.runFor(1);
  await page.clock.resume();
  await expect(revoke).toBeEnabled();
  expect(fixture.actions).toEqual([]);
  expect(fixture.state()).toBe('active');
});

test('OS-L56 resizing Connections keeps the original Revoke and Undo window', async ({page}) => {
  await page.setViewportSize({width: 1180, height: 820});
  const fixture = await settingsOwnerFixture(page);
  await openSettingsV8(page, '/settings?section=security&view=connections', 'day', true, {controlledClock: true});
  const revoke = page.getByRole('button', {name: 'Revoke Claude', exact: true});
  const rowUndo = page.getByRole('button', {name: 'Undo revoke Claude', exact: true});
  await expect(revoke).toBeEnabled();
  await pauseSettingsClock(page);
  await revoke.press('Enter');
  await expect(rowUndo).toBeVisible();
  const destination = page.url();
  await page.setViewportSize({width: 390, height: 844});
  await expect(page.getByRole('main', {name: 'Connections'})).not.toHaveAttribute('data-split');
  await expect(rowUndo).toBeVisible();
  expect(page.url()).toBe(destination);
  await page.clock.runFor(4_999);
  expect(fixture.actions).toEqual([]);
  await rowUndo.press('Enter');
  await page.clock.runFor(5_000);
  await expect(revoke).toBeEnabled();
  expect(fixture.actions).toEqual([]);
});

for (const when of ['during the fresh check', 'inside the Undo window']) {
  test(`blocked-worker Life revoke finishes after navigation ${when}`, async ({page, context}) => {
    const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
    let hold = false;
    const fixture = await settingsOwnerFixture(page, {extraLifeGrants: 1000, beforeLifeCheck() {
      if (hold) {started.resolve(); return release.promise;}
    }});
    // Use a listening server: Playwright's document request interception ends on unload.
    const server = createServer(async (request, response) => {
      if (request.url === '/left-settings.html') {response.writeHead(200, {'Content-Type': 'text/html'}).end('<h1>Left Settings</h1>'); return;}
      if (request.url !== '/review') {response.writeHead(404).end(); return;}
      response.setHeader('Access-Control-Allow-Origin', 'http://localhost:4173');
      response.setHeader('Access-Control-Allow-Headers', 'apikey, authorization, content-type');
      response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      if (request.method === 'OPTIONS') {response.writeHead(204).end(); return;}
      let body = '';
      for await (const chunk of request) body += chunk;
      try {
        expect(Buffer.byteLength(body)).toBeLessThan(1024);
        const changed = await fixture.revokeReviewedLife(JSON.parse(body), request.headers.authorization);
        response.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify(changed));
      } catch (error) {
        response.writeHead(500).end();
        started.reject(error);
      }
    });
    try {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      await openSettingsV8(page, '/settings?section=security&view=connections', 'day', true, {controlledClock: true});
      const revoke = page.getByRole('button', {name: 'Revoke Claude', exact: true});
      await expect(revoke).toBeEnabled();
      await pauseSettingsClock(page);
      await revoke.press('Enter');
      await expect(page.getByRole('button', {name: 'Undo', exact: true})).toBeVisible();
      // The remaining network is confined to the loopback fixture. Release CDP interception
      // before exit: the document's interceptor disappears with the renderer.
      const exitWhileWaiting = when === 'inside the Undo window';
      await page.evaluate(({endpoint, exitWhileWaiting}) => {
        const original = window.fetch.bind(window);
        window.fetch = (input, init) => {
          if (typeof input === 'string' && input.endsWith('/rpc/life_security_revoke_reviewed')) {
            return original(`${endpoint}/review`, init);
          }
          return exitWhileWaiting ? Promise.reject(new Error('Left the Settings fixture')) : original(input, init);
        };
      }, {endpoint, exitWhileWaiting});
      hold = true;
      if (exitWhileWaiting) {
        await page.unrouteAll();
        await context.unrouteAll();
      } else {
        await page.clock.runFor(5_000);
        await started.promise;
      }
      await page.goto(`${endpoint}/left-settings.html`);
      await expect(page.getByRole('heading', {name: 'Left Settings'})).toBeVisible();
      await started.promise;
      expect(fixture.actions).toEqual([]);
      release.resolve();
      await expect.poll(() => fixture.actions).toEqual(['revoke']);
      expect(fixture.state()).toBe('revoked');
    } finally {
      release.resolve();
      server.closeAllConnections();
      server.close();
    }
  });
}

for (const label of ['Money chat', 'Household reconciliation']) {
  test(`Settings search highlights the individual Money grant named ${label}`, async ({page}) => {
    await settingsOwnerFixture(page, {money: true, moneyLabel: label});
    await openSettingsV8(page, '/settings', 'day', true);
    await page.getByRole('searchbox', {name: 'Search settings'}).fill(label);
    const results = page.getByRole('list', {name: 'Settings search results'});
    await results.getByText(label, {exact: true}).click();
    const grant = page.getByRole('article').filter({has: page.getByRole('heading', {name: label, exact: true})});
    await expect(grant).toHaveAttribute('data-setting-highlighted', '');
    await expect(grant.getByRole('button', {name: `Revoke Money grant for ${label}`})).toBeVisible();
  });
}

test('locking Money removes its named search results from Settings', async ({page}) => {
  const {owner} = await settingsOwnerFixture(page, {money: true, moneyLabel: 'Household reconciliation'});
  await openSettingsV8(page, '/settings', 'day', true);
  await page.getByRole('searchbox', {name: 'Search settings'}).fill('Household');
  const result = page.getByRole('link', {name: /Household reconciliation/});
  await expect(result).toBeVisible();
  await page.evaluate(owner => {
    const key = `lemma.money.web-lock.v1.${owner}`;
    const value = JSON.stringify({salt: btoa('a'.repeat(16)), check: btoa('b'.repeat(32)), failures: 0, retryAt: 0});
    localStorage.setItem(key, value);
    window.dispatchEvent(new StorageEvent('storage', {key, newValue: value, storageArea: localStorage}));
  }, owner);
  await expect(result).toHaveCount(0);
  await expect(page.getByText('No settings found.', {exact: true})).toBeVisible();
});

test.describe('OS-L56 background revocation', () => {
  test.use({serviceWorkers: 'allow'});

  const lifeOutcomes = [{name: 'rechecks and revokes Life after real navigation', change: null},
    {name: 'drops a changed Life grant after real navigation', change: 'grant'},
    {name: 'drops a Life revoke if Auth ends the session during the fresh read', change: 'session'}] as const;
  for (const {name, change} of lifeOutcomes) test(name, async ({page, context}) => {
    const releaseRead = Promise.withResolvers<void>();
    let workerReading = false;
    let sessionActive = true;
    const fixture = await settingsOwnerFixture(page, {backgroundRevocation: {beforeRead(path) {
      if (path === 'life_grants') {
        workerReading = true;
        return releaseRead.promise;
      }
    }, sessionIsActive: () => sessionActive}});
    await context.route('**/left-settings.html', route => route.fulfill({contentType: 'text/html',
      body: '<main><h1>Left Settings</h1></main>'}));
    await openSettingsV8(page, '/settings?section=security&view=connections', 'day', true, {controlledClock: true});
    const revoke = page.getByRole('button', {name: 'Revoke Claude', exact: true});
    await expect(revoke).toBeEnabled();
    await pauseSettingsClock(page);
    await revoke.press('Enter');
    await expect(page.getByRole('button', {name: 'Undo', exact: true})).toBeVisible();
    expect(fixture.actions).toEqual([]);
    try {
      await page.goto('/left-settings.html');
      await expect(page.getByRole('heading', {name: 'Left Settings'})).toBeVisible();
      await expect.poll(() => workerReading).toBe(true);
      expect(fixture.actions).toEqual([]);
      if (change === 'grant') fixture.replaceLifeProposalGrant();
      if (change === 'session') sessionActive = false;
      const readFinished = context.waitForEvent('requestfinished', request =>
        !!request.serviceWorker() && new URL(request.url()).pathname.endsWith('/life_grants'));
      const authRejection = change === 'session' && context.waitForEvent('response', response =>
        !!response.request().serviceWorker() && new URL(response.url()).pathname.endsWith('/auth/v1/user') && response.status() === 401);
      releaseRead.resolve();
      await Promise.all([readFinished, authRejection]);
    } finally {
      releaseRead.resolve();
    }
    if (change) {
      await expect(context.waitForEvent('request', {predicate: request =>
        new URL(request.url()).pathname.endsWith('/rpc/life_security_connection'), timeout: 1_000})).rejects.toThrow(/Timeout/);
      expect(fixture.actions).toEqual([]);
      expect(fixture.state()).toBe('active');
    } else {
      await expect.poll(() => fixture.actions).toEqual(['revoke']);
      expect(fixture.state()).toBe('revoked');
    }
  });

  test('drops a background revoke when the initiating device signs out during the fresh read', async ({page, context}) => {
    const releaseRead = Promise.withResolvers<void>();
    let workerReading = false;
    const fixture = await settingsOwnerFixture(page, {backgroundRevocation: {beforeRead(path) {
      if (path === 'life_grants') {
        workerReading = true;
        return releaseRead.promise;
      }
    }}});
    await openSettingsV8(page, '/settings?section=security&view=connections', 'day', true, {controlledClock: true});
    const revoke = page.getByRole('button', {name: 'Revoke Claude', exact: true});
    await expect(revoke).toBeEnabled();
    await pauseSettingsClock(page);
    await revoke.press('Enter');
    await page.clock.runFor(5_000);
    try {
      await expect.poll(() => workerReading).toBe(true);
      await page.evaluate(() => {
        const key = 'sb-yemqnhnztlbyxmjxidis-auth-token';
        const oldValue = localStorage.getItem(key);
        localStorage.removeItem(key);
        window.dispatchEvent(new StorageEvent('storage', {key, oldValue, storageArea: localStorage}));
      });
      // Wait for the actual device-session observer to clear the shared marker.
      await expect.poll(() => page.evaluate(() => new Promise(resolve => {
        const opened = indexedDB.open('lemma-security-revocation');
        opened.onsuccess = () => {
          const request = opened.result.transaction('session').objectStore('session').get('current');
          request.onsuccess = () => {resolve(request.result === null); opened.result.close();};
        };
      }))).toBe(true);
      const readFinished = context.waitForEvent('requestfinished', request =>
        !!request.serviceWorker() && new URL(request.url()).pathname.endsWith('/life_grants'));
      releaseRead.resolve();
      await readFinished;
    } finally {
      releaseRead.resolve();
    }
    await expect(page.getByRole('main', {name: 'Sign in'})).toBeVisible();
    await expect(context.waitForEvent('request', {predicate: request =>
      new URL(request.url()).pathname.endsWith('/rpc/life_security_connection'), timeout: 1_000})).rejects.toThrow(/Timeout/);
    expect(fixture.actions).toEqual([]);
    expect(fixture.state()).toBe('active');
  });

  const revocations = [
    {name: 'Money chat', label: 'Revoke Money grant for Money chat', read: 'rpc/money_snapshot', result: 'money-revoke',
      route: '/settings?section=security&view=connections', options: {money: true}},
    {name: 'checkpoint Tutor', label: 'Revoke tutor grant for Implications', read: 'rpc/lemma_export_page', result: 'tutor-revoke',
      route: '/settings?section=security&view=connections', options: {tutor: true}},
    {name: 'site access', label: 'Revoke https://catalogue.example.invalid', read: 'rpc/life_site_access_list', result: 'site-revoke',
      route: '/settings?section=security&view=sites', options: {}},
  ];
  for (const grant of revocations) test(`rechecks and revokes ${grant.name} after real navigation`, async ({page, context}) => {
    const releaseRead = Promise.withResolvers<void>();
    let workerReading = false;
    const fixture = await settingsOwnerFixture(page, {...grant.options, backgroundRevocation: {beforeRead(path) {
      if (path === grant.read) {
        workerReading = true;
        return releaseRead.promise;
      }
    }}});
    await context.route('**/left-settings.html', route => route.fulfill({contentType: 'text/html',
      body: '<main><h1>Left Settings</h1></main>'}));
    await openSettingsV8(page, grant.route, 'day', true, {controlledClock: true});
    const revoke = page.getByRole('button', {name: grant.label, exact: true});
    await expect(revoke).toBeEnabled();
    await pauseSettingsClock(page);
    await revoke.press('Enter');
    await expect(page.getByRole('button', {name: 'Undo', exact: true})).toBeVisible();
    try {
      await page.goto('/left-settings.html');
      await expect(page.getByRole('heading', {name: 'Left Settings'})).toBeVisible();
      await expect.poll(() => workerReading).toBe(true);
      expect(fixture.actions).toEqual([]);
    } finally {
      releaseRead.resolve();
    }
    await expect.poll(() => fixture.actions).toEqual([grant.result]);
  });
});

test('OS-L56 scoped Tutor Revoke can be canceled and then revokes the selected grant', async ({page}) => {
  const fixture = await settingsOwnerFixture(page, {tutor: true});
  await openSettingsV8(page, '/settings?section=security&view=connections', 'day', true, {controlledClock: true});
  const row = page.getByRole('article').filter({has: page.getByRole('heading', {name: 'Implications', exact: true})});
  const revoke = row.getByRole('button', {name: 'Revoke tutor grant for Implications', exact: true});
  const undo = page.getByRole('button', {name: 'Undo', exact: true});
  await expect(revoke).toBeEnabled();
  await pauseSettingsClock(page);

  await revoke.press('Enter');
  await expect(row.getByRole('button', {name: 'Revoking tutor grant for Implications', exact: true})).toBeDisabled();
  await expect(undo).toBeVisible();
  expect(fixture.actions).toEqual([]);
  await undo.press('Enter');
  await page.clock.runFor(5_000);
  await expect(revoke).toBeEnabled();
  expect(fixture.actions).toEqual([]);
  expect(fixture.tutorActive()).toBe(true);

  await revoke.press('Enter');
  await expect(undo).toBeVisible();
  await page.clock.runFor(4_999);
  expect(fixture.actions).toEqual([]);
  await page.clock.runFor(1);
  await expect.poll(() => fixture.actions).toEqual(['tutor-revoke']);
  expect(fixture.tutorActive()).toBe(false);
  await page.clock.resume();
  await expect(row).toHaveCount(0);
  await expect(undo).toHaveCount(0);
});

test('OS-L56 archived Exam Tutor access is read-only and names where it is managed', async ({page}) => {
  const fixture = await settingsOwnerFixture(page, {archivedExamTutor: true});
  await openSettingsV8(page, '/settings?section=security&view=connections', 'day', true);
  const row = page.getByRole('article').filter({has: page.getByRole('heading', {name: 'Analysis mock exam', exact: true})});
  await expect(row).toContainText(/archived[\s\S]*Exam Tutor/i);
  await expect(row.getByRole('button', {name: 'Revoke tutor grant for Analysis mock exam', exact: true})).toBeDisabled();
  expect(fixture.actions).toEqual([]);
});

test('OS-L56 Security shows the Money expiry and can Undo or revoke the selected grant', async ({page}) => {
  const fixture = await settingsOwnerFixture(page, {money: true});
  await openSettingsV8(page, '/settings?section=security&view=connections', 'day', true, {controlledClock: true});
  const row = page.getByRole('article').filter({has: page.getByRole('heading', {name: 'Money chat', exact: true})});
  const revoke = row.getByRole('button', {name: 'Revoke Money grant for Money chat', exact: true});
  const undo = page.getByRole('button', {name: 'Undo', exact: true});
  await expect(row.locator('time')).toHaveAttribute('datetime', '2026-12-09T08:00:00Z');
  await expect(revoke).toBeEnabled();
  await pauseSettingsClock(page);

  await revoke.press('Enter');
  await expect(row.getByRole('button', {name: 'Revoking Money grant for Money chat', exact: true})).toBeDisabled();
  await expect(undo).toBeVisible();
  await undo.press('Enter');
  await page.clock.runFor(5_000);
  await expect(revoke).toBeEnabled();
  expect(fixture.actions).toEqual([]);
  expect(fixture.moneyActive()).toBe(true);

  await revoke.press('Enter');
  await expect(undo).toBeVisible();
  await page.clock.runFor(4_999);
  expect(fixture.actions).toEqual([]);
  await page.clock.runFor(1);
  await expect.poll(() => fixture.actions).toEqual(['money-revoke']);
  expect(fixture.moneyActive()).toBe(false);
  await page.clock.resume();
  await expect(row).toHaveCount(0);
});

test('OS-L56 website site access has the shared disclosure and only revocation', async ({page}) => {
  const fixture = await settingsOwnerFixture(page);
  await openSettingsV8(page, '/settings?section=security&view=sites', 'day', true, {controlledClock: true});
  const site = page.getByRole('region', {name: 'Site access'});
  for (const label of ['Can read', 'Can propose', 'Cannot', 'Expires', 'Revoke']) {
    await expect(site.locator('dt').filter({hasText: new RegExp(`^${label}$`)})).toBeVisible();
  }
  await expect(site.getByRole('button', {name: /^(Allow|Grant|Extend|Resume|Enable)/})).toHaveCount(0);
  const revoke = site.getByRole('button', {name: 'Revoke https://catalogue.example.invalid', exact: true});
  const undo = page.getByRole('button', {name: 'Undo', exact: true});
  await expect(revoke).toBeEnabled();
  await pauseSettingsClock(page);
  await revoke.press('Enter');
  await expect(site.getByText('Revoking…', {exact: true})).toBeVisible();
  await expect(undo).toBeVisible();
  expect(fixture.actions).toEqual([]);
  await undo.press('Enter');
  await page.clock.runFor(5_000);
  await expect(revoke).toBeEnabled();
  expect(fixture.actions).toEqual([]);

  await revoke.press('Enter');
  await expect(undo).toBeVisible();
  await page.clock.runFor(4_999);
  expect(fixture.actions).toEqual([]);
  await page.clock.runFor(1);
  await expect.poll(() => fixture.actions).toEqual(['site-revoke']);
  await page.clock.resume();
  await expect(site).toContainText('No sites have AI access.');
  await expect(undo).toHaveCount(0);
});

for (const exit of ['navigation', 'visibility change', 'pagehide'] as const) {
  test(`OS-L56 ${exit} commits a pending Life revocation early`, async ({page}) => {
    await page.setViewportSize({width: 1180, height: 820});
    const fixture = await settingsOwnerFixture(page);
    await openSettingsV8(page, '/settings?section=security&view=connections', 'day', true, {controlledClock: true});
    const revoke = page.getByRole('button', {name: 'Revoke Claude', exact: true});
    const undo = page.getByRole('button', {name: 'Undo', exact: true});
    await expect(revoke).toBeEnabled();
    await pauseSettingsClock(page);
    await revoke.press('Enter');
    await expect(undo).toBeVisible();
    expect(fixture.actions).toEqual([]);

    if (exit === 'navigation') {
      await page.getByRole('navigation', {name: 'Settings sections'}).getByRole('link', {name: /^Appearance/}).press('Enter');
      await expect(page).toHaveURL(/section=appearance/);
    } else if (exit === 'visibility change') {
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', {configurable: true, value: true});
        Object.defineProperty(document, 'visibilityState', {configurable: true, value: 'hidden'});
        document.dispatchEvent(new Event('visibilitychange'));
      });
    } else await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
    await expect.poll(() => fixture.actions).toEqual(['revoke']);
    expect(fixture.state()).toBe('revoked');
    await expect(undo).toHaveCount(0);
    await expect(page.getByRole('dialog', {name: 'Restore connection access?'})).toHaveCount(0);
  });
}

for (const managementVisible of [true, false]) test(`OS-L56 Revoke all ends Life, Tutor and Money access with management controls ${managementVisible ? 'visible' : 'hidden'}`, async ({page}) => {
  const fixture = await settingsOwnerFixture(page, {tutor: true, money: true});
  const label = 'Revoke all Life, Tutor and Money grants';
  const flags = managementVisible ? OS_L56_FLAGS : `${OS_L56_FLAGS},-life,-money,-moneyChat`;
  await openSettingsV8(page, '/settings?section=security&view=connections', 'day', true, {flags});
  await expect(page.getByRole('button', {name: 'Revoke tutor grant for Implications'})).toBeVisible();
  if (!managementVisible) {
    await expect(page.getByText('Life access is off on this device.')).toBeVisible();
    await expect(page.getByText('Money chat grants', {exact: true})).toHaveCount(0);
  }
  await page.getByRole('button', {name: label, exact: true}).click();
  const confirm = page.getByRole('dialog', {name: `${label}?`});
  await expect(confirm).toBeVisible();
  expect(fixture.actions).toEqual([]);
  expect(fixture.moneyActive()).toBe(true);
  await confirm.getByRole('button', {name: label, exact: true}).click();
  await expect.poll(() => [...fixture.actions].sort()).toEqual(['life-stop', 'money-revoke-all', 'tutor-revoke']);
  await expect(confirm).toHaveCount(0);
  expect(fixture.stopped()).toBe(true);
  expect(fixture.tutorActive()).toBe(false);
  expect(fixture.moneyActive()).toBe(false);
  if (managementVisible) await expect(page.getByRole('heading', {name: 'No active Life chat grants'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Revoke tutor grant for Implications'})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Undo', exact: true})).toHaveCount(0);
});

test('OS-L56 flag off keeps legacy Settings and its existing controls', async ({page}) => {
  await openSettingsV8(page, '/settings?section=appearance');
  await page.goto(`/lemma/?demo=1&flags=${OS_L56_FLAGS},-v8Look#/settings?section=appearance`);
  await expect(page.locator('#main-content')).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-v8', '');
  await expect(page.getByRole('searchbox', {name: 'Search settings'})).toHaveCount(0);
  await expect(page.getByRole('region', {name: 'Theme colours'})).toHaveCount(0);
  await expect(page.getByRole('switch', {name: 'High contrast'})).toHaveCount(0);
});

test('OS-L56 Connections alias follows Beta testing without a reload', async ({page}) => {
  await page.goto('/lemma/?demo=1&flags=v6Shell,v7Shell#/connections');
  const notFound = page.getByRole('heading', {name: 'Page not found'});
  await notFound.waitFor();
  const openedAt = await page.evaluate(() => performance.timeOrigin);
  const beta = page.getByRole('switch', {name: 'Beta testing', exact: true});

  await page.evaluate(() => {location.hash = '/settings?section=advanced';});
  await beta.waitFor();
  await expect(beta).not.toBeChecked();
  await beta.press('Space');
  await page.locator('html[data-v8=""]').waitFor();
  await page.evaluate(() => {location.hash = '/connections';});
  await page.waitForURL(/section=security&view=connections/);
  await page.getByRole('heading', {name: 'Active Life chat grants', exact: true}).waitFor();

  await page.evaluate(() => {location.hash = '/settings?section=advanced';});
  await beta.waitFor();
  await expect(beta).toBeChecked();
  await beta.press('Space');
  await page.locator('html:not([data-v8])').waitFor();
  await page.evaluate(() => {location.hash = '/connections';});
  await notFound.waitFor();
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(openedAt);
});
