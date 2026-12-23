import { afterEach, expect, it, vi } from 'vitest';
import { liveClient } from '../../../src/data/live/client';
import { createDemoTaskApi } from '../../../src/data/tasks/demo';
import { createLiveTaskApi } from '../../../src/data/tasks/live';
import type { TaskQuery } from '../../../src/data/tasks/contract';

vi.mock('../../../src/data/live/client', () => ({liveClient: vi.fn()}));

const query: TaskQuery = {status: ['completed'], completedSince: '2026-12-23T00:00:00+05:30', limit: 1};
afterEach(() => { vi.useRealTimers(); sessionStorage.clear(); });

it('counts tasks finished since local midnight, including midnight, before paging', async () => {
  vi.useFakeTimers();
  const api = createDemoTaskApi();
  vi.setSystemTime(new Date('2026-12-22T18:29:59.999Z'));
  await api.updateTask('demo-task-1', 1, {status: 'completed'});
  vi.setSystemTime(new Date('2026-12-22T18:30:00Z'));
  await api.updateTask('demo-task-2', 1, {status: 'completed'});
  await api.updateTask('demo-task-3', 1, {status: 'completed'});
  const first = await api.listTasks(query);
  expect(first.total).toBe(2);
  expect(first.nextCursor).toBeTruthy();
  const next = {...query, cursor: first.nextCursor};
  const last = await api.listTasks(next);
  expect(last.total).toBe(2);
  expect([...first.items, ...last.items].map(t => t.id).sort()).toEqual(['demo-task-2','demo-task-3']);
  await expect(api.listTasks({...next, completedSince: undefined})).rejects.toMatchObject({code:'invalid'});
});

it('uses the same inclusive server filter on the total and the rows', async () => {
  const request = {
    select: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), gte: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), count: 0, data: [], error: null,
  };
  vi.mocked(liveClient).mockReturnValue({from: () => request} as never);
  const api = createLiveTaskApi();
  await expect(api.listTasks(query)).resolves.toEqual({items:[], total:0, nextCursor:null});
  expect(request.gte.mock.calls).toEqual(Array(2).fill(['completed_at', query.completedSince]));
  for (const client of [api, createDemoTaskApi()]) {
    await expect(client.listTasks({completedSince:'2026-12-23'})).rejects.toMatchObject({code:'invalid'});
  }
});

it('keeps cached days separate and invalidates all of them when task details change', async () => {
  const {QueryClient} = await import('@tanstack/react-query');
  const {publishAuth} = await import('../../../src/data/authBoundary');
  const {bindNotebookCalls,observeTaskCall} = await import('../../../src/data/sync/notebookCalls');
  const client = new QueryClient({defaultOptions:{queries:{staleTime:Infinity}}});
  const loader = vi.fn(async () => 'first').mockResolvedValueOnce('yesterday').mockResolvedValueOnce('today');
  window.history.replaceState(null,'','/?demo=0&flags=v6Shell');
  publishAuth({id:'owner-a'});
  bindNotebookCalls(client);
  try {
    const yesterday = {...query, completedSince:'2026-12-22T00:00:00+05:30'};
    expect(await observeTaskCall('listTasks',[yesterday],loader)).toBe('yesterday');
    expect(await observeTaskCall('listTasks',[query],loader)).toBe('today');
    expect(await observeTaskCall('listTasks',[query],loader)).toBe('today');
    await observeTaskCall('updateTaskExtra',[],async () => ({}));
    await vi.waitFor(() => expect(client.getQueryCache().findAll({queryKey:['tasks']})
      .filter(q => q.state.isInvalidated)).toHaveLength(2));
  } finally {
    bindNotebookCalls();
    publishAuth(null);
    client.clear();
    window.history.replaceState(null,'','/');
  }
});
