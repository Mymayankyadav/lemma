import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, expect, it, vi} from 'vitest';
import {useLifeMailFeed, useLifeSnoozeWake, visibleLifeRows} from '../../src/features/life/LifeQueries';

const {reads, server} = vi.hoisted(() => ({reads: [] as string[], server: {wake: 0, lag: 500, wakeReadDelay: 0}}));
vi.mock('../../src/data/live/client', () => ({liveClient: () => ({from: (table: string) => {
  const pending = () => Date.now() - server.lag < server.wake;
  const query = {
    select: () => query,
    order: () => query,
    maybeSingle: async () => {
      reads.push(table);
      if (Date.now() >= server.wake && server.wakeReadDelay) {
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

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  reads.length = 0;
});

it.each([
  {name: 'rechecks an unchanged live wake until the server releases the item', wakeReadDelay: 0},
  {name: 'returns the item when the wake read crosses the server boundary', wakeReadDelay: 600},
])('$name', async ({wakeReadDelay}) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({now: new Date('2026-12-08T08:00:00Z')});
  server.wake = Date.now() + 1_000;
  server.wakeReadDelay = wakeReadDelay;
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
  } finally {
    await act(async () => root.unmount());
    cache.clear();
    host.remove();
  }
});
