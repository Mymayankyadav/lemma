import {expect, test, type Page} from '@playwright/test';
import type {SiteAccessEntry, SiteAccessRevokeInput} from '../../src/contracts';
import {liveTutorFixtureResponse, prepareLiveTutor} from './helpers/live-tutor';

const settings = '/lemma/?demo=0&flags=v7Shell,v6Shell,life#/settings';
const installed: SiteAccessEntry = {
  origin: 'https://catalogue.invalid', source: 'installed', level: 'transaction', duration: 'installed',
  since: '2026-12-04T12:00:00Z', grant_id: null, status: 'active',
};
const granted: SiteAccessEntry = {
  origin: 'https://reading.invalid:8443', source: 'granted', level: 'read-only', duration: 'session',
  since: '2026-12-06T15:00:00Z', grant_id: 'reading-grant', status: 'active',
};

async function siteAccessApi(page: Page) {
  const {owner, payload} = await prepareLiveTutor(page);
  let sites = [installed, granted];
  const commands: SiteAccessRevokeInput[] = [];
  await page.route('**/rest/v1/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.split('/rest/v1/')[1];
    if (path === 'rpc/life_security_overview') return route.fulfill({json: {stopped: false, sessions: [], connections: [], phones: []}});
    if (path === 'rpc/life_site_rules_snapshot') return route.fulfill({json: {
      revision: 'rule-fixture', defaultsRevision: null, sessionId: null, sessionRevision: null, targets: [],
    }});
    if (path === 'rpc/life_site_access_list') {
      expect(request.postDataJSON()).toEqual({p_expected_owner: owner});
      return route.fulfill({json: {sites}});
    }
    if (path === 'rpc/life_site_access_revoke') {
      const args = request.postDataJSON();
      expect(args.p_expected_owner).toBe(owner);
      const command: SiteAccessRevokeInput = {target: args.p_target, revoked_from: args.p_from};
      commands.push(command);
      const {target} = command;
      sites = sites.map(site => (target.kind === 'grant' ? site.grant_id === target.grant_id : site.origin === target.origin) ?
        {...site, status: 'revoking'} : site);
      return route.fulfill({json: {operation_id: '90000000-0000-4000-8000-000000000007', status: 'revoking'}});
    }
    return route.fulfill({json: liveTutorFixtureResponse(payload, path, request.headers().accept)});
  });
  return {commands, acknowledge(origin: string) {sites = sites.filter(site => site.origin !== origin);}};
}

async function openSiteAccess(page: Page) {
  await page.goto(settings);
  await page.getByRole('link', {name: /Connections and security/}).click();
  await page.getByRole('link', {name: 'Site rules', exact: true}).click();
  await page.getByRole('button', {name: 'Site access', exact: true}).click();
  return page.getByRole('region', {name: 'Site access', exact: true});
}

test('web lists installed and granted sites and keeps a revoke pending across reload', async ({page}) => {
  const {commands, acknowledge} = await siteAccessApi(page);
  const access = await openSiteAccess(page);
  const installedRow = access.getByRole('listitem').filter({hasText: installed.origin});
  const grantRow = access.getByRole('listitem').filter({hasText: granted.origin});
  await expect(installedRow).toContainText('installed');
  await expect(installedRow).toContainText('Transactions · While installed');
  await expect(installedRow.locator('time')).toHaveAttribute('datetime', installed.since);
  await expect(grantRow).toContainText('granted');
  await expect(grantRow).toContainText('Read only · This session');
  await expect(grantRow).toContainText('Grant ID ' + granted.grant_id);
  await expect(grantRow.locator('time')).toHaveAttribute('datetime', granted.since);
  await expect(access.getByRole('button')).toHaveCount(2);

  const revoke = grantRow.getByRole('button', {name: 'Revoke ' + granted.origin});
  const confirm = page.getByRole('dialog', {name: 'Revoke site access'});
  await revoke.click();
  await expect(confirm).toContainText(granted.origin);
  await confirm.getByRole('button', {name: 'Cancel'}).click();
  await expect(confirm).toHaveCount(0);
  expect(commands).toHaveLength(0);

  await revoke.click();
  await confirm.getByRole('button', {name: 'Confirm revoke'}).click();
  await expect(grantRow.getByRole('status')).toHaveText('Revoking…');
  expect(commands).toEqual([{target: {kind: 'grant', grant_id: granted.grant_id}, revoked_from: 'web'}]);

  await page.reload();
  await page.getByRole('button', {name: 'Site access', exact: true}).click();
  await expect(grantRow.getByRole('status')).toHaveText('Revoking…');
  await expect(revoke).toHaveCount(0);
  acknowledge(granted.origin);
  await expect(grantRow).toHaveCount(0, {timeout: 10_000});
  await expect(installedRow).toBeVisible();
  expect(commands).toHaveLength(1);
});

test.describe('iPad', () => {
  test.use({userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15', viewport: {width: 1024, height: 1366}});

  test('an installed origin is confirmed and sent with iPad provenance', async ({page}) => {
    const {commands} = await siteAccessApi(page);
    const access = await openSiteAccess(page);
    await access.getByRole('button', {name: 'Revoke ' + installed.origin}).click();
    expect(commands).toHaveLength(0);
    await page.getByRole('dialog', {name: 'Revoke site access'}).getByRole('button', {name: 'Confirm revoke'}).click();
    await expect(access.getByRole('listitem').filter({hasText: installed.origin}).getByRole('status')).toHaveText('Revoking…');
    expect(commands).toEqual([{target: {kind: 'installed', origin: installed.origin}, revoked_from: 'ipad'}]);
  });
});
