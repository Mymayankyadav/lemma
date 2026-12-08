import {defaultScheduler, notifyManager, QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {MemoryProposals} from '../../src/features/life/memory/Proposals';
import {applyMemoryProposal, listMemoryProposals, loadCategories, loadMemories, undoMemoryProposal}
  from '../../src/features/life/memory/memories';
import {SnackbarProvider} from '../../src/ui/v8';

const {rpc} = vi.hoisted(() => ({rpc: vi.fn()}));
vi.mock('../../src/data/live/client', () => ({liveClient: () => ({rpc})}));
vi.mock('../../src/flags', () => ({isFlagOn: (flag: string) => flag === 'v8Look'}));

let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  notifyManager.setScheduler(queueMicrotask);
  localStorage.clear();
  sessionStorage.clear();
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
});

function button(label: string, parent: ParentNode = host) {
  return Array.from(parent.querySelectorAll('button')).find(element =>
    (element.getAttribute('aria-label') ?? element.textContent)?.trim() === label);
}

async function click(label: string, parent: ParentNode = host) {
  await act(async () => button(label, parent)!.click());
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
    await click('Edit');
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
