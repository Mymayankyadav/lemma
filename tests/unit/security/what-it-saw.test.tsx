import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {expect, test, vi} from 'vitest';
import {canonicalZone} from '../../../src/lib/format';
import {WhatItSaw} from '../../../src/features/security/WhatItSaw';
import type {AuditLine} from '../../../src/features/security/data';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../../../src/features/security/data', () => ({securityRpc: rpc}));

const waitForRender = (check: () => void) => vi.waitFor(async () => {
  await act(async () => {});
  check();
});

async function withAudit(check: (host: HTMLElement, cache: QueryClient) => Promise<void>) {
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
    await waitForRender(() => {
      expect(cache.getQueryCache().getAll()[0]?.state.status).toBe('success');
      expect(host.querySelector('.life-security-audit') !== null ||
        host.textContent?.includes('No AI activity for these filters.')).toBe(true);
    });
    await check(host, cache);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    cache.clear();
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorActEnvironment);
  }
}

test('What it saw keeps its local day and kind filters when fetching earlier receipts', async () => {
  const day = '2026-12-06';
  const filters = {p_day: day, p_client: null, p_kind: 'life_items',
    p_time_zone: canonicalZone(new Intl.DateTimeFormat().resolvedOptions().timeZone)};
  const lines: AuditLine[] = Array.from({length: 101}, (_, i) => ({
    id: `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    at: `${day}T12:00:00Z`, client: null, tool: i === 100 ? 'life.items.read' : 'life_get',
    operation: null, outcome: 'denied', session: null,
  }));
  rpc.mockImplementation(async (_name, args) => {
    if (args.p_day !== day || args.p_kind !== 'life_items') return [];
    return args.p_before_id ? lines.slice(100) : lines.slice(0, 100);
  });
  await withAudit(async (host, cache) => {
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
    await waitForRender(() => expect(host.querySelectorAll('li')).toHaveLength(100));
    const earlier = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Show earlier activity');
    expect(earlier).toBeDefined();
    const callsBeforePaging = rpc.mock.calls.length;
    await act(async () => {
      earlier!.click();
      await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(callsBeforePaging + 1));
    });
    await act(async () => {await vi.waitFor(() => expect(cache.isFetching()).toBe(0));});
    await waitForRender(() => expect(host.querySelectorAll('li')).toHaveLength(101));
    expect(host.querySelector('li:last-child strong')?.textContent).toBe('Read Life items');
    expect(rpc.mock.lastCall?.[1]).toEqual({...filters,
      p_before_at: lines[99].at, p_before_id: lines[99].id});
    expect(Array.from(host.querySelectorAll('button')).some(button => button.textContent === 'Show earlier activity')).toBe(false);
  });
});

test('What it saw distinguishes Lookup task receipts and lists legacy handle polling under Access', async () => {
  const events = [
    {tool: 'lookup', operation: null, outcome: 'complete', title: 'Looked up a connected source'},
    {tool: 'lookup', operation: 'request', outcome: 'pending', title: 'Requested a lookup window'},
    {tool: 'access', operation: 'status', outcome: 'pending', title: 'Checked Life access'},
    {tool: 'lookup', operation: 'task_get', outcome: 'pending', title: 'Checked lookup task status'},
    {tool: 'lookup', operation: 'task_update', outcome: 'denied', title: 'Requested a lookup task update'},
    {tool: 'lookup', operation: 'task_cancel', outcome: 'cancelled', title: 'Requested a lookup task cancellation'},
    {tool: 'life.lookup', operation: null, outcome: 'served', title: 'Used lookup access'},
  ];
  const lines: AuditLine[] = events.map(({tool, operation, outcome}, index) => ({tool, operation, outcome,
    id: `10000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    at: '2026-12-06T12:00:00Z', client: null, session: null,
  }));
  rpc.mockImplementation(async (_name, {p_kind}) => {
    const tools = p_kind === 'lookup' ? ['lookup', 'life.lookup'] : [p_kind];
    return p_kind ? lines.filter(row => tools.includes(row.tool)) : lines;
  });
  await withAudit(async (host, cache) => {
    const titles = () => Array.from(host.querySelectorAll('li strong'), label => label.textContent);
    expect(titles()).toEqual(events.map(event => event.title));
    const kind = host.querySelector<HTMLSelectElement>('label:last-of-type > select')!;
    const filter = (value: string) => act(async () => {
      kind.value = value;
      kind.dispatchEvent(new Event('change', {bubbles: true}));
      await vi.waitFor(() => {
        expect(rpc.mock.lastCall?.[1]).toMatchObject({p_kind: value});
        expect(cache.isFetching()).toBe(0);
      });
    });
    await filter('access');
    await waitForRender(() => expect(titles()).toEqual(['Checked Life access']));
    await filter('lookup');
    await waitForRender(() => expect(titles()).toEqual(events.filter(event => event.tool !== 'access').map(event => event.title)));
  });
});
