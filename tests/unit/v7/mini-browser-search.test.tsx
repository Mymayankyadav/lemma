import {act, type ReactNode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import MiniBrowserSearch from '../../../src/features/search/SearchSheet';

const bridge = vi.hoisted(() => ({mini: true, legacy: true, open: vi.fn(), peek: vi.fn()}));
const tasks = vi.hoisted(() => ({items: [] as {id: string; title: string}[]}));
vi.mock('../../../src/platform/browser', () => ({
  browserAvailable: () => bridge.legacy, canObserveBrowserPeekState: () => false, openBrowser: bridge.open,
}));
vi.mock('../../../src/features/mini/browser', () => ({useMiniBrowserAvailable: () => bridge.mini, openMiniBrowser: bridge.peek}));
vi.mock('../../../src/data/money/queries', () => ({useMoneySnapshot: () => ({})}));
vi.mock('../../../src/features/money/appLock', () => ({useMoneyLocked: () => false}));
vi.mock('../../../src/data/StudyUiRelease', () => ({useStudyUi: () => false}));
vi.mock('../../../src/data/hooks', () => {
  const data = {projects: [{slug: 'reading-list', title: 'arxiv.org reading list', subject: {name: 'Analysis'}}]};
  return {useHome: () => ({data}), useAtlas: () => ({})};
});
vi.mock('../../../src/data', () => ({getApi: () => ({getProject: async () => null, searchCards: async () => []})}));
vi.mock('../../../src/data/tasks', () => ({getTaskApi: () => ({listTasks: async () => ({items: tasks.items})})}));
vi.mock('../../../src/ui/v7/Sheet', () => ({Sheet: ({open, title, children, onClose}: {open: boolean; title: string; children: ReactNode; onClose: () => void}) =>
  open ? <div role="dialog" aria-label={title}>{children}<button onClick={onClose}>Close</button></div> : null}));

let host: HTMLDivElement, root: Root, previousUrl: string;
const onPick = vi.fn();
const field = () => host.querySelector<HTMLInputElement>('[role="combobox"]')!;
const row = () => [...host.querySelectorAll<HTMLElement>('.v7-search-row')].find(item => item.textContent?.startsWith('Go to '))!;
const render = async (query = 'arxiv.org', activeId: string | null = null) => {
  await act(async () => root.render(<MiniBrowserSearch onPick={onPick} initial={{query, activeId, expanded: []}}/>));
};
const key = (altKey = true) => act(async () => {field().dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', altKey, bubbles: true, cancelable: true}));});
const pointer = (target: HTMLElement, type: string, options: MouseEventInit = {}) => act(async () => {
  target.dispatchEvent(new MouseEvent(type, {bubbles: true, cancelable: true, button: 0, clientX: 20, clientY: 20, ...options}));
});

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  previousUrl = location.href;
  history.replaceState(null, '', '?flags=miniBrowser,browserLinks');
  bridge.mini = true; bridge.legacy = true;
  tasks.items = [];
  bridge.open.mockReset().mockResolvedValue('opened'); bridge.peek.mockReset().mockResolvedValue('opened'); onPick.mockReset();
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove();
  history.replaceState(null, '', previousUrl); publishAuth(null); vi.useRealTimers();
});

describe('OS-L48 search mini browser entry points', () => {
  it('Alt+Enter opens explicitly while ordinary Enter follows the preference adapter', async () => {
    await render(); await key();
    expect(bridge.peek).toHaveBeenCalledExactlyOnceWith({url: 'https://arxiv.org/', from: 'search', mode: 'float'});
    expect(bridge.open).not.toHaveBeenCalled(); expect(onPick).not.toHaveBeenCalled();
    await key(false);
    expect(bridge.peek).toHaveBeenLastCalledWith({url: 'https://arxiv.org/', from: 'search'});
    expect(bridge.open).not.toHaveBeenCalled();
  });
  it('does not turn a selected workspace result into a web lookup', async () => {
    await render('arxiv.org', 'path:reading-list'); await key();
    expect(bridge.peek).not.toHaveBeenCalled(); expect(onPick).toHaveBeenCalledTimes(1);
  });
  it('long press opens a reviewable menu and consumes the release click', async () => {
    vi.useFakeTimers(); await render();
    await pointer(row(), 'pointerdown');
    await act(async () => vi.advanceTimersByTime(500));
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain('Open in mini browser');
    expect(bridge.peek).not.toHaveBeenCalled();
    await pointer(row(), 'pointerup'); await act(async () => row().click());
    expect(bridge.open).not.toHaveBeenCalled();
    const action = [...host.querySelectorAll('button')].find(button => button.textContent === 'Open in mini browser')!;
    await act(async () => action.click());
    expect(bridge.peek).toHaveBeenCalledExactlyOnceWith({url: 'https://arxiv.org/', from: 'search', mode: 'float'});
  });
  it('scrolling or cancelling a pointer cancels the long press', async () => {
    vi.useFakeTimers(); await render();
    await pointer(row(), 'pointerdown'); await pointer(row(), 'pointermove', {clientY: 60});
    await act(async () => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    await pointer(row(), 'pointerdown'); await pointer(row(), 'pointercancel');
    await act(async () => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="dialog"]')).toBeNull(); expect(bridge.peek).not.toHaveBeenCalled();
  });
  it('offers the same action through a keyboard context menu', async () => {
    await render(); await pointer(row(), 'contextmenu');
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain('Open in mini browser');
    expect(bridge.peek).not.toHaveBeenCalled();
  });
  it('adds a web action for a peek-only host independently of browserLinks', async () => {
    history.replaceState(null, '', '?flags=miniBrowser,-browserLinks'); bridge.legacy = false;
    await render('https://example.org/paper');
    const action = host.querySelector<HTMLElement>('[data-web-url]')!;
    expect(action.textContent).toBe('Go to example.org');
    await act(async () => action.click());
    expect(bridge.peek).toHaveBeenCalledExactlyOnceWith({url: 'https://example.org/paper', from: 'search'});
  });
  it('keeps empty workspace actions alongside the peek-only web option', async () => {
    history.replaceState(null, '', '?flags=miniBrowser,-browserLinks'); bridge.legacy = false;
    const query = 'https://example.org/paper';
    await render(query);
    expect(row().getAttribute('role')).toBe('option');
    expect(host.querySelector('.v7-search-create a')?.textContent).toBe('Ask your tutor');
    const addTask = [...host.querySelectorAll('button')].find(button => button.textContent === 'Add task “' + query + '”');
    expect(addTask).toBeDefined();
    await act(async () => addTask!.click());
    expect(onPick).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      id: 'add-task-from-search', to: '/tasks?new=1&title=' + encodeURIComponent(query),
    }), expect.objectContaining({query}));
    expect(bridge.peek).not.toHaveBeenCalled();
  });
  it('selects the peek-only web option by keyboard alongside a matching workspace result', async () => {
    history.replaceState(null, '', '?flags=miniBrowser,-browserLinks'); bridge.legacy = false;
    await render('arxiv.org', 'path:reading-list');
    const active = () => document.getElementById(field().getAttribute('aria-activedescendant')!);
    expect(active()?.textContent).toContain('arxiv.org reading list');
    await act(async () => field().dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowUp', bubbles: true, cancelable: true})));
    await key();
    expect(onPick).not.toHaveBeenCalled();
    expect(bridge.peek).toHaveBeenCalledExactlyOnceWith({url: 'https://arxiv.org/', from: 'search', mode: 'float'});
    expect(active()).toBe(row());
    expect(row().getAttribute('role')).toBe('option');
    expect(row().closest('[role="listbox"]')?.id).toBe(field().getAttribute('aria-controls'));
    await act(async () => field().dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true, cancelable: true})));
    await key(false);
    expect(onPick).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({id: 'path:reading-list'}), expect.any(Object));
  });
  it('keeps the legacy-native fallback available when peek is absent', async () => {
    bridge.mini = false;
    await render(); await key();
    expect(bridge.peek).toHaveBeenCalledTimes(1);
  });
  it.each(['flag off', 'web/iPad'])('preserves current behavior with %s', async scenario => {
    if (scenario === 'flag off') history.replaceState(null, '', '?flags=-miniBrowser,browserLinks');
    else {bridge.mini = false; bridge.legacy = false;}
    await render(); await key();
    expect(bridge.peek).not.toHaveBeenCalled(); expect(host.querySelector('[data-web-url]')).toBeNull();
  });
  it.each(['reading list', '3.14', 'javascript:alert(1)', 'https://user:secret@example.org'])('does not offer mini navigation for %s', async query => {
    await render(query); await key();
    expect(bridge.peek).not.toHaveBeenCalled();
  });
  it('reports a failed open without opening through another path', async () => {
    bridge.peek.mockResolvedValueOnce('failed');
    await render(); await key();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Try again');
    expect(bridge.open).not.toHaveBeenCalled();
    await key(); expect(bridge.peek).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
  it('discards a pending long press and its URL after an account change', async () => {
    vi.useFakeTimers(); history.replaceState(null, '', '?demo=0&flags=miniBrowser,browserLinks'); publishAuth({id: 'owner-a'});
    await render('https://example.org/private'); await pointer(row(), 'pointerdown');
    await act(async () => {publishAuth({id: 'owner-b'});});
    await act(async () => vi.advanceTimersByTime(600));
    expect(host.querySelector('[role="dialog"]')).toBeNull(); expect(field().value).toBe(''); expect(bridge.peek).not.toHaveBeenCalled();
  });
  it('clears a peek-only web result when Escape clears the Search field', async () => {
    history.replaceState(null, '', '?flags=miniBrowser,-browserLinks'); bridge.legacy = false;
    await render('');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), 'arxiv.org');
      field().dispatchEvent(new Event('input', {bubbles: true}));
    });
    expect(host.querySelector('[data-web-url]')?.textContent).toBe('Go to arxiv.org');
    await act(async () => field().dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true})));
    expect(field().value).toBe('');
    expect(host.querySelector('[data-web-url]')).toBeNull();
    await key(false);
    expect(bridge.peek).not.toHaveBeenCalled();
  });
  it.each(['click', 'Enter'])('keeps a task named like a web result as a task on %s', async activation => {
    tasks.items = [{id: 'fixture-task', title: 'Go to arxiv.org'}];
    await render('arxiv.org', 'task:fixture-task');
    const task = host.querySelector<HTMLElement>('[aria-labelledby="v7-search-group-tasks"] .v7-search-row')!;
    expect(task.textContent).toBe('Go to arxiv.org');
    if (activation === 'click') await act(async () => task.click());
    else await key(false);
    expect(onPick).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({id: 'task:fixture-task', to: '/tasks'}), expect.any(Object));
    expect(bridge.peek).not.toHaveBeenCalled();
    expect(bridge.open).not.toHaveBeenCalled();
  });
});
