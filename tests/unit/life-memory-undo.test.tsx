import {defaultScheduler, notifyManager, QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {publishAuth} from '../../src/data/authBoundary';
import {MemoryProposals} from '../../src/features/life/memory/Proposals';
import {LifePendingWrites} from '../../src/features/life/pendingWrites';
import {applyMemoryProposal, listMemoryProposals, loadCategories, loadMemories, undoMemoryProposal}
  from '../../src/features/life/memory/memories';
import {SnackbarProvider} from '../../src/ui/v8';

const {rpc, from, query} = vi.hoisted(() => {
  const query = {select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), limit: vi.fn()};
  return {rpc: vi.fn(), from: vi.fn(() => query), query};
});
vi.mock('../../src/data/live/client', () => ({liveClient: () => ({rpc, from})}));
vi.mock('../../src/flags', () => ({isFlagOn: (flag: string) => flag === 'v8Look'}));

let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  notifyManager.setScheduler(queueMicrotask);
  localStorage.clear();
  sessionStorage.clear();
  rpc.mockReset();
  publishAuth({id: 'memory-test-owner'});
  window.history.replaceState(null, '', '/?demo=1');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false}}});
});

afterEach(async () => {
  await act(async () => root.unmount());
  notifyManager.setScheduler(defaultScheduler);
  cache.clear();
  host.remove();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  publishAuth(null);
  vi.useRealTimers();
});

function button(label: string, parent: ParentNode = host) {
  return Array.from(parent.querySelectorAll('button')).find(element =>
    (element.getAttribute('aria-label') ?? element.textContent)?.trim() === label);
}

async function click(label: string, parent: ParentNode = host) {
  await act(async () => button(label, parent)!.click());
}

async function editSuggestion(title: string) {
  await click(`Actions for ${title}`);
  await click('Edit', host.querySelector('[role="menu"]')!);
}

async function render() {
  const categories = await loadCategories(true);
  await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter><SnackbarProvider>
    <MemoryProposals demo offline={false} categories={categories} onCreate={() => {}}/>
  </SnackbarProvider></MemoryRouter></QueryClientProvider>));
  expect(button('Keep memory')).toBeDefined();
}

async function setField(element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')?.set;
  await act(async () => {
    setter?.call(element, value);
    element.dispatchEvent(new Event('input', {bubbles: true}));
    element.dispatchEvent(new Event('change', {bubbles: true}));
  });
}

describe('Life Memory decisions with Undo', () => {
  it.each([
    {label: 'Keep memory', early: false}, {label: 'Dismiss', early: false},
    {label: 'Keep edited memory', early: false}, {label: 'Keep memory', early: true},
  ])('preserves Undo for a slow live $label (requested early: $early)', async ({label, early}) => {
    vi.useFakeTimers();
    history.replaceState(null, '', '/?demo=0');
    publishAuth({id: 'memory-owner'});
    const proposal = {id: 'slow-memory', title: 'Lecture notes', payload: {body: 'Keep annotated lectures.'}};
    let suggestions = [proposal];
    query.limit.mockImplementation(async () => ({data: suggestions, error: null}));
    rpc.mockImplementation(async name => {
      if (name === 'life_apply_memory_proposal') {
        await new Promise(resolve => setTimeout(resolve, 6000));
        suggestions = [];
      } else suggestions = [proposal];
      return {data: true, error: null, status: 200};
    });
    await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter><SnackbarProvider>
      <LifePendingWrites/><MemoryProposals demo={false} offline={false} categories={[]} onCreate={() => {}}/>
    </SnackbarProvider></MemoryRouter></QueryClientProvider>));
    if (label === 'Keep edited memory') {
      await editSuggestion(proposal.title);
      const editor = host.querySelector('dialog[open]')!;
      await setField(editor.querySelector('input')!, 'Edited lecture notes');
      await click(label, editor);
    } else await click(label);
    if (early) await click('Undo');
    await act(async () => {await vi.advanceTimersByTimeAsync(6000);});
    if (early) expect(button('Undo')).toBeUndefined();
    else {
      expect(button('Keep memory')).toBeUndefined();
      expect(host.querySelector('.v8-snackbar-message')?.textContent).toBe(label === 'Dismiss' ? 'Suggestion dismissed' : 'Memory kept');
      expect(button('Undo')).toBeDefined();
      await act(async () => {await vi.advanceTimersByTimeAsync(4999);});
      await click('Undo');
    }
    expect(button('Keep memory')).toBeDefined();
    expect(rpc.mock.calls.filter(([name]) => name === 'life_undo_memory_proposal')).toHaveLength(1);
    expect(rpc.mock.calls[1][1]).toEqual({p_id: proposal.id, p_operation: rpc.mock.calls[0][1].p_operation});
  });

  it('releases a definitively rejected recovery and keeps unrelated suggestions actionable', async () => {
    history.replaceState(null, '', '/?demo=0');
    publishAuth({id: 'memory-owner'});
    const first = {id: 'changed-memory', title: 'First suggestion', payload: {body: 'Resolved on another device.'}};
    const second = {id: 'unrelated-memory', title: 'Other suggestion', payload: {body: 'Still pending.'}};
    let suggestions = [first, second];
    query.limit.mockImplementation(async () => ({data: suggestions, error: null}));
    rpc.mockResolvedValueOnce({error: {message: 'Response lost'}, status: 0})
      .mockResolvedValueOnce({error: {code: '40001', message: 'This suggestion has already changed.'}, status: 409})
      .mockImplementation(async () => {suggestions = []; return {data: true, error: null, status: 200};});
    await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter><SnackbarProvider>
      <LifePendingWrites/><MemoryProposals demo={false} offline={false} categories={[]} onCreate={() => {}}/>
    </SnackbarProvider></MemoryRouter></QueryClientProvider>));
    await click('Keep memory', host.querySelector('.life-memory-suggestion')!);
    expect(button('Retry confirmation')).toBeDefined();
    const other = host.querySelectorAll('.life-memory-suggestion')[1];
    expect(button('Keep memory', other)?.disabled).toBe(false);
    suggestions = [second];
    await click('Retry confirmation');
    expect(button('Retry confirmation')).toBeUndefined();
    expect(host.textContent).toContain('This suggestion has already changed.');
    expect(button('Keep memory')?.disabled).toBe(false);
    await click('Keep memory');
    expect(button('Keep memory')).toBeUndefined();
    expect(button('Undo')).toBeDefined();
    expect(rpc.mock.calls[2][1].p_id).toBe(second.id);
  });

  it.each(['Keep memory', 'Dismiss'] as const)('applies %s and restores the stored state through the snackbar', async label => {
    const before = await loadMemories(true, 0);
    const suggestions = await listMemoryProposals(true);
    await render();
    await click(label);
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(button('Keep memory')).toBeUndefined();
    expect(await listMemoryProposals(true)).toEqual([]);
    const saved = await loadMemories(true, 0);
    if (label === 'Keep memory') expect(saved).toEqual([
      expect.objectContaining({title: suggestions[0].title, body: suggestions[0].payload.body, source_label: 'From browsing'}),
      ...before,
    ]);
    else expect(saved).toEqual(before);

    await click('Undo');
    expect(await listMemoryProposals(true)).toEqual(suggestions);
    expect(await loadMemories(true, 0)).toEqual(before);
    expect(button('Keep memory')).toBeDefined();
  });

  it('prefills the edit sheet, saves the edited categorized memory, and restores the original suggestion', async () => {
    const before = await loadMemories(true, 0);
    const suggestions = await listMemoryProposals(true);
    await render();
    await editSuggestion(suggestions[0].title);
    const sheet = host.querySelector<HTMLDialogElement>('dialog[open]')!;
    expect(sheet.querySelector('h2')?.textContent).toBe('Edit memory suggestion');
    const title = sheet.querySelector('input')!, body = sheet.querySelector('textarea')!, category = sheet.querySelector('select')!;
    expect(title.value).toBe(suggestions[0].title);
    expect(body.value).toBe(suggestions[0].payload.body);
    await setField(title, 'Annotated lectures');
    await setField(body, 'Keep the lecture notes together.');
    await setField(category, 'study');
    expect(sheet.textContent).toContain('Chats you allow can read this memory.');
    await click('Keep edited memory', sheet);
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(await listMemoryProposals(true)).toEqual([]);
    expect(await loadMemories(true, 0)).toEqual([
      expect.objectContaining({title: 'Annotated lectures', body: 'Keep the lecture notes together.', category_id: 'study'}),
      ...before,
    ]);

    await click('Undo');
    expect(await listMemoryProposals(true)).toEqual(suggestions);
    expect(await loadMemories(true, 0)).toEqual(before);
    expect(host.textContent).toContain(suggestions[0].title);
    expect(host.textContent).not.toContain('Annotated lectures');
  });

  it('sends the same proposal and operation to the owner-only live apply and Undo RPCs', async () => {
    const [proposal] = await listMemoryProposals(true);
    const operation = crypto.randomUUID();
    rpc.mockResolvedValue({data: true, error: null});
    await applyMemoryProposal(false, proposal, operation, true, {title: 'Stored title', body: 'Stored detail', categoryId: 'owner-category'});
    await undoMemoryProposal(false, proposal.id, operation);
    expect(rpc.mock.calls).toEqual([
      ['life_apply_memory_proposal', {p_id: proposal.id, p_operation: operation, p_keep: true,
        p_title: 'Stored title', p_body: 'Stored detail', p_category: 'owner-category'}],
      ['life_undo_memory_proposal', {p_id: proposal.id, p_operation: operation}],
    ]);
  });
});
