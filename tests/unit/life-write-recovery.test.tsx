import {defaultScheduler, notifyManager, QueryClient, QueryClientProvider, useInfiniteQuery, useQuery} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {publishAuth} from '../../src/data/authBoundary';
import {applyLifeRowAction} from '../../src/data/life/rowActions';
import {useLifeActions} from '../../src/features/life/LifeActions';
import {LifePendingWrites} from '../../src/features/life/pendingWrites';
import {applySavedMemoryChange} from '../../src/features/life/memory/memories';
import {useLifeStoredUndo} from '../../src/features/life/storedUndo';
import {SnackbarProvider, useUndo} from '../../src/ui/v8';

const {rpc} = vi.hoisted(() => ({rpc: vi.fn()}));
vi.mock('../../src/data/live/client', () => ({liveClient: () => ({rpc})}));
const mail = {id: '57010000-0000-4000-8000-000000000003', subject: 'Saved mail', snippet: '', received_at: '2026-12-08T08:00:00Z', source: null};
const memory = {id: '57010000-0000-4000-8000-000000000004', title: 'Saved memory', body: 'Owner text',
  category_id: null, updated_at: '2026-12-08T08:00:00Z'};
let removed: boolean;
let failures: number;
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

function RecoveryView({stored = false}: {stored?: boolean}) {
  const feed = useInfiniteQuery({queryKey: ['life-v8-mail', false, 'All', ''], initialPageParam: 0,
    queryFn: async () => removed ? [] : [mail], getNextPageParam: () => undefined});
  const saved = useQuery({queryKey: ['life-memories', false], queryFn: async () => removed ? [] : [memory]});
  const actions = useLifeActions(false, 'UTC');
  const runUndo = useUndo();
  const {operation} = useLifeStoredUndo(false, ['life-memories', false]);
  return <><LifePendingWrites/>{stored ? saved.data?.map(row => <button key={row.id} onClick={() =>
    runUndo(operation('Memory deleted', () => applySavedMemoryChange(false, row, {type: 'delete'}), 'memory:' + row.id))}>Delete memory</button>) :
    feed.data?.pages.flat().map(row => <button key={row.id} onClick={() => actions.perform({kind: 'mail', row}, {type: 'done'})}>Done</button>)}</>;
}
async function render(key: string, stored = false) {
  await act(async () => root.render(<QueryClientProvider client={cache}><SnackbarProvider>
    <RecoveryView key={key} stored={stored}/>
  </SnackbarProvider></QueryClientProvider>));
}
function control(text: string) {
  return [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === text);
}
async function click(text: string) {await act(async () => control(text)!.click());}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  history.replaceState(null, '', '/?demo=0');
  publishAuth({id: 'recovery-owner'});
  notifyManager.setScheduler(queueMicrotask);
  removed = false; failures = 1;
  rpc.mockReset().mockImplementation(async (name, params) => {
    if (name.startsWith('life_undo')) {removed = false; return {data: true, error: null, status: 200};}
    removed = true;
    if (failures-- > 0) return {error: {message: 'Response lost'}, status: 0};
    return {data: {status: 'applied', actionNo: 731, operationId: params.p.operationId}, error: null, status: 200};
  });
  cache = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: Infinity}}});
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); cache.clear(); host.remove();
  notifyManager.setScheduler(defaultScheduler); vi.useRealTimers(); vi.unstubAllGlobals();
  sessionStorage.clear(); history.replaceState(null, '', '/');
});

describe('Life unconfirmed write recovery', () => {
  it.each([false, true])('recovers the receipt after a committed %s row disappears and the route remounts, then undoes it once', async stored => {
    await render('before', stored);
    await click(stored ? 'Delete memory' : 'Done');
    expect(removed).toBe(true);
    expect(control(stored ? 'Delete memory' : 'Done')).toBeUndefined();
    expect(control('Retry confirmation')).toBeDefined();
    const original = rpc.mock.calls[0];
    await render('different-life-route', stored);
    await click('Retry confirmation');
    expect(rpc.mock.calls[1]).toEqual(original);
    expect(control('Undo confirmed change')).toBeDefined();
    await render('return-to-life', stored);
    await act(async () => {control('Undo confirmed change')!.click(); control('Undo')!.click();});
    expect(rpc.mock.calls.filter(([name]) => name.startsWith('life_undo'))).toHaveLength(1);
    expect(removed).toBe(false);
    expect(control(stored ? 'Delete memory' : 'Done')).toBeDefined();
  });

  it('does not expose or retry another account’s unresolved command', async () => {
    await render('before'); await click('Done');
    expect(control('Retry confirmation')).toBeDefined();
    await act(async () => publishAuth({id: 'different-recovery-owner'}));
    expect(control('Retry confirmation')).toBeUndefined();
    expect(host.textContent).not.toContain('Awaiting confirmation');
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('replays the original Snooze after its selected time and still rejects a new past Snooze', async () => {
    vi.useFakeTimers(); vi.setSystemTime('2026-12-08T08:00:00Z');
    const action = {type: 'snooze', until: '2026-12-08T08:01:00Z'} as const;
    await expect(applyLifeRowAction(false, {kind: 'mail', id: mail.id}, action)).rejects.toThrow('before this change was confirmed');
    vi.setSystemTime('2026-12-08T08:02:00Z');
    const receipt = await applyLifeRowAction(false, {kind: 'mail', id: mail.id}, action);
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
    await receipt.undo();
    await expect(applyLifeRowAction(false, {kind: 'mail', id: mail.id}, action)).rejects.toThrow('future');
    expect(rpc).toHaveBeenCalledTimes(3);
  });

  it('keeps the operation ID after a malformed success response and a thrown network failure', async () => {
    rpc.mockReset().mockResolvedValueOnce({data: null, error: null, status: 200}).mockRejectedValueOnce(new TypeError('Fetch failed'))
      .mockResolvedValueOnce({data: {status: 'applied', actionNo: 731}, error: null, status: 200});
    const write = () => applyLifeRowAction(false, {kind: 'mail', id: mail.id}, {type: 'done'});
    await expect(write()).rejects.toThrow('before this change was confirmed');
    await expect(write()).rejects.toThrow('before this change was confirmed');
    await write();
    expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
    expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[2]);
  });
});
