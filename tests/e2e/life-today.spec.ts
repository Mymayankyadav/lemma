import {expect, test} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';
import {liveTutorFixtureResponse, prepareLiveTutor} from './helpers/live-tutor';

for (const boot of ['direct', 'navigate'] as const) test(`live Beta Today reuses its compact response (${boot})`, async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await setBetaTesting(page);
  const {payload, projectId, cpId} = await prepareLiveTutor(page);
  const reading = new Date(Date.now() - 86_400_000);
  reading.setUTCHours(11, 0, 0, 0);
  const day = reading.toISOString().slice(0, 10);
  await page.clock.setFixedTime(reading);
  const row = (kind: string, title: string, minutes: number | null = null) => ({id: kind, kind, title, detail: '', at: null, minutes});
  const life = {rows: [
    row('delivery', 'Notebook delivery'), row('seminar', 'Topology seminar'),
    row('mail', 'A library hold'), row('sleep', 'Last night’s sleep', 466),
  ]};
  const project = {id: projectId, slug: 'logic', title: 'Logic', goal: 'Study implications',
    status: 'active', style: 'socratic', done: 0, total: 1, subject: {name: 'Logic', glyph: '∫', hue: 'amber'},
    current: {code: 'CP1', title: 'Implications', step: 0, stepsTotal: 1}};
  const checkpoint = {id: cpId, code: 'CP1', title: 'Implications', project_id: projectId, position: 1,
    status: 'in_progress', plan_state: 'active', current_step_text: 'Prove the converse'};
  const workspace = {day, zone: 'UTC', blocks: [] as Record<string, unknown>[], entries: [], active: null, topics: [], tasks: [], closed: false,
    lateDeadlines: 0, planReleased: true, weekdaysConfigured: true, reviewOpen: false, reviewProjects: Array(4).fill('logic'), subjects: [],
    checkpointSources: {checkpoints: [checkpoint], cpConcepts: [], prereqs: []}};
  payload['rpc/life_workspace_home'] = {projects: [project], resume: null, due: 4, pendingProposals: 0,
    life, money: {hidden: false, blurAmounts: true, asOf: new Date().toISOString()}, exam: {sittings: []},
    todayWorkspace: workspace,
  };
  // Device command registration and the owner change feed are app-shell services.
  // Count all feature and settings API calls, including accidental new table reads.
  const shell = new Set(['rpc/register_app_device', 'rpc/device_commands_recoverable', 'rpc/changes_since']);
  const requests: string[] = [];
  let measuring = boot === 'direct';
  await page.route('**/rest/v1/**', intercepted => {
    const request = intercepted.request();
    const resource = new URL(request.url()).pathname.split('/rest/v1/')[1];
    if (measuring && (boot === 'navigate' || !shell.has(resource))) requests.push(resource);
    if (resource === 'rpc/register_app_device') return intercepted.fulfill({json: null});
    if (resource === 'rpc/study_command') {
      const {p} = request.postDataJSON();
      expect(p.resource).toBe('calendar_blocks');
      const id = '77777777-7777-4777-8777-777777777777';
      workspace.blocks = p.operation === 'create' ? [{...p.patch, id, version: 1, status: 'planned'}] : [];
      payload.calendar_blocks = workspace.blocks;
      return intercepted.fulfill({json: {status: 'ok', changed: [{id}]}});
    }
    return intercepted.fulfill({json: liveTutorFixtureResponse(payload, resource, request.headers().accept)});
  });
  await page.route('**/functions/v1/**', intercepted => {
    const endpoint = new URL(intercepted.request().url()).pathname;
    if (measuring) requests.push(endpoint);
    return intercepted.fulfill({json: endpoint.endsWith('/mcp/agenda') ? {
      released: true,
      agenda: {label: 'Prove the converse', decision: {
        outcome: {kind: 'action', taskId: projectId + '/teach:' + cpId, start: 660, end: 690},
        reason: 'The next proof step fits the available time.',
      }},
    } : {}});
  });
  await page.goto('/lemma/?demo=0&flags=v7Shell,v6Shell,life,money#' + (boot === 'direct' ? '/' : '/life'));
  if (boot === 'navigate') {
    await expect(page.getByRole('heading', {name: 'Life · Activity', level: 1})).toBeVisible();
    await page.waitForLoadState('networkidle');
    measuring = true;
    await page.getByRole('navigation', {name: 'Main navigation'}).getByRole('link', {name: 'Today', exact: true}).click();
  }
  const card = page.getByRole('region', {name: 'Life', exact: true});
  await expect(card).toBeVisible();
  await expect(card.getByText('Notebook delivery')).toBeVisible();
  await expect(card.getByRole('list', {name: 'Life highlights'}).getByRole('listitem')).toHaveCount(4);
  await expect(card.getByRole('link', {name: 'Money', exact: true})).toHaveCount(1);
  await expect(page.getByRole('region', {name: 'Money', exact: true})).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('region', {name: 'Your next step'}).getByText('Prove the converse')).toBeVisible();
  expect(requests).toEqual(expect.arrayContaining(['rpc/life_workspace_home', '/functions/v1/mcp/agenda']));
  if (boot === 'direct') expect(requests, 'Today and shared workspace feature requests').toHaveLength(3);
  else expect(requests.length, 'All REST and Edge requests while entering Today').toBeLessThanOrEqual(3);
  expect(await page.locator('*').count()).toBeLessThanOrEqual(1500);
  if (boot === 'direct') await test.step('Capture save and undo refresh the Today calendar', async () => {
    const ruler = page.getByRole('region', {name: 'Today', exact: true});
    await expect(ruler.getByText('Nothing else planned today')).toHaveCount(1);
    await page.getByRole('button', {name: 'Capture', exact: true}).click();
    await page.getByRole('menuitem', {name: 'Time block', exact: true}).click();
    const capture = page.getByRole('dialog', {name: 'New time block', exact: true});
    await capture.getByRole('textbox', {name: 'What do you want to add?'}).fill('Read Euclid today 1pm 30m');
    await capture.getByRole('button', {name: 'Add block', exact: true}).click();
    await expect(ruler.getByText(/Next at .*Read Euclid/)).toHaveCount(1);
    await page.getByRole('button', {name: 'Undo', exact: true}).click();
    await expect(ruler.getByText('Nothing else planned today')).toHaveCount(1);
  });
});

test('Today shows four Life highlights without Money and can hide the card', async ({page}) => {
  await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,life,-money#/');
  const card = page.getByRole('region', {name: 'Life', exact: true});
  await expect(card.getByRole('list', {name: 'Life highlights'}).getByRole('listitem')).toHaveCount(4);
  await expect(card.getByText('Last night’s sleep')).toBeVisible();
  await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,life,-money#/settings?section=appearance');
  await page.getByRole('switch', {name: 'Hide Life on Today'}).click();
  await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,life,-money#/');
  await expect(page.getByRole('main', {name: 'Today'}).getByRole('heading', {level: 1})).toBeVisible();
  await expect(card).toHaveCount(0);
  await page.goto('/lemma/?demo=1&flags=v7Shell,v6Shell,-life,money#/');
  await expect(page.getByRole('region', {name: 'Money', exact: true})).toBeVisible();
  await expect(card).toHaveCount(0);
});

test('a Beta workspace with no study path still shows the Life card and Morning brief', async ({page}) => {
  await setBetaTesting(page);
  await page.goto('/lemma/?demo=first-use&flags=v7Shell,v6Shell,life,lifeBriefing#/');
  await expect(page.getByRole('heading', {name: 'Welcome to Lemma', level: 1})).toBeVisible();
  await expect(page.getByRole('region', {name: 'Life', exact: true}).getByText('Notebook delivery')).toBeVisible();
  await page.getByRole('button', {name: 'Morning brief'}).click();
  await expect(page.getByRole('dialog', {name: 'Morning brief'}).getByRole('heading', {name: 'Study progress'})).toBeVisible();
});
