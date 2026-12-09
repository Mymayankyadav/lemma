import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMoneyApi } from '../../../src/data/money';
import type { MoneySnapshot, Obligation } from '../../../src/data/money/contract';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import { buildMoneyPersona, moneyId } from '../../../src/data/money/persona';
import { getMoneyOwnerSession, moneySessionKey } from '../../../src/data/money/session';
import { AnswerOverview } from '../../../src/features/money/AnswerOverview';
import { Bills, Budgets } from '../../../src/features/money/Commitments';
import { MoneyPrivacyProvider } from '../../../src/features/money/components';
import { envelopeTiming, groupBillCommitments } from '../../../src/features/money/commitmentsPresentation';
import { PendingMoneyChanges } from '../../../src/features/money/PendingMoneyChanges';
import { SnackbarProvider } from '../../../src/ui/v8';

vi.mock('../../../src/data/money', () => ({ getMoneyApi: vi.fn() }));
vi.mock('../../../src/data/money/session', () => ({ getMoneyOwnerSession: vi.fn(), moneySessionKey: vi.fn() }));

const originalUrl = window.location.href;
const originalMode = sessionStorage.getItem('lemma.demo');

beforeEach(() => {
  window.history.replaceState(null, '', '/?demo=1&flags=money,v8Look');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.mocked(moneySessionKey).mockReturnValue(null);
});

afterEach(() => {
  window.history.replaceState(null, '', originalUrl);
  if (originalMode === null) sessionStorage.removeItem('lemma.demo');
  else sessionStorage.setItem('lemma.demo', originalMode);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function billRow(id: number, patch: Partial<Obligation>): Obligation {
  return {
    id: moneyId(id), version: 1, label: 'Mobile plan', dueOn: '2026-11-30', amountMinor: 29_900,
    accountId: null, kind: 'bill', status: 'scheduled', autopay: false, seriesId: null, grade: 'reported', ...patch,
  };
}

async function mount(child: ReactNode, hidden = false) {
  const client = new QueryClient();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter>
    <SnackbarProvider><MoneyPrivacyProvider blur={hidden}>{child}</MoneyPrivacyProvider></SnackbarProvider>
  </MemoryRouter></QueryClientProvider>));
  return {
    host,
    close: async () => {
      await act(async () => root.unmount());
      client.clear();
      host.remove();
    },
  };
}

function button(host: Element, text: string) {
  return [...host.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.trim() === text)!;
}

describe('OS-L54 Bills', () => {
  it('puts unpaid manual bills first and totals both directions over the upcoming week', () => {
    const manual = billRow(801, {});
    const recurring = billRow(802, { autopay: true, label: 'Electricity', amountMinor: 185_000 });
    const income = billRow(803, { kind: 'income', label: 'Salary', amountMinor: 6_200_000, dueOn: '2026-12-01' });
    const paid = billRow(804, { status: 'paid', amountMinor: 10_000 });
    const later = billRow(805, { dueOn: '2026-12-06', amountMinor: 100_000 });
    const overdue = billRow(806, { dueOn: '2026-11-27', amountMinor: 2_000 });
    const groups = groupBillCommitments([manual, recurring, income, paid, later, overdue], '2026-11-28');
    expect(groups.needs).toEqual([overdue, manual]);
    expect(groups.other).toEqual([recurring, paid, income, later]);
    expect(groups).toMatchObject({ through: '2026-12-05', inMinor: 6_200_000, outMinor: 214_900 });
  });

  it('shares current and inferred bills between Overview and Bills even with a full paid history', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-28T12:25:00Z'));
    const owner = moneyId(951);
    const snapshot = { ...buildMoneyPersona(), mode: 'live' } as MoneySnapshot;
    snapshot.obligations = Array.from({ length: 50 }, (_, index) => billRow(1000 + index, {
      dueOn: '2026-10-01', status: 'paid', label: 'Historical bill',
    }));
    snapshot.series = [];
    snapshot.notices = [];
    vi.mocked(moneySessionKey).mockReturnValue(`1/${owner}/session`);

    const recurring = { version: 1, status: 'active', kind: 'expense', cadence: 'monthly', next_on: '2026-11-29', account_id: null };
    const paidSeries = moneyId(952);
    const series = [{ ...recurring, id: moneyId(953), label: 'Recurring mobile plan', amount_minor: 29_900 },
      { ...recurring, id: paidSeries, label: 'Already paid subscription', amount_minor: 40_000 }];
    const obligation = { version: 1, grade: 'reported', account_id: null, series_id: null, status: 'scheduled', autopay: false, kind: 'bill' };
    const obligations = [{ ...obligation, id: moneyId(954), label: 'Current electricity bill', amount_minor: 15_000, due_on: '2026-11-30' },
      { ...obligation, id: moneyId(955), label: 'Explicit paid occurrence', amount_minor: 40_000, due_on: '2026-11-29', status: 'paid', series_id: paidSeries },
      { ...obligation, id: moneyId(956), label: 'Salary', amount_minor: 50_000, due_on: '2026-12-01', kind: 'income' }];
    function response(data: object[]) {
      return Object.assign(Promise.resolve({ data, error: null }), {
        select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
        neq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), abortSignal: vi.fn().mockReturnThis(),
      });
    }
    const billsRead = response(obligations), seriesRead = response(series);
    const from = vi.fn(table => table === 'money_obligations' ? billsRead : seriesRead);
    vi.mocked(getMoneyOwnerSession).mockResolvedValue({ owner, client: { from }, assertCurrent: vi.fn() } as unknown as Awaited<ReturnType<typeof getMoneyOwnerSession>>);
    const { host, close } = await mount(<>
      <AnswerOverview snapshot={snapshot} invest={false} supplies={false} proposals={false}/><Bills snapshot={snapshot}/>
    </>);
    try {
      const overview = host.querySelector('.money-answer-needs')!;
      const dueFirst = () => [...host.querySelectorAll('[data-needs-action]')].map(row => row.textContent).join(' ');
      await vi.waitFor(async () => {
        await act(async () => {});
        expect(overview.textContent).toContain('Recurring mobile plan');
        expect(overview.textContent).toContain('Current electricity bill');
        expect(dueFirst()).toContain('Recurring mobile plan');
        expect(dueFirst()).toContain('Current electricity bill');
      });
      expect(overview.textContent).not.toContain('Already paid subscription');
      expect(dueFirst()).not.toContain('Already paid subscription');
      expect(host.querySelector('.money-commitment-summary')?.textContent).toContain('₹449');
      expect(host.querySelector('.money-commitment-summary')?.textContent).toContain('₹500');
      expect(from.mock.calls).toEqual([['money_obligations'], ['money_series']]);
      expect(billsRead.eq).toHaveBeenCalledWith('user_id', owner);
      expect(seriesRead.eq).toHaveBeenCalledWith('user_id', owner);
      expect(billsRead.or).toHaveBeenCalledWith('status.eq.scheduled,and(due_on.gte.2026-11-28,due_on.lte.2026-12-05)');
      expect(seriesRead.neq).toHaveBeenCalledWith('status', 'ended');
    } finally { await close(); }
  });

  it('marks a bill paid immediately in the view, restores it on Undo, and saves a confirmed change once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const snapshot = buildMoneyPersona();
    const bill = billRow(801, {});
    snapshot.obligations = [bill];
    const api = createDemoMoneyApi({ storage: { getItem: () => JSON.stringify({ state: snapshot }), setItem: () => {} } });
    vi.mocked(getMoneyApi).mockReturnValue(api);
    const command = vi.spyOn(api, 'command');
    const { host, close } = await mount(<Bills snapshot={snapshot}/>);
    try {
      const needs = () => host.querySelector('[data-needs-action]')?.textContent;
      expect(needs()).toContain(bill.label);
      await act(async () => button(host, 'Mark paid').click());
      expect(needs()).toBeUndefined();
      expect(host.textContent).toContain('Paid');
      expect((await api.snapshot()).obligations[0].status).toBe('scheduled');
      expect(command).not.toHaveBeenCalled();

      await act(async () => button(host, 'Undo').click());
      expect(needs()).toContain(bill.label);
      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      expect(command).not.toHaveBeenCalled();
      expect((await api.snapshot()).obligations[0].status).toBe('scheduled');

      await act(async () => {
        const mark = button(host, 'Mark paid');
        mark.click();
        mark.click();
      });
      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      expect(command).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        resource: 'money_obligations', operation: 'mark_paid', target: { id: bill.id }, expectedVersion: bill.version,
      }));
      expect((await api.snapshot()).obligations[0].status).toBe('paid');
      expect(button(host, 'Undo')).toBeUndefined();
    } finally { await close(); }
  });

  it.each([{ endX: 184, status: 'Paid' }, { endX: 36, status: 'Skipped' }])(
    'offers the same Undo for a swipe that shows $status',
    async ({ endX, status }) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      const snapshot = buildMoneyPersona();
      snapshot.obligations = [billRow(801, {})];
      const { host, close } = await mount(<Bills snapshot={snapshot}/>);
      try {
        const row = host.querySelector('[data-needs-action] .v8-list-main')!;
        const pointer = { pointerId: 11, pointerType: 'touch', isPrimary: true, bubbles: true, clientY: 100 };
        await act(async () => {
          row.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, clientX: 110 }));
          row.dispatchEvent(new PointerEvent('pointermove', { ...pointer, clientX: endX }));
          row.dispatchEvent(new PointerEvent('pointerup', { ...pointer, clientX: endX }));
        });
        expect(host.querySelector('[data-needs-action]')).toBeNull();
        expect(host.querySelector('.money-commitment-list')?.textContent).toContain(status);
        await act(async () => button(host, 'Undo').click());
        expect(host.querySelector('[data-needs-action]')?.textContent).toContain('Mobile plan');
        await act(async () => vi.advanceTimersByTimeAsync(5_000));
        expect(getMoneyApi).not.toHaveBeenCalled();
      } finally { await close(); }
    },
  );

  it.each([
    { operation: 'mark_paid', status: 'paid', swipe: false },
    { operation: 'skip', status: 'skipped', swipe: true },
  ] as const)('records an inferred recurring bill as $status and resumes a failed write without creating twice', async ({ operation, status, swipe }) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(new Date('2026-11-28T12:25:00Z'));
    const snapshot = buildMoneyPersona();
    snapshot.obligations = [];
    snapshot.series = [{
      id: moneyId(901), version: 1, label: 'Recurring mobile plan', kind: 'expense', cadence: 'monthly',
      amountMinor: 29_900, nextOn: '2026-11-29', status: 'active', accountId: null,
    }];
    const api = createDemoMoneyApi({ storage: { getItem: () => JSON.stringify({ state: snapshot }), setItem: () => {} } });
    vi.mocked(getMoneyApi).mockReturnValue(api);
    const write = api.command.bind(api);
    let fail = true;
    const command = vi.spyOn(api, 'command').mockImplementation(request => {
      if (request.operation === operation && fail) {
        fail = false;
        return Promise.reject(new Error('Connection interrupted'));
      }
      return write(request);
    });
    const { host, close } = await mount(<><PendingMoneyChanges snapshot={snapshot}/><Bills snapshot={snapshot}/></>);
    try {
      const needs = () => host.querySelector('[data-needs-action]');
      const bill = () => {
        if (!swipe) { button(host, 'Mark paid').click(); return; }
        const row = needs()!.querySelector('.v8-list-main')!;
        const pointer = { pointerId: 12, pointerType: 'touch', isPrimary: true, bubbles: true, clientY: 100 };
        row.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, clientX: 110 }));
        row.dispatchEvent(new PointerEvent('pointermove', { ...pointer, clientX: 35 }));
        row.dispatchEvent(new PointerEvent('pointerup', { ...pointer, clientX: 35 }));
      };
      expect(needs()?.textContent).toContain('Recurring mobile plan');
      expect(needs()?.textContent).toContain('Due in 1 day');
      expect(host.querySelector('.money-commitment-summary')?.textContent).toContain('₹299');

      await act(async () => bill());
      expect(needs()).toBeNull();
      await act(async () => button(host, 'Undo').click());
      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      expect(needs()?.textContent).toContain('Recurring mobile plan');
      expect(command).not.toHaveBeenCalled();

      await act(async () => bill());
      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      expect(command.mock.calls.map(([request]) => request.operation)).toEqual(['create', operation]);
      const [create, transition] = command.mock.calls.map(([request]) => request);
      expect(create).toMatchObject({ resource: 'money_obligations', expectedVersion: 0, patch: { dueOn: '2026-11-29', amountMinor: 29_900 } });
      expect(transition).toMatchObject({ resource: 'money_obligations', target: create.target, expectedVersion: 1 });
      expect((await api.snapshot()).obligations).toMatchObject([{ id: create.target.id, status: 'scheduled', version: 1 }]);
      expect(button(host, 'Retry save')).toBeDefined();

      await act(async () => button(host, 'Retry save').click());
      expect(command.mock.calls.map(([request]) => request.operation)).toEqual(['create', operation, operation]);
      expect(command.mock.calls[2][0]).toEqual(transition);
      const saved = await api.snapshot();
      expect(saved.obligations).toMatchObject([{ id: create.target.id, status, version: 2 }]);
      const regrouped = groupBillCommitments(saved.obligations, '2026-11-28', saved.series, saved.mode);
      expect(regrouped.needs).toEqual([]);
      expect(regrouped.outMinor).toBe(0);
    } finally { await close(); }
  });
});

describe('OS-L54 Budgets', () => {
  it('uses civil period boundaries and elapsed days for fixed and recurring envelopes', () => {
    expect(envelopeTiming('week', '2026-11-28')).toEqual({
      fromOn: '2026-11-23', toOn: '2026-11-29', pace: 6 / 7, daysLeft: 1,
    });
    expect(envelopeTiming('month', '2026-11-28')).toEqual({
      fromOn: '2026-11-01', toOn: '2026-11-30', pace: 28 / 30, daysLeft: 2,
    });
    expect(envelopeTiming('2024-02', '2024-03-01')).toEqual({
      fromOn: '2024-02-01', toOn: '2024-02-29', pace: 1, daysLeft: 0,
    });
    expect(envelopeTiming('year', '2024-01-01')).toEqual({
      fromOn: '2024-01-01', toOn: '2024-12-31', pace: 1 / 366, daysLeft: 365,
    });
  });

  it('renders the envelope pace and opens the category and exact period in local navigation state', async () => {
    const snapshot = buildMoneyPersona();
    const envelope = snapshot.envelopes[0];
    function Destination() {
      const { pathname, state, search } = useLocation();
      return <output>{JSON.stringify({ pathname, state, search })}</output>;
    }
    const { host, close } = await mount(<><Budgets snapshot={snapshot}/><Destination/></>);
    try {
      expect(host.textContent).toContain('124% spent · 93% of period elapsed');
      const open = [...host.querySelectorAll<HTMLButtonElement>('.money-budget-card button')].find(item => item.textContent?.includes(envelope.label))!;
      await act(async () => open.click());
      expect(JSON.parse(host.querySelector('output')!.textContent!)).toEqual({
        pathname: '/money/spend', search: '', state: { moneyEntryCategoryId: envelope.categoryId,
          moneyEntryRange: { fromOn: '2026-11-01', toOn: '2026-11-30' } },
      });
    } finally { await close(); }
  });

  it('keeps amounts and derived spending pace out of hidden Money screens', async () => {
    const snapshot: MoneySnapshot = buildMoneyPersona();
    const { host, close } = await mount(<><Budgets snapshot={snapshot}/><Bills snapshot={snapshot}/></>, true);
    try {
      expect(host.textContent).toContain('Amount hidden');
      expect(host.textContent).not.toMatch(/₹(?:1,240|1,000|62,000)|124% spent|Over budget/);
      expect(host.querySelector('.money-envelope-track')).toBeNull();
    } finally { await close(); }
  });
});
