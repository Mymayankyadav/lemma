import {createClient} from '@supabase/supabase-js';
import {afterEach, expect, it, vi} from 'vitest';
import {changeDemoTodayNeedsYou, demoTodayNeedsYou} from '../../../src/data/demo/todayNeedsYou';
import {emptyMoneySnapshot} from '../../../src/data/money/persona';
import {adaptLifeWorkspaceHome} from '../../../src/features/home/v7/readLifeTodayDay';
import {withTodayNeedsYou} from '../../../src/features/home/v7/todayNeedsYouRequest';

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
  expect(adaptLifeWorkspaceHome(withProjection, false)).toMatchObject(withProjection);
  expect(adaptLifeWorkspaceHome(oldSummary, false)).toMatchObject(oldSummary);
  expect(adaptLifeWorkspaceHome(oldSummary, false)).not.toHaveProperty('needsYou');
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

it('keeps demo Deny, Undo, Mark paid and Stop consistent when Today is read again', () => {
  window.history.replaceState({}, '', '/?demo=1');
  const money = moneyDemo();
  const read = () => demoTodayNeedsYou(true, money, false, now);
  const initial = read();
  const approval = initial.approvals[0].id, drive = initial.drive[0].id, bill = initial.bills[0].id;
  expect(changeDemoTodayNeedsYou('deny', approval)).toBe(true);
  expect(read().approvals).toEqual([]);
  expect(changeDemoTodayNeedsYou('deny', approval)).toBe(false);
  expect(changeDemoTodayNeedsYou('undo-deny', approval)).toBe(true);
  expect(read().approvals).toHaveLength(1);
  expect(changeDemoTodayNeedsYou('mark-paid', bill)).toBe(true);
  expect(read().bills).toEqual([]);
  expect(changeDemoTodayNeedsYou('undo-mark-paid', bill)).toBe(true);
  expect(read().bills).toHaveLength(1);
  expect(changeDemoTodayNeedsYou('stop', drive)).toBe(true);
  expect(read().drive).toEqual([]);
  expect(read().approvals).toEqual([]);
  window.history.replaceState({}, '', '/?demo=stress');
  expect(read().drive).toHaveLength(1);
});
