import {expect, test} from '@playwright/test';
import {setBetaTesting} from './helpers/beta';
import {liveTutorFixtureResponse, prepareLiveTutor} from './helpers/live-tutor';

for (const boot of ['direct', 'returning', 'timezone-change', 'navigate', 'non-beta', 'civil-date'] as const) {
test.describe(`Life Today ${boot}`, () => {
test.use({timezoneId: boot === 'timezone-change' ? 'Asia/Kolkata' : boot === 'civil-date' ? 'Pacific/Honolulu' : 'UTC'});
test('live Today stays within the complete request budget', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  if (boot !== 'non-beta') await setBetaTesting(page);
  const {payload, projectId, cpId} = await prepareLiveTutor(page, true,
    boot === 'returning' || boot === 'timezone-change' || boot === 'civil-date' ? {id: '99999999-9999-4999-8999-999999999999',
      setupZone: boot === 'returning' ? undefined : 'UTC'} : undefined);
  const browserZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const savedSettings = payload['rpc/bootstrap'] as Record<string, unknown>;
  const reading = new Date(Date.now() - 86_400_000);
  reading.setUTCHours(boot === 'timezone-change' ? 5 : boot === 'civil-date' ? 20 : 11, boot === 'timezone-change' ? 30 : 0, 0, 0);
  const day = reading.toISOString().slice(0, 10);
  await page.clock.install({time: reading});
  const row = (kind: string, title: string, minutes: number | null = null) => ({id: kind, kind, title, detail: '', at: null, minutes});
  const life = {rows: [
    row('delivery', 'Notebook delivery'), row('seminar', 'Topology seminar'),
    row('mail', 'A library hold'), row('sleep', 'Last night’s sleep', 466),
  ]};
  if (boot === 'civil-date') Object.assign(life.rows[1], {
    at: day + 'T09:00:00Z', schedule_precision: 'date', schedule_date: day,
  });
  const project = {id: projectId, slug: 'logic', title: 'Logic', goal: 'Study implications',
    status: 'active', style: 'socratic', done: 0, total: 1, subject: {name: 'Logic', glyph: '∫', hue: 'amber'},
    current: {code: 'CP1', title: 'Implications', step: 0, stepsTotal: 1}};
  const checkpoint = {id: cpId, code: 'CP1', title: 'Implications', project_id: projectId, position: 1,
    status: 'in_progress', plan_state: 'active', current_step_text: 'Prove the converse'};
  const workspace = {day, zone: browserZone, blocks: [] as Record<string, unknown>[], entries: [], active: null, topics: [], tasks: [], closed: false,
    lateDeadlines: 0, planReleased: true, weekdaysConfigured: true, reviewOpen: false, reviewProjects: Array(4).fill('logic'), subjects: [],
    checkpointSources: {checkpoints: [checkpoint], cpConcepts: [], prereqs: []}};
  payload['rpc/life_workspace_home'] = {projects: [project], resume: null, due: 4, pendingProposals: 0,
    life, money: {hidden: false, blurAmounts: true, asOf: new Date().toISOString()}, exam: {sittings: []},
    todayWorkspace: workspace,
  };
  const device = {id: '88888888-8888-4888-8888-888888888888'};
  payload['rpc/life_workspace_boot'] = {home: payload['rpc/life_workspace_home'],
    settings: payload['rpc/bootstrap'], device, commands: [], checkpoint: 120};
  payload['rpc/register_app_device'] = device;
  payload['rpc/device_commands_recoverable'] = [];
  payload['rpc/changes_since'] = {changes: [], nextCursor: 120, reset: false};
  // Match the stress auditor: every REST and Edge call counts, including the
  // device and change-feed services. Successful registration is a real device.
  const requests: string[] = [];
  let measuring = boot !== 'navigate';
  await page.route('**/rest/v1/**', intercepted => {
    const request = intercepted.request();
    const resource = new URL(request.url()).pathname.split('/rest/v1/')[1];
    if (measuring) requests.push(resource);
    if (resource === 'rpc/life_workspace_setup') {
      savedSettings.time_zone = request.postDataJSON().p_zone;
      return intercepted.fulfill({json: savedSettings});
    }
    if (resource === 'rpc/life_workspace_boot' && (boot === 'timezone-change' || boot === 'civil-date')) {
      expect(savedSettings.time_zone, 'The boot snapshot waits for account time-zone setup').toBe(browserZone);
    }
    if (resource === 'settings' && request.method() === 'PATCH') Object.assign(savedSettings, request.postDataJSON());
    if (resource === 'rpc/device_command_report') {
      payload['rpc/device_commands_recoverable'] = [];
      return intercepted.fulfill({json: {accepted: true, status: 'applied'}});
    }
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
  await page.goto('/lemma/?demo=0&flags=v7Shell,v6Shell,life,money#' + (boot === 'navigate' ? '/life' : '/'));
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
  if (boot === 'non-beta') {
    const needs = page.getByRole('region', {name: 'Needs you', exact: true});
    await expect(needs.getByText('4 cards due')).toBeVisible();
    await expect(needs.getByText('about 2 min')).toBeVisible();
    expect(requests.some(resource => /insight/.test(resource))).toBe(false);
  } else {
    await expect(page.getByRole('region', {name: 'Your next step'}).getByText('Prove the converse')).toBeVisible();
    expect(requests).toContain('/functions/v1/mcp/agenda');
  }
  expect(requests).toEqual(expect.arrayContaining([
    boot === 'navigate' ? 'rpc/life_workspace_home' : 'rpc/life_workspace_boot',
  ]));
  expect(requests.length, 'All REST and Edge requests while entering Today').toBeLessThanOrEqual(3);
  if (boot === 'direct' || boot === 'timezone-change' || boot === 'non-beta' || boot === 'civil-date') expect(requests).toContain('rpc/life_workspace_setup');
  if (boot === 'timezone-change' || boot === 'civil-date') expect(savedSettings.time_zone).toBe(browserZone);
  expect(await page.locator('*').count()).toBeLessThanOrEqual(1500);
  measuring = false;
  if (boot === 'civil-date') await test.step('The announced date survives travel and reaches the calendar draft', async () => {
    await card.getByRole('button', {name: 'Add Topology seminar to calendar', exact: true}).click();
    await expect(page.getByRole('dialog', {name: 'Choose date and time'}).getByText('Date found · ' + day)).toBeVisible();
  });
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
  if (boot === 'direct') await test.step('Normal command and journal polling continues after the initial snapshot', async () => {
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    payload['rpc/device_commands_recoverable'] = [{id, kind: 'open', payload: {screen: 'today'},
      expires_at: new Date(reading.getTime() + 3_600_000).toISOString()}];
    payload['rpc/device_command_claim'] = {accepted: true, status: 'delivered'};
    const claim = page.waitForRequest(request => request.url().endsWith('/rpc/device_command_claim'));
    const report = page.waitForRequest(request => request.url().endsWith('/rpc/device_command_report'));
    const changes = page.waitForRequest(request => request.url().endsWith('/rpc/changes_since'));
    await page.clock.fastForward(15_000);
    expect((await claim).postDataJSON()).toMatchObject({p_id: id, p_claim: expect.any(String)});
    expect((await report).postDataJSON()).toMatchObject({p_id: id, p_stage: 'applied'});
    expect((await changes).postDataJSON()).toMatchObject({p_cursor: 120});
  });
});
});
}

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
  // Exercise Life alongside the v7 first-run checklist.
  await page.goto('/lemma/?demo=first-use&flags=v7Shell,v6Shell,life,lifeBriefing,-v8Look#/');
  await expect(page.getByRole('heading', {name: 'Welcome to Lemma', level: 1})).toBeVisible();
  await expect(page.getByRole('region', {name: 'Life', exact: true}).getByText('Notebook delivery')).toBeVisible();
  await page.getByRole('button', {name: 'Morning brief'}).click();
  await expect(page.getByRole('dialog', {name: 'Morning brief'}).getByRole('heading', {name: 'Study progress'})).toBeVisible();
});
