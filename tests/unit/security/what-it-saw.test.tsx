import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {expect, test, vi} from 'vitest';
import {WhatItSaw} from '../../../src/features/security/WhatItSaw';
import type {AuditLine} from '../../../src/features/security/data';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../../../src/features/security/data', () => ({securityRpc: rpc}));

test('What it saw exposes every receipt beyond the first hundred with the returned cursor', async () => {
  const lines: AuditLine[] = Array.from({length: 101}, (_, i) => ({
    id: `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    at: '2026-12-06T12:00:00Z', client: null, tool: 'life_get', operation: null, outcome: 'denied', session: null,
  }));
  rpc.mockImplementation(async (_name, args) => args.p_before_id ? lines.slice(100) : lines.slice(0, 100));
  const host = document.createElement('div');
  const root = createRoot(host);
  const cache = new QueryClient({defaultOptions: {queries: {retry: false}}});
  const priorActEnvironment = Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  try {
    await act(async () => root.render(<QueryClientProvider client={cache}>
      <WhatItSaw connections={[]} generation={1} demo={false}/>
    </QueryClientProvider>));
    await act(async () => {await vi.waitFor(() => expect(cache.getQueryCache().getAll()[0]?.state.status).toBe('success'));});
    expect(host.querySelectorAll('li')).toHaveLength(100);
    const earlier = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Show earlier activity');
    expect(earlier).toBeDefined();
    await act(async () => {
      earlier!.click();
      await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
    });
    await act(async () => {await vi.waitFor(() => expect(cache.isFetching()).toBe(0));});
    expect(host.querySelectorAll('li')).toHaveLength(101);
    expect(rpc.mock.calls[1][1]).toEqual({p_day: null, p_client: null, p_kind: null,
      p_before_at: lines[99].at, p_before_id: lines[99].id});
    expect(Array.from(host.querySelectorAll('button')).some(button => button.textContent === 'Show earlier activity')).toBe(false);
  } finally {
    await act(async () => root.unmount());
    cache.clear();
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorActEnvironment);
  }
});
