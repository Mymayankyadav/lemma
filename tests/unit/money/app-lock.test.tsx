import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import MoneyCalendar from '../../../src/app/v7/MoneyCalendar';
import { publishAuth } from '../../../src/data/authBoundary';
import { buildMoneyPersona } from '../../../src/data/money/persona';
import { todayCardFromSnapshot } from '../../../src/data/money/value';
import { MoneyTodayCard } from '../../../src/features/money/MoneyTodayCard';
import { confirmMoneyAccess } from '../../../src/features/money/appLock';

it('hides unlocked financial summaries again after backgrounding and refuses an older account’s confirmation', async () => {
  const previousUrl = window.location.href;
  window.history.replaceState(null, '', '/?demo=0&flags=money');
  const ownerA = 'money-lock-owner-a', ownerB = 'money-lock-owner-b';
  const key = (owner: string) => `lemma.money.web-lock.v1.${owner}`;
  for (const [owner, byte] of [[ownerA, 'a'], [ownerB, 'b']]) {
    localStorage.setItem(key(owner), JSON.stringify({ salt: btoa(byte.repeat(16)), check: btoa(byte.repeat(32)), failures: 0, retryAt: 0 }));
  }
  publishAuth({ id: ownerA });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
  const snapshot = buildMoneyPersona();
  snapshot.mode = 'live';
  snapshot.settings.blurAmounts = false;
  const query = new QueryClient();
  query.setQueryData(['money', ownerA, 'snapshot'], snapshot);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={query}><MemoryRouter>
      <MoneyTodayCard card={todayCardFromSnapshot(snapshot)}/>
      <MoneyCalendar date="2026-11-30" view="day" firstDay={1}/>
    </MemoryRouter></QueryClientProvider>));
    expect(host.querySelector('a[href="/money/bills"]')?.textContent).toBe('Unlock Money to see dates');
    expect(host.textContent).not.toMatch(/₹550|Electricity/);

    await act(async () => { expect(await confirmMoneyAccess(async () => true)).toBe(true); });
    const dates = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Show money dates');
    expect(dates).toBeDefined();
    await act(async () => dates!.click());
    const today = host.querySelector('.money-today-card');
    expect(today?.textContent).toContain('≈ ₹550 safe today');
    expect(today?.textContent).toContain('≈ ₹3,300 until Thu 3 Dec');
    expect(host.querySelector('a[href="/money/bills"]')?.textContent).toContain('Electricity');

    await act(async () => {
      visibility.mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      now.mockReturnValue(1_120_001);
      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(host.querySelector('a[href="/money/bills"]')?.textContent).toBe('Unlock Money to see dates');
    expect(host.textContent).not.toMatch(/₹550|Electricity/);

    await act(async () => {
      let approve!: (value: boolean) => void;
      const pending = new Promise<boolean>(resolve => { approve = resolve; });
      const confirmation = confirmMoneyAccess(() => pending);
      publishAuth({ id: ownerB });
      approve(true);
      expect(await confirmation).toBe(false);
    });
    expect(host.querySelector('a[href="/money/bills"]')?.textContent).toBe('Unlock Money to see dates');
    expect(host.textContent).not.toMatch(/₹550|Electricity/);
  } finally {
    await act(async () => root.unmount());
    query.clear();
    host.remove();
    publishAuth(null);
    for (const owner of [ownerA, ownerB]) localStorage.removeItem(key(owner));
    window.history.replaceState(null, '', previousUrl);
    visibility.mockRestore();
    now.mockRestore();
    vi.unstubAllGlobals();
  }
});
