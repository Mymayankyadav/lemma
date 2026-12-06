import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {expect, test, vi} from 'vitest';
import {WhatItSaw} from '../../../src/features/security/WhatItSaw';
import type {AuditLine} from '../../../src/features/security/data';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../../../src/features/security/data', () => ({securityRpc: rpc}));

test('What it saw keeps its local day and kind filters when fetching earlier receipts', async () => {
  const day = '2026-12-06';
  const filters = {p_day: day, p_client: null, p_kind: 'life_items',
    p_time_zone: new Intl.DateTimeFormat().resolvedOptions().timeZone};
  const lines: AuditLine[] = Array.from({length: 101}, (_, i) => ({
    id: `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    at: `${day}T12:00:00Z`, client: null, tool: i === 100 ? 'life.items.read' : 'life_get',
    operation: null, outcome: 'denied', session: null,
  }));
  rpc.mockImplementation(async (_name, args) => {
    if (args.p_day !== day || args.p_kind !== 'life_items') return [];
    return args.p_before_id ? lines.slice(100) : lines.slice(0, 100);
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const cache = new QueryClient({defaultOptions: {queries: {retry: false}}});
  const priorActEnvironment = Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  try {
    await act(async () => root.render(<QueryClientProvider client={cache}>
      <WhatItSaw connections={[]} generation={1} demo={false}/>
    </QueryClientProvider>));
    await act(async () => {await vi.waitFor(() => expect(cache.getQueryCache().getAll()[0]?.state.status).toBe('success'));});
    const date = host.querySelector('input[type="date"]')!;
    const kind = host.querySelector<HTMLSelectElement>('label:last-of-type > select')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(date, day);
      date.dispatchEvent(new Event('input', {bubbles: true}));
      kind.value = 'life_items';
      kind.dispatchEvent(new Event('change', {bubbles: true}));
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(rpc.mock.lastCall?.[1]).toEqual({...filters, p_before_at: null, p_before_id: null});
        expect(cache.isFetching()).toBe(0);
      });
    });
    expect(host.querySelectorAll('li')).toHaveLength(100);
    const earlier = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Show earlier activity');
    expect(earlier).toBeDefined();
    const callsBeforePaging = rpc.mock.calls.length;
    await act(async () => {
      earlier!.click();
      await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(callsBeforePaging + 1));
    });
    await act(async () => {await vi.waitFor(() => expect(cache.isFetching()).toBe(0));});
    expect(host.querySelectorAll('li')).toHaveLength(101);
    expect(host.querySelector('li:last-child strong')?.textContent).toBe('Read Life items');
    expect(rpc.mock.lastCall?.[1]).toEqual({...filters,
      p_before_at: lines[99].at, p_before_id: lines[99].id});
    expect(Array.from(host.querySelectorAll('button')).some(button => button.textContent === 'Show earlier activity')).toBe(false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    cache.clear();
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorActEnvironment);
  }
});
