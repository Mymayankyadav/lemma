// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {act, createElement} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {webcrypto} from 'node:crypto';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {approveMoney, type MoneyScope, type MoneySource} from '../../../src/data/money/measures';
import type {MoneySnapshot} from '../../../src/data/money/contract';
import {emptyMoneySnapshot} from '../../../src/data/money/persona';
import {revokeWidget} from '../../../src/data/widgets';
import {choice, layoutItem, moneySlot, settingsFor} from '../../../src/data/widgets/moneyChoices';
import {packageDigest} from '../../../src/data/widgets/package';
import {fileInputStore} from '../../../src/data/workflows/fileInputs';
import {inspectBound, resumeReviewed} from '../../../src/data/workflows/resumeBound';
import type {RunProjection, RunStore} from '../../../src/data/workflows/runModel';
import {AddedViews} from '../../../src/features/money/workspace/AddedViews';
import {blankPlan, port, resource} from '../../../src/features/workflows/outline';
import type {CalculationRequest} from '../../../src/widgets/calculation';
import {evaluateRequest} from '../../../src/widgets/calculation/evaluate';

const link = vi.hoisted(() => ({rpc: vi.fn(), session: vi.fn()}));
vi.mock('../../../src/data/money/session', () => ({getMoneyOwnerSession: link.session, moneySessionKey: () => 'session'}));
vi.mock('../../../src/data/mode', () => ({getMode: () => 'live', getDemoProfile: () => 'day'}));

class CalculationWorker {
  onmessage?: (event: {data: unknown}) => void;
  constructor() { queueMicrotask(() => this.onmessage?.({data: 'ready'})); }
  postMessage(request: CalculationRequest) { this.onmessage?.({data: evaluateRequest(request)}); }
  terminate() {}
}

// Acceptance vectors: 18,800 in the account, 9,500 of bills and a 5,000 buffer leave 4,300.
const today = '2026-12-16', now = Date.parse(today + 'T04:00:00Z'), at = today + 'T03:50:00Z';
const figure = /430000|4,300/;
const all = 'money,moneyWorkspace,moneyWidgetProposals,customViews,habitGoals,workflows,driveTasks,fileIntake';
const enable = (flags: string) => history.replaceState(null, '', '/lemma/?flags=' + flags);
let root: Root, host: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date'], now});
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('Worker', CalculationWorker);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  localStorage.clear();
  enable(all);
  publishAuth({id: 'first'});
  link.rpc.mockReset();
  link.session.mockImplementation(async () => ({owner: 'first', sessionId: 'session', assertCurrent() {},
    client: {rpc: link.rpc}}));
  root = createRoot(host = document.createElement('div'));
  document.body.append(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  publishAuth(null);
  localStorage.clear();
  enable('');
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const sent = (name: string) => link.rpc.mock.calls.filter(([method]) => method === name).map(([, args]) => args);
const button = (name: string) => [...host.querySelectorAll('button')].find(b => b.textContent === name);
const press = (name: string) => act(async () => button(name)!.click());
async function until(check: () => boolean) {
  for (let i = 0; i < 80 && !check(); i++)
    await act(async () => { await vi.dynamicImportSettled(); await new Promise(done => setTimeout(done, 0)); });
  expect(check(), host.textContent ?? '').toBe(true);
}
/** Everything a reader, a screen reader or a copy of the page could still find. */
const everything = () => host.innerHTML;

describe('a shared Money view', () => {
  const slot = moneySlot('money.available');
  /** One owner's saved pin and measure grants, kept the way the database keeps them. */
  function server(source: string, digest: string) {
    const pin = {live: true, expires: now + 60_000};
    const grants = new Map<string, {scope: MoneyScope; open: boolean}>();
    link.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      switch (name) {
        case 'widget_versions': return {data: [{source, digest, passed: 2, slots: [{...slot,
          current: pin.live ? digest : null, expires_ms: pin.expires, revoked: !pin.live, denied: false}]}]};
        case 'widget_placement_status': return {data: []};
        case 'widget_placement_current':
          return {data: pin.live ? {source, digest, revision: 1, expires_ms: pin.expires, enabled: true} : null};
        case 'widget_placement_decide': pin.live = args.p_action !== 'revoke' && pin.live; return {data: true};
        case 'money_widget_approve': {
          const id = 'grant-' + (grants.size + 1);
          grants.set(id, {scope: args.p_scope as MoneyScope, open: true});
          return {data: id};
        }
        case 'money_widget_read':
          return {data: {coverage: grants.get(args.p_grant as string)?.open ? 'approved' : 'denied'}};
        case 'habit_remove_measure': {
          const grant = grants.get(args.p_grant as string);
          if (grant) grant.open = false;
          return {data: !!grant};
        }
        default: throw new Error('Unexpected call ' + name);
      }
    });
    return {pin, open: () => [...grants.values()].filter(grant => grant.open).map(grant => grant.scope.placement)};
  }
  function snapshot(): MoneySnapshot {
    const value = emptyMoneySnapshot('live', at);
    value.settings.timeZone = 'Asia/Kolkata';
    value.settings.reserveMinor = 500_000;
    value.accounts = [{id: 'cash', label: 'River', version: 1, mask: '0042', kind: 'bank', currency: 'INR',
      balanceMinor: 1_880_000, availableMinor: 1_880_000, includeInAvailable: true, liquidity: 'instant',
      grade: 'confirmed', archived: false, balanceSource: 'statement', balanceIncludesEntries: false,
      coverage: 'statement', asOf: at}];
    return value;
  }
  const bill: MoneySnapshot['obligations'][number] = {id: 'bill', version: 1, accountId: 'cash', amountMinor: 950_000,
    dueOn: '2026-12-20', kind: 'bill', label: 'Rent', grade: 'confirmed', status: 'scheduled', autopay: true, seriesId: null};
  const show = (owner = 'first', masked = false) => act(async () => root.render(createElement(AddedViews, {
    owner, snapshot: snapshot(), masked, commitments: {needs: [bill], other: [], incomplete: false}})));

  async function pinned() {
    const type = {shape: 'scalar', nullable: true, unit: 'minor_inr'} as const;
    const source = JSON.stringify({id: 'cash_chart', revision: 1, host_version: 1,
      manifest: {title: 'Cash', purpose: 'summary', history_days: 1, placements: [slot]},
      inputs: [{alias: 'total', field: 'total', source: 'money.available', ...type}],
      calculation: JSON.stringify({version: 1, inputs: {total: type}, expression: {op: 'read', name: 'total'}}),
      layout: JSON.stringify({version: 1, root: {kind: 'plot', field: 'amount'}}),
      fixtures: [{sample: 'boundary', expect: 20000}, {sample: 'missing', expect: null}],
      output: {field: 'amount', ...type}});
    const ref = {id: 'cash_chart', revision: 1, digest: await packageDigest(source)};
    const template = {...choice('balance'), package: ref};
    localStorage.setItem('lemma.money.views.v1.first',
      JSON.stringify({revision: 1, items: [layoutItem(template, settingsFor(template))]}));
    const database = server(source, ref.digest);
    await show();
    return {ref, database};
  }
  async function chart() {
    const fixture = await pinned();
    await press('Read for one minute');
    await until(() => !!host.querySelector('figure'));
    expect(host.querySelector('figure')!.textContent).toMatch(figure);
    return fixture;
  }

  it('clears the chart, its table, its text and its names together on Revoke', async () => {
    const {ref, database} = await chart();
    await press('View as table');
    expect(host.querySelector('table')!.textContent).toMatch(figure);
    expect(database.open()).toEqual(['money']);
    await act(async () => { await revokeWidget(ref, slot); });
    await until(() => !host.querySelector('.shared-widget'));
    expect(host.querySelector('figure, table')).toBeNull();
    expect(everything()).not.toMatch(figure);
    expect(database.open()).toEqual([]);

    // The saved view stays, but asking again reads nothing.
    const reads = sent('money_widget_read').length;
    await press('Read for one minute');
    await until(() => host.textContent!.includes('Access removed'));
    expect(everything()).not.toMatch(figure);
    expect(sent('money_widget_read')).toHaveLength(reads);
  });

  it('leaves nothing of the first owner on screen for a second owner', async () => {
    const {database} = await chart();
    await act(async () => publishAuth({id: 'second'}));
    expect(host.querySelector('figure, table')).toBeNull();
    expect(everything()).not.toMatch(figure);
    expect(database.open()).toEqual([]);
    await show('second');
    expect(everything()).toBe('');
  });

  it('clears the values while amounts are hidden and keeps the owner’s controls', async () => {
    await chart();
    await show('first', true);
    expect(host.textContent).toContain('Amount hidden');
    expect(everything()).not.toMatch(figure);
    expect(button('Remove widget')).toBeDefined();
  });

  it.each(['moneyWidgetProposals', 'customViews'])('still removes the view and its pin with %s off', async flag => {
    enable(all.replace(flag, '-' + flag));
    const {ref, database} = await pinned();
    expect(button('Read for one minute')).toBeUndefined();
    await press('Remove widget');
    await until(() => !button('Remove widget'));
    expect(sent('widget_placement_decide')).toEqual([expect.objectContaining(
      {p_action: 'revoke', p_widget: ref.id, p_digest: ref.digest, p_slot: slot.slot})]);
    expect(database.pin.live).toBe(false);
    expect(sent('money_widget_approve')).toHaveLength(0);
  });

  it('ends one placement and leaves the other one readable', async () => {
    const database = server('', '');
    const scope: MoneyScope = {purpose: 'widget', placement: 'money', binding: 'b'.repeat(64),
      measure_id: 'money.available', alias: 'cash', unit: 'minor_inr', start_on: today, end_on: '2026-12-21',
      window: 'rolling', zone: 'Asia/Kolkata'};
    const totals: MoneySource = {revision: () => 'r1', subscribe: () => () => {}, read: async (owner, asked) =>
      ({owner, scope: asked, asOf: now, coverage: 'complete', revision: 'r1', availableMinor: 430_000})};
    const unmount = vi.fn(), signal = new AbortController().signal;
    const grant = (placement: 'money' | 'search', leave: () => void) => approveMoney({...scope, placement}, now + 60_000,
      {current: () => true, moneyVisible: () => true, signal, unmount: leave, sources: {totals}});
    const kept = vi.fn();
    const chartGrant = (await grant('money', unmount))!, other = (await grant('search', kept))!;
    expect(await chartGrant.read()).toMatchObject({value: 430_000});
    expect(await chartGrant.remove()).toBe(true);
    expect(unmount).toHaveBeenCalledOnce();
    expect(JSON.stringify(await chartGrant.read())).not.toMatch(figure);
    expect(database.open()).toEqual(['search']);
    expect(await other.read()).toMatchObject({value: 430_000});
    expect(kept).not.toHaveBeenCalled();
  });
});

describe('a run input that ended while the run waited', () => {
  const task = 'classroom-task', runId = 'f2a78cd5-179a-4610-ab9d-d008dc35dd47';
  const plan = {...blankPlan('Study'), input_schema: [port('source', 'document')],
    resources: [{...resource('evidence', 'file'), ports: [port('source', 'document')]}]};
  const paused: RunProjection = {run_id: runId, plan_id: 'Study', revision: 1, generation: 0, epoch: 2, version: 7,
    state: 'paused', node_id: 'start', loop_path: [], deadline: '2026-12-17T00:00:00Z', next_wake: null,
    stale: false, owner_paused: true, can_resume: true, events: [], effects: [], decision: null};
  const first = {id: '20000000-0000-4000-8000-000000000001', task, port: 'source', alias: 'evidence', version: 'lesson-v1',
    name: 'Lesson.pdf', number: 1, reader: 'Tutor', state: 'Ready', expires: '2026-12-16T04:05:00Z'};
  const second = {...first, id: '20000000-0000-4000-8000-000000000002', version: 'lesson-v2', number: 2,
    expires: '2026-12-16T09:00:00Z'};
  function fixture() {
    let row: Record<string, unknown> = first, run = paused;
    link.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'workflow_input_bound') return {data: {rows: [row], ready: row.state === 'Ready'}};
      if (name === 'workflow_input_access' && args.p_phase === 'revoke') {
        row = {...row, state: 'Expired — choose again'};
        return {data: row};
      }
      if (name === 'workflow_input_resume') {
        run = {...run, version: run.version + 1, state: 'running', owner_paused: false, can_resume: false};
        return {data: true};
      }
      throw new Error('Unexpected call ' + name);
    });
    const store = {runs: async () => [run]} as unknown as RunStore;
    return {store, bind: (next: Record<string, unknown>) => { row = next; }};
  }
  const active = () => true;

  it('stays paused after the input expires and resumes once after a new choice', async () => {
    const {store, bind} = fixture();
    const reviewed = await inspectBound(task, paused, plan, active);
    expect(reviewed?.rows).toMatchObject([{id: first.id, number: 1, name: ''}]);
    vi.setSystemTime(Date.parse(first.expires));
    expect(await resumeReviewed(store, task, paused, plan, reviewed!, active)).toBe('changed');
    expect(await inspectBound(task, paused, plan, active)).toBeUndefined();

    bind(second);
    expect(await resumeReviewed(store, task, paused, plan, reviewed!, active)).toBe('changed');
    expect(sent('workflow_input_resume')).toHaveLength(0);
    const again = await inspectBound(task, paused, plan, active);
    expect(again?.rows).toMatchObject([{id: second.id, number: 2}]);
    expect(await resumeReviewed(store, task, paused, plan, again!, active)).toBe('resumed');
    expect(await resumeReviewed(store, task, paused, plan, again!, active)).toBe('changed');
    expect(sent('workflow_input_resume')).toHaveLength(1);
  });

  it('does not resume after Revoke, for this owner or another one', async () => {
    const {store} = fixture();
    const reviewed = await inspectBound(task, paused, plan, active);
    const input = fileInputStore(task);
    expect((await input.revoke(first)).state).toBe('Expired — choose again');
    expect(await resumeReviewed(store, task, paused, plan, reviewed!, active)).toBe('changed');
    const calls = link.rpc.mock.calls.length;
    publishAuth({id: 'second'});
    await expect(input.open()).rejects.toThrow('Task unavailable');
    expect(link.rpc).toHaveBeenCalledTimes(calls);
    expect(sent('workflow_input_resume')).toHaveLength(0);
  });
});
