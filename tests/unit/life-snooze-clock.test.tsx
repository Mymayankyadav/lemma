import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {useLifeMailFeed, useLifeSnoozeWake, visibleLifeRows} from '../../src/features/life/LifeQueries';

const {reads, server} = vi.hoisted(() => ({reads: [] as string[], server: {wake: 0, lag: 500, releaseOnWakeRead: false}}));
vi.mock('../../src/data/live/client', () => ({liveClient: () => ({from: (table: string) => {
  const pending = () => Date.now() - server.lag < server.wake;
  const query = {
    select: () => query,
    order: () => query,
    maybeSingle: async () => {
      reads.push(table);
      if (server.releaseOnWakeRead && Date.now() >= server.wake) server.lag = 0;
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
  server.releaseOnWakeRead = false;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  reads.length = 0;
});

async function withMailFeed(check: (host: HTMLElement, cache: QueryClient) => Promise<void>) {
  const cache = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity}}});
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
  server.releaseOnWakeRead = true;
  await withMailFeed(async (host, cache) => {
    await act(async () => vi.advanceTimersByTimeAsync(900));
    expect(host.textContent).not.toContain('Returned parcel');
    await act(async () => vi.advanceTimersByTimeAsync(120));
    expect(cache.getQueryData(['life-v8-next-snooze', false])).toBeNull();
    expect(host.textContent).toContain('Returned parcel');
  });
});

it('reads the first feed after a deadline crossed during the initial wake check', async () => {
  server.wake = Date.now();
  server.releaseOnWakeRead = true;
  await withMailFeed(async (host, cache) => {
    await act(async () => vi.advanceTimersByTimeAsync(20));
    expect(cache.getQueryData(['life-v8-next-snooze', false])).toBeNull();
    expect(host.textContent).toContain('Returned parcel');
  });
});
