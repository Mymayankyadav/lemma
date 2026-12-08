import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMoneyApi } from '../../../src/data/money';
import type { MoneySnapshot, Obligation } from '../../../src/data/money/contract';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import { buildMoneyPersona, moneyId } from '../../../src/data/money/persona';
import { Bills, Budgets } from '../../../src/features/money/Commitments';
import { MoneyPrivacyProvider } from '../../../src/features/money/components';
import { envelopeTiming, groupBillCommitments } from '../../../src/features/money/commitmentsPresentation';
import { SnackbarProvider } from '../../../src/ui/v8';

vi.mock('../../../src/data/money', () => ({ getMoneyApi: vi.fn() }));

const originalUrl = window.location.href;
const originalMode = sessionStorage.getItem('lemma.demo');

beforeEach(() => {
  window.history.replaceState(null, '', '/?demo=1&flags=money,v8Look');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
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
