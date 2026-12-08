import {expect, test, type Page} from '@playwright/test';
import {LIFE_NOW, lifeRoute, liveLifeMail, openLifeV8} from './helpers/life-v8';
import {liveTutorFixtureResponse, prepareLiveTutor} from './helpers/live-tutor';

test.use({viewport: {width: 390, height: 844}, timezoneId: 'UTC', reducedMotion: 'reduce'});

test('follow and unfollow an indexed delivery on Today', async ({page}) => {
  await page.clock.setFixedTime(LIFE_NOW);
  const detail = '/life/mail?message=delivery';
  await openLifeV8(page, detail);
  const toggle = page.getByRole('switch', {name: 'Add to Today until delivered', exact: true});
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();

  await page.goto(lifeRoute('/', false, '-money'));
  const card = page.getByRole('region', {name: 'Life', exact: true});
  const followed = card.getByRole('listitem').filter({hasText: 'Notebook delivery'});
  await expect(followed).toContainText('Following delivery');

  await page.goto(lifeRoute('/', false, '-money,-v8Look'));
  await expect(followed).toContainText('On the way');
  await expect(card.getByText('Following delivery')).toHaveCount(0);

  await page.goto(lifeRoute(detail));
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();

  await page.goto(lifeRoute('/', false, '-money'));
  await expect(followed).toContainText('On the way');
  await expect(card.getByText('Following delivery')).toHaveCount(0);
});

const deliveryMail = {...liveLifeMail, subject: 'Notebook delivery', sender: 'Order desk', source_label: 'Gmail', source_kind: 'gmail',
  snippet: 'Your notebook has shipped.', unread: false, mail_kind: 'delivery', activity_kind: 'delivery',
  activity_title: 'Notebook delivery', activity_summary: 'On the way', schedule_precision: 'unknown', schedule_date: null, external_url: null};

async function mockDeliveryWorkspace(page: Page, following = false) {
  const {payload, projectId} = await prepareLiveTutor(page, true, {id: '99999999-9999-4999-8999-999999999999'});
  const device = {id: '88888888-8888-4888-8888-888888888888'};
  const ordinary = {id: 'ordinary', kind: 'delivery', title: 'Newer ordinary delivery', detail: 'On the way', at: null, minutes: null};
  const followed = {id: deliveryMail.activity_id, kind: 'delivery', title: deliveryMail.subject, detail: 'Following delivery', at: null, minutes: null};
  const sleep = {id: 'sleep', kind: 'sleep', title: 'Last night’s sleep', detail: '', at: null, minutes: 466};
  const workspace = {day: '2026-12-08', zone: 'UTC', blocks: [], entries: [], tasks: [], topics: [], active: null,
    closed: false, lateDeadlines: 0, planReleased: false, weekdaysConfigured: true, reviewOpen: false, reviewProjects: [], subjects: [],
    checkpointSources: {checkpoints: [], cpConcepts: [], prereqs: []}};
  const project = {id: projectId, slug: 'logic', title: 'Logic', goal: 'Study implications', status: 'active', style: 'socratic',
    done: 0, total: 1, subject: {name: 'Logic', glyph: '∫', hue: 'amber'}, current: null};
  const standardHome = {projects: [project], resume: null, due: 0, pendingProposals: 0};
  const home = () => ({...standardHome, todayWorkspace: workspace,
    life: {rows: [ordinary, sleep], ...(following && {followed_delivery: followed})}});
  payload['rpc/home_summary'] = standardHome;
  payload['rpc/exam_home_summary'] = standardHome;
  payload['rpc/register_app_device'] = device;
  payload['rpc/device_commands_recoverable'] = [];
  payload['rpc/changes_since'] = {changes: [], nextCursor: 0, reset: false};
  payload.life_mail_triage_v = [deliveryMail];
  await page.route('**/rest/v1/**', route => {
    const request = route.request();
    const resource = new URL(request.url()).pathname.split('/rest/v1/')[1];
    if (resource === 'rpc/life_workspace_home') return route.fulfill({json: home()});
    if (resource === 'rpc/life_workspace_boot') {
      return route.fulfill({json: {home: home(), settings: payload['rpc/bootstrap'], device, commands: [], checkpoint: 0}});
    }
    if (resource === 'rpc/life_today_delivery_pin') return route.fulfill({json: following});
    if (resource === 'rpc/life_set_today_delivery_pin') {
      following = request.postDataJSON().p_enabled;
      return route.fulfill({json: following});
    }
    return route.fulfill({json: liveTutorFixtureResponse(payload, resource, request.headers().accept)});
  });
  return {deliver: () => {following = false;}};
}

test('live Mail follows a delivery on v8 Today until the workspace reports it delivered', async ({page}) => {
  await page.clock.install({time: LIFE_NOW});
  const {deliver} = await mockDeliveryWorkspace(page);
  await page.goto(lifeRoute(`/life/mail?message=${deliveryMail.id}`, true, '-money'));
  const toggle = page.getByRole('switch', {name: 'Add to Today until delivered', exact: true});
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
  const pin = page.waitForRequest(request => request.url().endsWith('/rpc/life_set_today_delivery_pin'));
  await toggle.click();
  expect((await pin).postDataJSON()).toEqual({p_kind: 'mail', p_id: deliveryMail.id, p_enabled: true});
  await expect(toggle).toBeChecked();

  const readHome = () => page.waitForResponse(response => response.url().endsWith('/rpc/life_workspace_home'));
  const initialHome = readHome();
  await page.getByRole('navigation', {name: 'Main navigation'}).getByRole('link', {name: 'Today', exact: true}).click();
  expect((await initialHome).ok()).toBe(true);
  const highlights = page.getByRole('list', {name: 'Life highlights'});
  await expect(highlights.getByRole('listitem').first()).toContainText('Following delivery');
  await expect(highlights.getByText(deliveryMail.subject)).toBeVisible();
  await expect(highlights.getByText('Newer ordinary delivery')).toHaveCount(0);
  await expect(highlights.getByText('Last night’s sleep')).toBeVisible();

  deliver();
  const refreshedHome = readHome();
  await page.clock.fastForward(30_100);
  expect((await refreshedHome).ok()).toBe(true);
  await expect(highlights.getByText('Newer ordinary delivery')).toBeVisible();
  await expect(highlights.getByText(deliveryMail.subject)).toHaveCount(0);
});

test('live flag-off Today keeps its regular delivery even with a stored follow', async ({page}) => {
  await mockDeliveryWorkspace(page, true);
  const readHome = page.waitForResponse(response => /\/rpc\/life_workspace_(boot|home)$/.test(response.url()));
  await page.goto('/lemma/?demo=0&flags=v7Shell,v6Shell,life,-money,-v8Look#/');
  expect((await readHome).ok()).toBe(true);
  const card = page.getByRole('region', {name: 'Life', exact: true});
  await expect(card.getByText('Newer ordinary delivery')).toBeVisible();
  await expect(card.getByText('Notebook delivery')).toHaveCount(0);
});
