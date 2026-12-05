import {expect, test} from '@playwright/test';
import {liveTutorFixtureResponse, prepareLiveTutor} from './helpers/live-tutor';

test('Life on Today reuses the live Home response and renders at most four rows', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  const {payload} = await prepareLiveTutor(page);
  const row = (kind: string, title: string, minutes: number | null = null) => ({id: kind, kind, title, detail: '', at: null, minutes});
  const life = {rows: [
    row('delivery', 'Notebook delivery'), row('seminar', 'Topology seminar'),
    row('mail', 'A library hold'), row('sleep', 'Last night’s sleep', 466),
  ]};
  payload['rpc/money_home_summary'] = {projects: [], resume: null, due: 0, pendingProposals: 0,
    life, money: {hidden: false, blurAmounts: true, asOf: new Date().toISOString()},
  };
  payload['rpc/life_today_day'] = {blocks: [], entries: [], active: null, topics: [], tasks: [], closed: false, lateDeadlines: 0};
  // Device command registration and the owner change feed are app-shell services.
  // Count all feature and settings API calls, including accidental new table reads.
  const shell = new Set(['rpc/register_app_device', 'rpc/device_commands_recoverable', 'rpc/changes_since']);
  const requests: string[] = [];
  await page.route('**/rest/v1/**', intercepted => {
    const request = intercepted.request();
    const resource = new URL(request.url()).pathname.split('/rest/v1/')[1];
    if (!shell.has(resource)) requests.push(resource);
    if (resource === 'rpc/register_app_device') return intercepted.fulfill({json: null});
    return intercepted.fulfill({json: liveTutorFixtureResponse(payload, resource, request.headers().accept)});
  });
  await page.route('**/functions/v1/**', intercepted => {
    requests.push(new URL(intercepted.request().url()).pathname);
    return intercepted.fulfill({json: {}});
  });
  await page.goto('/lemma/?demo=0&flags=life,money,-examMode#/');
  const card = page.getByRole('region', {name: 'Life', exact: true});
  await expect(card).toBeVisible();
  await expect(card.getByText('Notebook delivery')).toBeVisible();
  await expect(card.getByRole('list', {name: 'Life highlights'}).getByRole('listitem')).toHaveCount(4);
  await expect(card.getByRole('link', {name: 'Money', exact: true})).toHaveCount(1);
  await expect(page.getByRole('region', {name: 'Money', exact: true})).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  expect(requests).toEqual(expect.arrayContaining(['rpc/money_home_summary', 'rpc/life_today_day']));
  expect(requests, 'Today and shared workspace data requests').toHaveLength(3);
  expect(await page.locator('*').count()).toBeLessThanOrEqual(1500);
});

test('Today shows four Life highlights without Money and can hide the card', async ({page}) => {
  await page.goto('/lemma/?demo=1&flags=life,-money#/');
  const card = page.getByRole('region', {name: 'Life', exact: true});
  await expect(card.getByRole('list', {name: 'Life highlights'}).getByRole('listitem')).toHaveCount(4);
  await expect(card.getByText('Last night’s sleep')).toBeVisible();
  await page.goto('/lemma/?demo=1&flags=life,-money#/settings?section=appearance');
  await page.getByRole('switch', {name: 'Hide Life on Today'}).click();
  await page.goto('/lemma/?demo=1&flags=life,-money#/');
  await expect(page.getByRole('main', {name: 'Today'}).getByRole('heading', {level: 1})).toBeVisible();
  await expect(card).toHaveCount(0);
  await page.goto('/lemma/?demo=1&flags=-life,money#/');
  await expect(page.getByRole('region', {name: 'Money', exact: true})).toBeVisible();
  await expect(card).toHaveCount(0);
});
