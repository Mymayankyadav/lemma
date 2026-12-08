import {focusManager, QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {useLifeMailFeed, useLifeSnoozeWake, visibleLifeRows} from '../../src/features/life/LifeQueries';

const {reads, server} = vi.hoisted(() => ({reads: [] as string[], server: {wake: 0, lag: 500, wakeReadDelay: 0, wakeErrors: 0}}));
vi.mock('../../src/data/live/client', () => ({liveClient: () => ({from: (table: string) => {
  const pending = () => Date.now() - server.lag < server.wake;
  const query = {
    select: () => query,
    order: () => query,
    maybeSingle: async () => {
      reads.push(table);
      if (server.wakeErrors > 0) {
        server.wakeErrors--;
        return {data: null, error: {message: 'Temporary read failure'}};
      }
      if (server.wakeReadDelay) {
        await new Promise(resolve => setTimeout(resolve, server.wakeReadDelay));
      }
      return {data: {snoozed_until: pending() ? new Date(server.wake).toISOString() : null}, error: null};
    },
    range: async () => {
      reads.push(table);
      return {data: pending() ? [] : [{id: 'returned-mail', subject: 'Returned parcel', snippet: '', received_at: new Date().toISOString()}], error: null};
    },
  };
  return query;
}})}));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({now: new Date('2026-12-08T08:00:00Z')});
  server.wake = Date.now() + 1_000;
  server.lag = 500;
  server.wakeReadDelay = 0;
  server.wakeErrors = 0;
});

afterEach(() => {
  focusManager.setFocused(undefined);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  reads.length = 0;
});

async function withMailFeed(check: (host: HTMLElement, cache: QueryClient) => Promise<void>, retry: false | number = false) {
  const cache = new QueryClient({defaultOptions: {queries: {retry, retryDelay: 50, gcTime: Infinity, staleTime: 30_000}}});
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  function Feed() {
    const mail = useLifeMailFeed(false, 'All');
    useLifeSnoozeWake(false);
    return <div>{visibleLifeRows(mail.data).map(row => <p key={row.id}>{row.subject}</p>)}</div>;
  }
  try {
    await act(async () => root.render(<QueryClientProvider client={cache}><Feed/></QueryClientProvider>));
    await check(host, cache);
  } finally {
    await act(async () => root.unmount());
    cache.clear();
    host.remove();
  }
}

it('retries a transient initial wake failure and returns due mail without navigation', async () => {
  server.wakeErrors = 1;
  server.lag = 0;
  await withMailFeed(async (host, cache) => {
    await act(async () => vi.advanceTimersByTimeAsync(60));
    expect(reads).toEqual(['life_next_snooze_v', 'life_next_snooze_v', 'life_mail_triage_v']);
    expect(cache.getQueryData(['life-v8-next-snooze', false])).toBe(new Date(server.wake).toISOString());
    expect(host.textContent).not.toContain('Returned parcel');
    await act(async () => vi.advanceTimersByTimeAsync(970));
    expect(host.textContent).toContain('Returned parcel');
  }, 1);
});

it('rechecks an unchanged live wake timestamp until the server releases the snoozed item', async () => {
  await withMailFeed(async (host, cache) => {
    await act(async () => vi.advanceTimersByTimeAsync(1_010));
    expect(host.textContent).not.toContain('Returned parcel');
    expect(cache.getQueryData(['life-v8-next-snooze', false])).toBe(new Date(server.wake).toISOString());
    expect(reads.filter(table => table === 'life_next_snooze_v')).toHaveLength(2);
    await act(async () => vi.advanceTimersByTimeAsync(1_510));
    expect(host.textContent).toContain('Returned parcel');
    expect(cache.getQueryData(['life-v8-next-snooze', false])).toBeNull();
    const completed = reads.length;
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(reads).toHaveLength(completed);
  });
});

it('refreshes the feed after the server crosses the deadline during the wake check', async () => {
  await withMailFeed(async (host, cache) => {
    server.wakeReadDelay = 600;
    await act(async () => vi.advanceTimersByTimeAsync(1_010));
    expect(host.textContent).not.toContain('Returned parcel');
    await act(async () => vi.advanceTimersByTimeAsync(610));
    expect(cache.getQueryData(['life-v8-next-snooze', false])).toBeNull();
    expect(host.textContent).toContain('Returned parcel');
  });
});

it('returns a due row when the server crosses the deadline during a focus refetch', async () => {
  server.wake = Date.now() + 36_000;
  focusManager.setFocused(false);
  await withMailFeed(async (host, cache) => {
    await act(async () => vi.advanceTimersByTimeAsync(31_000));
    expect(host.textContent).not.toContain('Returned parcel');
    server.lag = -4_500;
    server.wakeReadDelay = 600;
    await act(async () => {
      focusManager.setFocused(true);
      await vi.advanceTimersByTimeAsync(620);
    });
    expect(cache.getQueryData(['life-v8-next-snooze', false])).toBeNull();
    expect(host.textContent).toContain('Returned parcel');
  });
});

it('reads the first feed after a deadline crossed during the initial wake check', async () => {
  server.wake = Date.now();
  server.wakeReadDelay = 600;
  await withMailFeed(async (host, cache) => {
    expect(reads).toEqual(['life_next_snooze_v']);
    await act(async () => vi.advanceTimersByTimeAsync(620));
    expect(cache.getQueryData(['life-v8-next-snooze', false])).toBeNull();
    expect(host.textContent).toContain('Returned parcel');
  });
});

it('returns a snoozed row when a background refresh observes the wake before its timer runs', async () => {
  await withMailFeed(async (host, cache) => {
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(cache.getQueryData(['life-v8-next-snooze', false])).toBe(new Date(server.wake).toISOString());
    server.wakeReadDelay = 100;
    let refreshing!: Promise<void>;
    await act(async () => {
      refreshing = cache.invalidateQueries();
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(host.textContent).not.toContain('Returned parcel');
    // PostgreSQL reaches the deadline while the browser is still waiting for its timer.
    server.lag = -600;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
      await refreshing;
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(cache.getQueryData(['life-v8-next-snooze', false])).toBeNull();
    expect(Date.now()).toBeLessThan(server.wake);
    expect(host.textContent).toContain('Returned parcel');
  });
});
