import {expect, test, type Page} from '@playwright/test';
import type {PlanRevision} from '../../../src/contracts';
import {moneyId} from '../../../src/data/money/persona';
import {packageDigest} from '../../../src/data/widgets/package';
import {moneyScreenFixture} from '../../fixtures/os-f6-money';
import {liveTutorFixtureResponse, prepareLiveTutor} from '../helpers/live-tutor';

// OS-L104: journeys that cross the bar, a file and its destination. Synthetic owner, synthetic amounts.
test.use({serviceWorkers: 'block'});
const wave = ['actionBar', 'fileIntake', 'moneyWorkspace', 'moneyTerms', 'moneyEvidence', 'actionBarAgents', 'moneyWidgetProposals'];
const base = 'v7Shell,v6Shell,v8Look,v12Look,universalSearch,life,money,moneySupplies,habitGoals,customViews,workflows,driveTasks,';
const on = base + wave.filter(flag => flag !== 'actionBarAgents').join(), off = base + wave.map(flag => '-' + flag).join();
const later = '2099-04-01T09:00:00Z';

type Call = {body: Record<string, unknown>; method: string; url: URL};
type Reply = (call: Call) => unknown;
const lost = Symbol('lost reply');

/** One signed-in session. A handler answers for the server and keeps its state; everything else stays empty. */
async function live(page: Page, handlers: Record<string, Reply>, prepare?: (payload: Record<string, unknown>) => void) {
  const {payload} = await prepareLiveTutor(page, true, {id: '11111111-7777-4888-8666-888888888888'});
  payload['rpc/changes_since'] = {changes: [], nextCursor: 0, reset: false};
  prepare?.(payload);
  const calls: string[] = [];
  await page.route('**/rest/v1/**', async route => {
    // A routed reply would still arrive while the browser is offline.
    if (!await page.evaluate(() => navigator.onLine).catch(() => true)) return route.abort();
    const request = route.request(), url = new URL(request.url());
    const resource = url.pathname.split('/rest/v1/')[1];
    calls.push(resource);
    const handler = handlers[request.method() + ' ' + resource] ?? handlers[resource];
    if (!handler) return route.fulfill({json: liveTutorFixtureResponse(payload, resource, request.headers().accept)});
    const answer = handler({body: request.postDataJSON() ?? {}, method: request.method(), url});
    return answer === lost ? route.abort() : route.fulfill({json: answer ?? null});
  });
  await page.route('**/storage/v1/**', route => {
    calls.push('storage ' + route.request().method());
    return route.fulfill({json: {Id: 'stored', Key: 'stored'}});
  });
  return calls;
}
const bar = async (page: Page) => {
  await page.getByRole('button', {name: /^Search/}).first().click();
  return page.getByRole('combobox', {name: 'Search'});
};
const attach = (page: Page, files: {name: string; mimeType: string; buffer: Buffer}[]) =>
  page.locator('input[aria-label="Choose attachments"]').setInputFiles(files);
const send = async (page: Page, target: RegExp) => {
  await page.getByRole('button', {name: 'Use files in…'}).click();
  await page.getByRole('dialog', {name: 'Use files in…'}).getByRole('button', {name: target}).click();
};
const screens = [[390, 844, 'graph'], [1180, 820, 'graph-night']] as const;

for (const [width, height, theme] of screens) test('a payment shared twice stays one expense and a balance adds no income · ' + width, async ({page}) => {
  await page.setViewportSize({width, height});
  await page.clock.install({time: new Date('2026-12-21T00:00:00Z')});
  const entries: Record<string, unknown>[] = [], observations: unknown[] = [];
  const snapshot = moneyScreenFixture();
  snapshot.mode = 'live';
  snapshot.settings.blurAmounts = false;
  snapshot.accounts[0].balanceMinor = 1_211_400;
  snapshot.accounts[0].asOf = '2026-12-20T00:00:00Z';
  const calls = await live(page, {
    'rpc/money_snapshot': () => snapshot,
    'rpc/money_image_review': ({body: {p_action: action, p_doc: raw}}) => {
      const doc = raw as Record<string, unknown>;
      const same = entries.find(entry => entry.reference === doc.reference);
      const kept = {id: doc.id, version: 1, type: doc.type, valueMinor: doc.valueMinor, at: doc.at, kept: action === 'keep', undone: false};
      if (doc.type !== 'payment') {
        const compared = {state: 'difference', recordedMinor: 1_211_400, differenceMinor: -6_400, recordedAt: snapshot.accounts[0].asOf};
        if (action === 'check') return {...compared, proof: 'b'.repeat(64), match: null};
        if (action === 'save') observations.push(doc.valueMinor);
        return {...compared, ...kept, entryId: null, reviewId: 'check'};
      }
      const state = same ? 'linked' : 'created', empty = {recordedMinor: null, recordedAt: null, differenceMinor: null};
      if (action === 'check') return {...empty, state, proof: 'a'.repeat(64), match: same ?
        {entryId: same.id, on: '2026-12-20', amountMinor: same.valueMinor, merchant: 'Market'} : null};
      if (action === 'save' && !same) entries.push({id: 'entry-1', reference: doc.reference, valueMinor: doc.valueMinor, direction: doc.direction});
      return {...empty, ...kept, state, entryId: 'entry-1', reviewId: null};
    },
  });
  await page.goto('./?demo=0&theme=' + theme + '&flags=' + on + '#/');
  const field = await bar(page);
  await field.fill('check these images');
  const image = {name: 'payment.png', mimeType: 'image/png', buffer: Buffer.from('unreadable')};

  async function payment() {
    await attach(page, [image]);
    await send(page, /Review a payment/);
    const form = page.getByRole('group', {name: 'Payment details'});
    await form.getByLabel('Amount').fill('186');
    await form.getByLabel('From').selectOption(snapshot.accounts[0].id);
    await form.getByLabel('Date and time').fill('2026-12-20T08:40');
    await form.getByLabel('Category').selectOption({index: 1});
    await form.getByLabel('Status').selectOption('successful');
    await form.getByLabel('Direction').selectOption('expense');
    await form.getByLabel('Payment reference').fill('SYNTHETIC-REFERENCE-1');
    await form.getByLabel('Currency').selectOption('INR');
    await form.getByRole('button', {name: 'Check for a match'}).click();
    return form;
  }
  const first = await payment();
  expect(entries).toHaveLength(0);
  await first.getByRole('button', {name: 'Save expense'}).click();
  await expect(page.getByText('Expense saved', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Done', exact: true}).click();
  await expect(field).toHaveValue('check these images');

  // The same image again. The existing entry is offered; nothing is added.
  await page.getByRole('button', {name: 'Remove payment.png'}).click();
  const again = await payment();
  await expect(again.getByText(/Looks like Market ₹186.*already in Money/)).toBeVisible();
  await expect(again.getByRole('button', {name: 'Save expense'})).toHaveCount(0);
  await again.getByRole('button', {name: 'Link this image to it'}).click();
  await expect(page.getByText('Matched to the existing entry', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Done', exact: true}).click();
  await page.getByRole('button', {name: 'Remove payment.png'}).click();

  await attach(page, [{...image, name: 'balance.png'}]);
  await send(page, /Check a balance/);
  const form = page.getByRole('group', {name: 'Balance details'});
  await form.getByLabel('In screenshot').fill('12050');
  await form.getByLabel('Account').selectOption(snapshot.accounts[0].id);
  await form.getByRole('button', {name: /Use recorded time/}).click();
  await form.getByLabel('Balance type').selectOption('ledger');
  await form.getByLabel('Currency').selectOption('INR');
  await form.getByRole('button', {name: 'Compare balances'}).click();
  await expect(form.getByText('₹64 lower than recorded')).toBeVisible();
  await expect(form.getByText('Saving this observation leaves your income, spending and account balance unchanged.')).toBeVisible();
  await form.getByRole('button', {name: 'Save observation'}).click();
  await expect(page.getByText('Saved to To check', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Done', exact: true}).click();
  await expect(field).toHaveValue('check these images');

  expect(entries).toEqual([expect.objectContaining({valueMinor: 18_600, direction: 'expense'})]);
  expect(observations).toEqual([1_205_000]);
  expect(calls.filter(call => /money_/.test(call) && !/money_(snapshot|home_summary|image_review)/.test(call))).toEqual([]);
});

for (const [width, height, theme] of screens) test('one path is created and only the failed source is sent again · ' + width, async ({page}) => {
  await page.setViewportSize({width, height});
  const projects: Record<string, unknown>[] = [], sources: Record<string, unknown>[] = [];
  let refuse = true;
  await live(page, {
    'rpc/project_summaries': () => projects.map(row => ({...row, subjectId: '', system: false})),
    'POST projects': ({body}) => {
      projects.push({...body, id: '77777777-7777-4777-8777-777777777777', status: 'planning', system: false, created_at: '2026-12-21T00:00:00Z'});
      return projects[0];
    },
    'POST sources': ({body}) => {
      if (body.filename === 'examples.tex' && refuse) { refuse = false; return lost; }
      const row = {...body, id: '88888888-8888-4888-8888-88888888888' + sources.length, version: 1};
      sources.push(row);
      return row;
    },
    'PATCH sources': ({body, url}) => Object.assign(sources.find(row => 'eq.' + row.id === url.searchParams.get('id'))!, body),
    'GET sources': ({url}) => sources.filter(row => ['sha256', 'id', 'project_id'].every(key =>
      !url.searchParams.has(key) || url.searchParams.get(key) === 'eq.' + row[key])),
  }, payload => { payload.projects = projects; });
  await page.goto('./?demo=0&theme=' + theme + '&flags=' + on + '#/');
  const field = await bar(page);
  await field.fill('study these');
  await attach(page, [
    {name: 'Groups.md', mimeType: 'text/markdown', buffer: Buffer.from('# Groups')},
    {name: 'examples.tex', mimeType: 'text/x-tex', buffer: Buffer.from('Rings and ideals')},
  ]);
  await send(page, /New path|Study/);
  const sheet = page.getByRole('dialog', {name: 'New path'});
  await expect(sheet.getByRole('textbox', {name: 'Path name'})).toHaveValue('Groups');
  expect(projects).toHaveLength(0);
  await sheet.getByRole('button', {name: 'Create path'}).click();
  const rows = sheet.getByRole('list', {name: 'Sources'}).getByRole('listitem');
  await expect(rows.first().getByRole('status')).toContainText('Added');
  const retry = sheet.getByRole('button', {name: 'Retry examples.tex'});
  await expect(retry).toBeVisible();
  await expect(sheet.getByRole('button', {name: 'Open path'})).toBeVisible();
  await retry.click();
  await expect(rows.nth(1).getByRole('status')).toContainText('Added');
  await expect(retry).toHaveCount(0);
  expect(projects).toEqual([expect.objectContaining({title: 'Groups'})]);
  expect(sources.map(row => row.filename)).toEqual(['Groups.md', 'examples.tex']);
  await sheet.getByRole('button', {name: 'Open path'}).click();
  await expect(page).toHaveURL(/#\/p\/groups\?new=1$/);
});

const lesson = {
  protocol_version: 3, plan_version: 1, plan_id: 'Lesson_check', revision: 1, trigger: {kind: 'manual'},
  input_schema: [{name: 'source', value_type: 'document', unit: 'none'}], output_schema: [], permitted_operations: [],
  resources: [{alias: 'evidence', kind: 'file', version: 1, grant_ref: 'grant_evidence', ports: [{name: 'source', value_type: 'document', unit: 'none'}]}],
  on_missing: 'pause', on_failure: 'pause',
  budgets: {steps: 100, loop_passes: 12, agent_calls: 4, read_retries: 2, repairs_per_failure: 1,
    reads: 12, captures: 2, approvals: 2, writes: 2, notifications: 2, deadline_ms: 3_600_000},
  root: {nodes: [{kind: 'start', node_id: 'start', effect: 'none'}, {kind: 'end', node_id: 'end', effect: 'none', outputs: []}]},
} as unknown as PlanRevision;

for (const [width, height, theme] of screens) test('a file is revoked, chosen again and launched in one run · ' + width, async ({page, context}) => {
  await page.setViewportSize({width, height});
  const task = 'classroom-task', runId = 'f2a78cd5-179a-4610-ab9d-d008dc35dd47';
  const phone = {browser_session_ref: 'aabbccdd-0000-4000-8000-000000000002', participant_ref: 'main-member', generation: 1, expires_at: later};
  const files = [1, 2].map(version => ({name: 'Proof.pdf', size: 12, mime: 'application/pdf', ref: 'proof-v' + version,
    version, manager: 'Workspace manager', admitted: true, expires: later}));
  type Row = {id: string; version: string; state: string; number: number; read: boolean; run: string | null} & Record<string, unknown>;
  let row: Row | null = null, run: Record<string, unknown> | null = null, drop = false;
  const starts: unknown[] = [], resumes: unknown[] = [], stops: unknown[] = [];
  const shown = (item: Row) => ({id: item.id, task, alias: 'evidence', port: 'source', version: item.version, expires: later,
    state: item.state, reader: 'Reader', name: 'Proof.pdf', number: item.number});
  const calls = await live(page, {
    'rpc/workflow_task_contexts': () => [{task_ref: task, title: 'Classroom', participant_ref: 'main-member', retention_until: later}],
    'rpc/workflow_saved': () => [{plan: lesson, enabled: false}],
    'rpc/workflow_phone_context': () => phone,
    'rpc/workflow_input_options': () => ({reader: 'Reader', manager: 'Workspace manager', until: later, files}),
    'rpc/workflow_input_bind': ({body}) => {
      row = {id: String(body.p_id), version: String(body.p_version), read: body.p_read === true, run: null,
        number: Number(String(body.p_version).at(-1)), state: body.p_read ? 'Ready' : 'Waiting for read access'};
      return {binding: shown(row), staging: null};
    },
    'rpc/workflow_input_draft': () => row && !row.run ? [shown(row)] : [],
    'rpc/workflow_input_access': ({body}) => {
      if (drop) { drop = false; return lost; }
      const item = {...row!};
      if (body.p_phase === 'launch') row!.run = String(body.p_run);
      if (body.p_phase === 'revoke') { row = null; return shown({...item, state: 'Expired — choose again'}); }
      return shown(item);
    },
    'rpc/workflow_input_open': () => row ? [{id: row.id, port: 'source', name: 'Proof.pdf', number: row.number,
      reader: 'Reader', allowed: row.read, run: row.run, expires: later}] : [],
    'rpc/workflow_input_bound': () => ({rows: row ? [shown(row)] : [], ready: row?.state === 'Ready'}),
    'rpc/workflow_input_resume': ({body}) => {
      resumes.push(body);
      run = {...run, version: 3, state: 'running', owner_paused: false, can_resume: false};
      return true;
    },
    'rpc/workflow_start_inputs': ({body}) => {
      starts.push(body.p_inputs);
      run = {run_id: runId, plan_id: lesson.plan_id, revision: 1, generation: 0, epoch: 0, version: 1, state: 'running',
        node_id: 'start', loop_path: [], deadline: later, next_wake: null, stale: false, owner_paused: false, can_resume: false,
        events: [], effects: [], decision: null};
      return runId;
    },
    'rpc/workflow_run_views': () => run ? [run] : [],
    'rpc/workflow_stop': () => {
      stops.push(runId);
      run = {...run, epoch: 1, version: 4, state: 'stopped', owner_paused: false, can_resume: false};
      return 1;
    },
  });
  await page.goto('./?demo=0&theme=' + theme + '&flags=' + on + '#/');
  await (await bar(page)).fill('run Lesson check');
  await page.getByRole('button', {name: 'Use saved routine — Lesson check v1'}).click();
  const card = page.getByRole('region', {name: 'Workflow', exact: true}), start = card.getByRole('button', {name: 'Start one run'});
  await expect(start).toBeDisabled();

  async function choose(version: number) {
    await card.getByRole('button', {name: 'Choose task file'}).click();
    await card.getByRole('button', {name: 'Proof.pdf · v' + version}).click();
    await card.getByRole('checkbox', {name: /Allow Reader to read this file/}).check();
    await card.getByRole('button', {name: 'Bind input'}).click();
    await expect(card.getByText('Proof.pdf · v' + version + ' · evidence · Ready')).toBeVisible();
  }
  await choose(1);
  await expect(start).toBeEnabled();
  drop = true;
  await card.getByRole('button', {name: 'Revoke', exact: true}).click();
  await expect(card.getByText('Could not confirm that access was removed. The file may still be readable. Try Revoke again.')).toBeVisible();
  await card.getByRole('button', {name: 'Revoke', exact: true}).click();
  await expect(card.getByText('Access removed', {exact: true})).toBeVisible();
  await expect(start).toBeDisabled();

  await choose(2);
  await expect(start).toBeEnabled();
  await start.dblclick();
  await expect(page).toHaveURL(new RegExp('run=' + runId));
  const live2 = page.getByRole('region', {name: 'Files for this run'}), status = page.getByRole('region', {name: 'Workflow run'});
  await expect(live2.getByText('source · v2 · Allowed for this run')).toBeVisible();
  expect(starts).toEqual([{source: 'proof-v2'}]);

  // Revoke on the live run: no claim before the server confirms it.
  drop = true;
  await live2.getByRole('button', {name: 'Revoke', exact: true}).click();
  await expect(live2.getByRole('alert')).toHaveText(/^Could not confirm that access was removed\./);
  await expect(page.getByText('Access removed', {exact: true})).toHaveCount(0);
  run = {...run!, version: 2, state: 'paused', owner_paused: true, can_resume: true};
  await live2.getByRole('button', {name: 'Revoke', exact: true}).click();
  await expect(live2.getByText('Access removed', {exact: true})).toBeVisible();
  await status.getByRole('button', {name: 'Refresh'}).click();
  await expect(status.getByText(/The required file could not be verified\..*Stop is still available\./)).toBeVisible();
  await expect(status.getByRole('button', {name: 'Resume'})).toBeDisabled();

  // A new approved version is attached; one explicit Resume continues the same run.
  row = {id: crypto.randomUUID(), version: 'proof-v3', number: 3, state: 'Ready', read: true, run: runId};
  await status.getByRole('button', {name: 'Refresh'}).click();
  await expect(status.getByText('Required inputs verified · source')).toBeVisible();
  await status.getByRole('button', {name: 'Resume'}).click();
  await expect(status.getByRole('button', {name: 'Pause'})).toBeVisible();
  expect(resumes).toHaveLength(1);

  await context.setOffline(true);
  await status.getByRole('button', {name: 'Stop'}).click();
  await expect(status.getByRole('alert').filter({hasText: 'Stop pending.'})).toBeVisible();
  expect(stops).toHaveLength(0);
  await context.setOffline(false);
  await status.getByRole('button', {name: 'Retry Stop'}).click();
  await expect(status.getByText('Stop acknowledged. Check the final state below.')).toBeVisible();
  expect(stops).toHaveLength(1);
  expect(starts).toHaveLength(1);
  expect(calls.filter(call => call.startsWith('storage'))).toEqual([]);
});

const spoken = async (page: Page) => (await page.locator('body').ariaSnapshot()) + await page.locator('body').innerHTML();

for (const [width, height, theme] of screens) test('a corrected serving changes stock and the goal, never spending · ' + width, async ({page}) => {
  await page.setViewportSize({width, height});
  const go = (path: string) => page.goto('./?demo=1&theme=' + theme + '&flags=' + on + '#' + path);
  const button = (name: string) => page.getByRole('button', {name, exact: true});
  const spending = page.locator('main.mw-home [data-widget=spending]');
  const reveal = async () => { if (await button('Show amounts').count()) await button('Show amounts').first().click(); };
  const count = (text: string) => expect(page.getByText(text, {exact: true})).toBeVisible();
  await go('/money');
  await expect(spending).toBeVisible();
  await reveal();
  await expect(spending).toContainText('₹');
  const before = await spending.innerText();

  await go('/money/supplies/' + moneyId(402));
  await expect(button('Update stock')).toBeVisible();
  await reveal();
  await button('Link usage').click();
  await page.getByLabel('Pack size (litres)').fill('1');
  await page.getByLabel('Servings per pack').fill('5');
  await page.getByLabel('Servings per week').fill('2');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', {name: 'Link usage', exact: true}).click();
  for (const use of ['I ate one', 'Shared at home', 'Record waste']) {
    await button('Log use').click();
    if (use !== 'I ate one') await page.getByLabel('Other use (litres)').fill('0.2');
    await dialog.getByRole('button', {name: use, exact: true}).click();
    await expect(dialog).toHaveCount(0);
  }
  await count('2 in stock');
  await count('1 of 2 this week');
  await button('Log use').click();
  await button('I ate one').click();
  await count('1 in stock');
  await count('2 of 2 this week');
  await button('Correct serving').click();
  await page.getByLabel('Serving date').fill('2026-11-21');
  await button('Save correction').click();
  await count('1 in stock');
  await count('1 of 2 this week');
  await button('Undo last serving').click();
  await count('2 in stock');
  await count('1 of 2 this week');

  await go('/money');
  await expect(spending).toBeVisible();
  await reveal();
  await expect.poll(() => spending.innerText()).toBe(before);
});

for (const [width, height, theme] of screens) test('removing a shared chart clears every copy of its value · ' + width, async ({page}) => {
  await page.setViewportSize({width, height});
  const time = '2026-12-16T03:50:00.000Z', owner = '11111111-1111-4111-8111-111111111111';
  await page.clock.install({time: new Date(time)});
  const snapshot = moneyScreenFixture(), [account] = snapshot.accounts, [bill] = snapshot.obligations;
  Object.assign(snapshot, {mode: 'live', asOf: time, entries: [], reservations: [], supplies: [], holdings: [],
    settings: {...snapshot.settings, timeZone: 'Asia/Kolkata', blurAmounts: false, reserveMinor: 500_000},
    accounts: [{...account, balanceMinor: 1_880_000, availableMinor: 1_880_000, asOf: time}],
    obligations: [{...bill, amountMinor: 950_000, label: 'Rent', dueOn: '2026-12-20'}]});
  const slot = {placement: 'money.widget', slot: 'money.available'}, type = {shape: 'scalar', nullable: true, unit: 'minor_inr'};
  const source = JSON.stringify({id: 'cash_chart', revision: 1, host_version: 1,
    manifest: {title: 'Cash', purpose: 'summary', history_days: 1, placements: [slot]},
    inputs: [{alias: 'total', field: 'total', source: slot.slot, ...type}],
    calculation: JSON.stringify({version: 1, inputs: {total: type}, expression: {op: 'read', name: 'total'}}),
    layout: JSON.stringify({version: 1, root: {kind: 'plot', field: 'amount'}}),
    fixtures: [{sample: 'boundary', expect: 20000}, {sample: 'missing', expect: null}], output: {field: 'amount', ...type}});
  const digest = await packageDigest(source), expires_ms = Date.parse(time) + 3_600_000;
  let pinned = true;
  const grants = new Set<string>(), decisions: unknown[] = [];
  await live(page, {
    'rpc/money_snapshot': () => snapshot,
    'GET money_obligations': () => [{id: bill.id, version: 1, label: 'Rent', kind: 'bill', amount_minor: 950_000, due_on: '2026-12-20',
      account_id: account.id, series_id: null, entry_id: null, status: 'scheduled', autopay: true, grade: 'confirmed',
      statement_on: null, minimum_due_minor: null, unbilled_minor: null, unbilled_on: null}],
    'rpc/widget_versions': () => [{source, digest, passed: 2, slots: [{...slot, current: pinned ? digest : null, expires_ms,
      revoked: !pinned, denied: false}]}],
    'rpc/widget_placement_current': () => pinned ? {source, digest, revision: 1, expires_ms, enabled: true} : null,
    'rpc/widget_placement_decide': ({body}) => { decisions.push(body.p_action); pinned = body.p_action !== 'revoke'; return true; },
    'rpc/money_widget_approve': () => { const id = 'grant-' + (grants.size + 1); grants.add(id); return id; },
    'rpc/money_widget_read': ({body}) => ({coverage: grants.has(String(body.p_grant)) ? 'approved' : 'denied'}),
    'rpc/habit_remove_measure': ({body}) => grants.delete(String(body.p_grant)),
  });
  await page.addInitScript(({owner, item}) => {
    const key = 'lemma.money.views.v1.' + owner;
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({revision: 1, items: [item]}));
  }, {owner, item: {version: 1, placement: slot, template: 'balance', days: 1, size: 'standard', account: 'all', goal: 'none',
    package: {id: 'cash_chart', revision: 1, digest}}});
  await page.goto('./?demo=0&theme=' + theme + '&flags=' + on + '#/money');
  const added = page.getByRole('region', {name: 'Added views'}), cash = page.locator('main.mw-home [data-widget=available]');
  await expect(cash).toContainText('₹4,300');
  await added.getByRole('button', {name: 'Read for one minute'}).click();
  await expect(added.getByRole('figure')).toContainText('430000 paise');
  await added.getByRole('button', {name: 'View as table'}).click();
  await expect(added.getByRole('table')).toContainText('430000 paise');
  expect(grants.size).toBe(1);
  await added.getByRole('button', {name: 'Remove view'}).click();
  await expect(added).toHaveCount(0);
  expect(await spoken(page)).not.toMatch(/430000|paise/);
  await expect.poll(() => grants.size).toBe(0);
  expect(decisions).toEqual(['revoke']);
  // The built-in figure does not depend on the shared view.
  await expect(cash).toContainText('₹4,300');
  await page.reload();
  await expect(cash).toContainText('₹4,300');
  await expect(added).toHaveCount(0);
});

for (const [width, height, theme] of screens) test('every original route works with the wave’s switches off · ' + width, async ({page}) => {
  await page.setViewportSize({width, height});
  const go = (path: string) => page.goto('./?demo=1&theme=' + theme + '&flags=' + off + '#' + path);
  await go('/');
  const field = await bar(page);
  await expect(page.locator('input[aria-label="Choose attachments"]')).toHaveCount(0);
  await expect(page.getByRole('region', {name: 'Try a request'})).toHaveCount(0);
  await field.fill('measure');
  await expect(page.getByRole('option').first()).toBeVisible();
  await expect(page.getByRole('region', {name: /^(Best match|Suggested action|Workflow|Money views)/})).toHaveCount(0);
  await field.press('Escape');
  await expect(field).toBeHidden();

  await go('/money');
  await expect(page.locator('main[data-view=overview]')).toBeVisible();
  await expect(page.locator('main.mw-home')).toHaveCount(0);
  await go('/money/supplies/' + moneyId(402));
  await expect(page.getByRole('button', {name: 'Update stock', exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Log use', exact: true})).toHaveCount(0);
  await go('/money/receipt');
  await page.getByLabel('Receipt photo', {exact: false}).setInputFiles({name: 'receipt.png', mimeType: 'image/png', buffer: Buffer.from('image')});
  await expect(page.getByLabel('Merchant', {exact: false})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Review a payment'})).toHaveCount(0);
  await go('/projects/new');
  const sheet = page.getByRole('dialog', {name: 'New path'});
  await sheet.locator('input[type=file]').setInputFiles({name: 'Study.md', mimeType: 'text/markdown', buffer: Buffer.from('Proof')});
  await expect(sheet.getByRole('list', {name: 'Sources to add'})).toContainText('Study.md');
  await expect(sheet.getByRole('textbox', {name: 'Name', exact: true})).toBeVisible();
});

test('a note takes no more activations from the bar than from Quick capture', async ({page}) => {
  let taps = 0;
  const tap = (locator: ReturnType<Page['getByRole']>) => { taps++; return locator.click(); };
  await page.goto('./?demo=1&flags=captureMenu,' + off + '#/');
  await tap(page.getByRole('button', {name: 'Capture', exact: true}));
  await tap(page.getByRole('menuitem', {name: 'Quick capture', exact: true}));
  const sheet = page.getByRole('dialog', {name: 'Quick capture', exact: true});
  await sheet.getByRole('textbox', {name: 'Quick capture text', exact: true}).fill('Seminar whiteboard');
  const before = taps;
  await tap(sheet.getByRole('button', {name: 'Save', exact: true}));
  await expect(sheet).toHaveCount(0);
  const original = {total: taps, afterText: taps - before};

  taps = 0;
  await page.goto('./?demo=1&flags=captureMenu,' + on + '#/');
  await tap(page.getByRole('button', {name: /^Search/}).first());
  await page.getByRole('combobox', {name: 'Search'}).fill('note Seminar whiteboard');
  const card = page.getByRole('region', {name: /^Quick capture/});
  const typed = taps;
  await tap(card.getByRole('button', {name: 'Save note', exact: true}));
  await expect(card).toContainText('Saved in Quick capture');
  expect({original, bar: {total: taps, afterText: taps - typed}}).toEqual(
    {original: {total: 3, afterText: 1}, bar: {total: 2, afterText: 1}});
});
