import {expect, test} from '@playwright/test';
import {LIFE_NOW, lifeRoute, openLifeV8} from './helpers/life-v8';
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

test('live flag-off Today keeps its regular delivery even with a stored follow', async ({page}) => {
  const {payload, projectId} = await prepareLiveTutor(page, true, {id: '99999999-9999-4999-8999-999999999999'});
  const configuredDevice = {id: '88888888-8888-4888-8888-888888888888'};
  const ordinary = {id: 'ordinary', kind: 'delivery', title: 'Newer ordinary delivery', detail: 'On the way', at: null, minutes: null};
  const followed = {id: 'followed', kind: 'delivery', title: 'Notebook delivery', detail: 'Following delivery', at: null, minutes: null};
  const workspace = {day: '2026-12-08', zone: 'UTC', blocks: [], entries: [], tasks: [], topics: [], active: null,
    closed: false, lateDeadlines: 0, planReleased: false, weekdaysConfigured: true, reviewOpen: false, reviewProjects: [], subjects: [],
    checkpointSources: {checkpoints: [], cpConcepts: [], prereqs: []}};
  const project = {id: projectId, slug: 'logic', title: 'Logic', goal: 'Study implications', status: 'active', style: 'socratic',
    done: 0, total: 1, subject: {name: 'Logic', glyph: '∫', hue: 'amber'}, current: null};
  const home = {projects: [project], resume: null, due: 0, pendingProposals: 0, todayWorkspace: workspace,
    life: {rows: [ordinary], followed_delivery: followed}};
  payload['rpc/life_workspace_home'] = home;
  payload['rpc/life_workspace_boot'] = {home, settings: payload['rpc/bootstrap'], device: configuredDevice, commands: [], checkpoint: 0};
  const readHome = page.waitForResponse(response => /\/rpc\/life_workspace_(boot|home)$/.test(response.url()));
  await page.route('**/rest/v1/**', route => {
    const request = route.request();
    const resource = new URL(request.url()).pathname.split('/rest/v1/')[1];
    return route.fulfill({json: liveTutorFixtureResponse(payload, resource, request.headers().accept)});
  });
  await page.goto('/lemma/?demo=0&flags=v7Shell,v6Shell,life,-money,-v8Look#/');
  expect((await readHome).ok()).toBe(true);
  const card = page.getByRole('region', {name: 'Life', exact: true});
  await expect(card.getByText('Newer ordinary delivery')).toBeVisible();
  await expect(card.getByText('Notebook delivery')).toHaveCount(0);
});
