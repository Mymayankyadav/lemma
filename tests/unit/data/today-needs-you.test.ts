import {createClient} from '@supabase/supabase-js';
import {QueryClient} from '@tanstack/react-query';
import {afterEach, expect, it, vi} from 'vitest';
import {changeDemoTodayNeedsYou, demoTodayNeedsYou} from '../../../src/data/demo/todayNeedsYou';
import {emptyMoneySnapshot} from '../../../src/data/money/persona';
import {createDemoMoneyApi} from '../../../src/data/money/demo';
import {markDemoTodayBillPaid} from '../../../src/data/demo/todayMoney';
import {adaptLifeWorkspaceHome} from '../../../src/features/home/v7/readLifeTodayDay';
import {adaptTodayNeedsYou, withTodayNeedsYou} from '../../../src/features/home/v7/todayNeedsYouRequest';
import {readOfflineHandoff, snapshotFromClient, stageOfflineHandoff} from '../../../src/lib/offline-cache';

const now = new Date('2026-12-08T08:00:00Z');
const nowIso = now.toISOString();
const oldSummary = {projects: [], due: 4, pendingProposals: 1, resume: null, todayWorkspace: null};
const emptyProjection = {approvals: [], drive: [], bills: [], mailDeadlines: [], research: [], reading: null};

afterEach(() => {
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
});

it.each(['home_summary', 'money_home_summary', 'exam_home_summary', 'life_workspace_home', 'life_workspace_boot'])(
  'asks %s for enabled v8 sources without another HTTP call',
  async name => {
    window.history.replaceState({}, '', '/?flags=v7Shell,v8Look,life,money,-reader');
    const origin = 'https://' + name.replaceAll('_', '-') + '.test';
    const transport = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({...oldSummary, needsYou: emptyProjection}));
    const client = createClient(origin, 'fixture-public-key', {
      auth: {persistSession: false},
      global: {fetch: transport},
    });
    await expect(withTodayNeedsYou(client.rpc(name))).resolves.toMatchObject({data: {...oldSummary, needsYou: emptyProjection}});
    expect(transport).toHaveBeenCalledOnce();
    const [input, init] = transport.mock.calls[0];
    const request = new Request(input, init);
    expect(request.url).toBe(origin + '/rest/v1/rpc/' + name);
    expect(request.headers.get('Prefer')).toBe('lemma-today-needs-you=v8.life.money');
  },
);

it.each(['v7Shell,-v8Look,life,money,reader', 'v8Look,-v7Shell,life,money,reader'])('omits the preference with flags %s', flags => {
  window.history.replaceState({}, '', '/?flags=' + flags);
  const builder = {setHeader: vi.fn()};
  expect(withTodayNeedsYou(builder)).toBe(builder);
  expect(builder.setHeader).not.toHaveBeenCalled();
});

it('keeps workspace summary fields with and without a deployed projection', () => {
  const withProjection = {...oldSummary, needsYou: emptyProjection};
  expect(adaptLifeWorkspaceHome(withProjection, false)).toMatchObject({...oldSummary, life: {rows: [], needsYou: emptyProjection}});
  expect(adaptLifeWorkspaceHome(oldSummary, false)).toMatchObject(oldSummary);
  expect(adaptLifeWorkspaceHome(oldSummary, false)).not.toHaveProperty('needsYou');
});

it.each(['standard', 'workspace'])('keeps private %s work out of both persisted study snapshots', source => {
  const privateWork = {...emptyProjection,
    approvals: [{id: 'private-command', requestId: 'private-request', sessionId: 'private-session',
      host: 'private-host.example', request: 'Private browser reason', expiresAt: nowIso}],
    bills: [{id: 'private-bill', label: 'Private bill', dueOn: '2026-12-09', amountMinor: 987654321, version: 1}],
    mailDeadlines: [{id: 'private-mail', title: 'Private deadline', detail: 'Private mail detail', at: nowIso, scheduleDate: null}],
  };
  const wire = {...oldSummary, needsYou: privateWork};
  const home = source === 'standard' ? adaptTodayNeedsYou(wire) : adaptLifeWorkspaceHome(wire, false);
  expect(home.life?.needsYou).toEqual(privateWork);
  expect(home).not.toHaveProperty('needsYou');
  const {todayWorkspace, ...studyHome} = home;
  const client = new QueryClient();
  client.setQueryData(['home'], studyHome, {updatedAt: now.getTime()});
  client.setQueryData(['home', 'workspace', 'owner', 1], home, {updatedAt: now.getTime()});
  const stored = snapshotFromClient(client, now.getTime(), 'owner');
  stageOfflineHandoff('owner', ['home'], studyHome, now.getTime(), now.getTime());
  const handoff = readOfflineHandoff('owner', now.getTime());
  for (const copy of [stored, handoff]) {
    expect(copy?.entries[0].data).toMatchObject({due: 4, pendingProposals: 1, projects: []});
    const serialized = JSON.stringify(copy);
    for (const privateValue of ['private-host.example', 'Private browser reason', 'Private bill', '987654321', 'Private deadline', 'Private mail detail']) {
      expect(serialized).not.toContain(privateValue);
    }
    expect(serialized).not.toContain('needsYou');
  }
  client.clear();
});

function moneyDemo() {
  const money = emptyMoneySnapshot('demo', nowIso);
  const template = {id: 'electricity', version: 1, label: 'Electricity', dueOn: '2026-12-11', amountMinor: 124000,
    accountId: null, kind: 'bill', status: 'scheduled', autopay: false, seriesId: null, grade: 'reported'} as const;
  money.obligations = [template,
    {...template, id: 'later', dueOn: '2026-12-12'},
    {...template, id: 'overdue', dueOn: '2026-12-07'},
    {...template, id: 'income', kind: 'income'},
    {...template, id: 'paid', status: 'paid'}];
  return money;
}

it('projects only enabled demo sources and respects the Money civil window and hide preference', () => {
  window.history.replaceState({}, '', '/?demo=1');
  const money = moneyDemo();
  expect(demoTodayNeedsYou(false, money, false, now)).toMatchObject({...emptyProjection, billDay: '2026-12-08',
    bills: [{id: 'electricity', amountMinor: 124000}]});
  expect(demoTodayNeedsYou(true, undefined, true, now)).toMatchObject(emptyProjection);
  money.settings.hideOnToday = true;
  const projection = demoTodayNeedsYou(true, money, false, now);
  expect(projection.bills).toEqual([]);
  expect(projection.mailDeadlines).toHaveLength(1);
  expect(projection.approvals).toHaveLength(1);
});

it('keeps demo Deny, Undo, Mark paid and Stop consistent when Today is read again', async () => {
  window.history.replaceState({}, '', '/?demo=1');
  const api = createDemoMoneyApi({profile: 'default', storage: sessionStorage});
  const read = async () => demoTodayNeedsYou(true, await api.snapshot(), false, now);
  const initial = await read();
  const approval = initial.approvals[0].id, drive = initial.drive[0].id, bill = initial.bills[0].id;
  expect(changeDemoTodayNeedsYou('deny', approval)).toBe(true);
  expect((await read()).approvals).toEqual([]);
  expect(changeDemoTodayNeedsYou('deny', approval)).toBe(false);
  expect(changeDemoTodayNeedsYou('undo-deny', approval)).toBe(true);
  expect((await read()).approvals).toHaveLength(1);
  const undo = await markDemoTodayBillPaid(api, initial.bills[0], () => true);
  expect((await read()).bills.some(row => row.id === bill)).toBe(false);
  expect((await api.snapshot()).obligations.find(row => row.id === bill)?.status).toBe('paid');
  await undo();
  expect((await read()).bills.some(row => row.id === bill)).toBe(true);
  expect((await api.snapshot()).obligations.find(row => row.id === bill)?.status).toBe('scheduled');
  expect(changeDemoTodayNeedsYou('stop', drive)).toBe(true);
  expect((await read()).drive).toEqual([]);
  expect((await read()).approvals).toEqual([]);
  window.history.replaceState({}, '', '/?demo=stress');
  expect((await read()).drive).toHaveLength(1);
});
