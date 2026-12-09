import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {notifyManager, QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {createMemoryRouter, RouterProvider} from 'react-router';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import ReaderLibraryRoute from '../../../src/features/reader/library/Page';
import type {LibraryData, LibrarySource} from '../../../src/features/reader/library/model';
import {researchHref} from '../../../src/features/research/links';
import type {ResearchControl, ResearchDetail, ResearchRunRow} from '../../../src/features/research/model';
import {previewSearchCommands,runSearchCommand} from '../../../src/features/search/commands';

const mock = vi.hoisted(() => ({
  list: vi.fn(), run: vi.fn(), control: vi.fn(), enable: vi.fn(), library: vi.fn(), prepare: vi.fn(),
}));
vi.mock('../../../src/features/research/api', () => ({readResearchRuns: mock.list, readResearchRun: mock.run,
  controlResearchRun: mock.control, enableConnectorResearch: mock.enable}));
vi.mock('../../../src/features/reader/library/data', () => ({loadLibrary: mock.library, prepareExisting: mock.prepare,
  addToLibrary: vi.fn(), lastPath: () => null, rememberPath() {}}));
vi.mock('../../../src/data/hooks', () => ({useProjects: () => ({data: []})}));

const runId = 'd1111111-1111-4111-8111-111111111111';
const reportId = 'd2222222-2222-4222-8222-222222222222';
const question = 'What makes a signal recoverable?';
const initialPath = window.location.href;
const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
const report: LibrarySource = {id: reportId, projectId: 'shelf', path: {id: 'shelf', slug: 'renamed-research', title: 'Saved reports'},
  title: 'Signal recovery report', short: 'signals', filename: `research-report-${runId}.md`, pageCount: 1, hasText: true,
  status: 'ready', outline: [], createdAt: '2026-12-05T00:00:00Z'};
const ordinary: LibrarySource = {...report, id: 'notes', title: 'Signals notes', filename: 'notes.md'};
const library: LibraryData = {sources: [report, ordinary], sections: [{id: 'summary', sourceId: reportId,
  kind: 'section', parentId: null, ord: 0, title: 'Summary'}], layers: [], positions: [], progress: []};

let detail: ResearchDetail | null;
let dispose: (() => Promise<void>) | undefined;

function row(overrides: Partial<ResearchRunRow> = {}): ResearchRunRow {
  const now = Date.now();
  return {id: runId, question, sub_questions: ['Which assumptions matter?'], depth: 'standard',
    budget: {pages: 30, minutes: 15}, state: 'running', phase: 'checking', pages_used: 2, stop_reason: null,
    reader_ref: reportId, created_at: new Date(now - 150_000).toISOString(), updated_at: new Date(now).toISOString(),
    deadline_at: new Date(now + 750_000).toISOString(), ...overrides};
}

beforeEach(async () => {
  window.history.replaceState({}, '', '/?flags=reader,researchRuns');
  sessionStorage.clear();
  publishAuth({id: 'owner-a'});
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  notifyManager.setNotifyFunction(callback => {act(callback);});
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {configurable: true, value: vi.fn()});
  vi.resetAllMocks();
  detail = {run: row(), sources: [
    {id: 'read', title: 'Sampling theorem', url: 'https://example.org/sampling', used_for: 'Signal assumptions', status: 'read'},
    {id: 'quarantine', title: 'Excluded page', url: 'https://example.net/excluded', used_for: 'Unsafe page text', status: 'quarantined'},
  ]};
  mock.library.mockResolvedValue(library);
  mock.list.mockImplementation(async () => ({runs: detail ? [detail.run] : [], next: null}));
  mock.run.mockImplementation(async () => detail);
  mock.control.mockImplementation(async (_id: string, operation: ResearchControl) => {
    if (!detail) throw new Error('Run unavailable.');
    if (operation === 'delete') { detail = null; return; }
    const state = {pause: 'paused', resume: 'running', stop: 'stopped'} as const;
    detail = {...detail, run: {...detail.run, state: state[operation], stop_reason: operation === 'stop' ? 'manual' : null}};
  });
  await import('../../../src/features/research/Page');
});

afterEach(async () => {
  await dispose?.();
  dispose = undefined;
  notifyManager.setNotifyFunction(callback => callback());
  vi.restoreAllMocks();
  window.history.replaceState({}, '', initialPath);
  if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll);
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  vi.unstubAllGlobals();
});

async function render(path: string) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  const router = createMemoryRouter([
    {path: '/read', Component: ReaderLibraryRoute},
    {path: '/read/:book', element: <h1>Reader document</h1>},
  ], {initialEntries: [path]});
  dispose = async () => {
    await act(async () => root.unmount());
    client.clear(); router.dispose(); host.remove();
  };
  await act(async () => root.render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>));
  return {host, router};
}

function control(host: ParentNode, label: string) {
  return [...host.querySelectorAll<HTMLElement>('a, button')].find(element => element.textContent === label);
}

async function settled(check: () => void) {
  await vi.waitFor(async () => { await act(async () => {}); check(); });
}

async function click(host: ParentNode, label: string) {
  const element = control(host, label);
  expect(element, label).toBeDefined();
  await act(async () => element!.click());
}

async function runResearchSearch(router: Awaited<ReturnType<typeof render>>['router'], query: string) {
  const [preview] = previewSearchCommands(query);
  expect(preview.id).toBe('research');
  const getLocation = () => router.state.location.pathname + router.state.location.search;
  const navigate = (...args: Parameters<typeof router.navigate>) => { void router.navigate(...args); };
  const outcome = await runSearchCommand(preview,{getLocation,navigate});
  return outcome.undo;
}

it.each([false, true])('opens Life Research from the Library and shows the run, budget, sources, and Reader report (v8=%s)', async v8 => {
  window.history.replaceState({}, '', '/?flags=reader,researchRuns,' + (v8 ? 'v8Look' : '-v8Look'));
  const {host, router} = await render('/read');
  await click(host, 'Research runs');
  await settled(() => expect(host.querySelector('.research-run-row')).not.toBeNull());
  expect(router.state.location.search).toBe('?research=1');
  expect(control(host, 'Life')?.getAttribute('href')).toBe('/life');
  expect(mock.enable).not.toHaveBeenCalled();
  await act(async () => host.querySelector<HTMLElement>('.research-run-row')?.click());
  await settled(() => expect(host.querySelector('h2')?.textContent).toBe(question));
  expect(host.querySelector('[role=status]')?.textContent).toBe('Checking');
  expect(host.textContent).toContain('2 of 30 pages');
  expect(host.textContent).toContain('2 of 15 min');
  expect(host.textContent).toContain('Which assumptions matter?');
  expect(host.textContent).toContain('Used for Signal assumptions');
  expect(control(host, 'Sampling theorem')?.getAttribute('href')).toBe('https://example.org/sampling');
  expect(control(host, 'Excluded page')).toBeUndefined();
  expect(host.textContent).toContain('Quarantined');
  expect(host.textContent).not.toContain('Unsafe page text');
  expect(control(host, 'Open report in Reader')?.getAttribute('href')).toBe(`/read/${reportId}`);
  await click(host, 'Open report in Reader');
  expect(router.state.location.pathname).toBe(`/read/${reportId}`);
});

it('keeps the Research shelf and report management in the v8 Library after the private run is deleted', async () => {
  window.history.replaceState({}, '', '/?flags=reader,researchRuns,v8Look');
  detail = null;
  const {host, router} = await render('/read');
  await settled(() => expect(host.querySelector('[aria-labelledby=reader-research]')?.textContent).toContain(report.title));
  expect(host.querySelector('[aria-labelledby=reader-v8-all]')?.textContent).toContain(ordinary.title);
  await act(async () => { await router.navigate(`/read?book=${reportId}`); });
  await settled(() => expect(control(host, 'Manage report')).toBeDefined());
  expect(control(host, 'Manage report')?.getAttribute('href')).toBe(`/p/renamed-research?tab=sources&source=${reportId}`);
  expect(mock.prepare).not.toHaveBeenCalled();
});

it('pauses, resumes and stops a run, then deletes only the run and keeps the report on its shelf', async () => {
  const {host, router} = await render(researchHref({runId}));
  await settled(() => expect(control(host, 'Pause')).toBeDefined());
  await click(host, 'Pause');
  await settled(() => expect(host.querySelector('[role=status]')?.textContent).toBe('Paused · Checking'));
  await click(host, 'Resume');
  await settled(() => expect(control(host, 'Pause')).toBeDefined());
  await click(host, 'Stop');
  await settled(() => expect(host.querySelector('[role=status]')?.textContent).toBe('Stopped'));
  expect(control(host, 'Pause')).toBeUndefined();
  expect(control(host, 'Stop')).toBeUndefined();
  await click(host, 'Delete run');
  expect(host.textContent).toContain('The saved report will stay in the Reader.');
  expect(mock.control.mock.calls).toEqual([[runId, 'pause'], [runId, 'resume'], [runId, 'stop']]);
  await click(host, 'Cancel');
  expect(host.textContent).not.toContain('Delete this run?');
  await click(host, 'Delete run');
  await click(host, 'Delete run');
  await settled(() => expect(host.textContent).toContain('No research runs yet.'));
  expect(mock.control).toHaveBeenLastCalledWith(runId, 'delete');
  expect(router.state.location.search).toBe('?research=1');

  await click(host, 'Library');
  await settled(() => expect(host.querySelector('[aria-labelledby=reader-research]')?.textContent).toContain(report.title));
  expect(host.querySelector('[aria-labelledby=reader-all]')?.textContent).toContain(ordinary.title);
  await act(async () => host.querySelector<HTMLElement>('[aria-labelledby=reader-research] a')?.click());
  await settled(() => expect(control(host, 'Manage report')).toBeDefined());
  expect(control(host, 'Manage report')?.getAttribute('href')).toBe(`/p/renamed-research?tab=sources&source=${reportId}`);
  expect(mock.prepare).not.toHaveBeenCalled();
});

it('shows a budget-closed run without offering further lifecycle writes', async () => {
  detail = {run: row({state: 'stopped', stop_reason: 'page_budget', pages_used: 30, reader_ref: null}), sources: []};
  const {host} = await render(researchHref({runId}));
  await settled(() => expect(host.querySelector('[role=status]')?.textContent).toBe('Stopped · page limit reached'));
  expect(control(host, 'Pause')).toBeUndefined();
  expect(control(host, 'Stop')).toBeUndefined();
  expect(control(host, 'Resume')).toBeUndefined();
  expect(mock.control).not.toHaveBeenCalled();
});

it('loads a subsequent run page using the cursor returned by the previous read', async () => {
  const first = row();
  const cursor = {created_at: first.created_at, id: first.id};
  mock.list.mockResolvedValueOnce({runs: [first], next: cursor}).mockResolvedValueOnce({runs: [row({
    id: 'e1111111-1111-4111-8111-111111111111', question: 'How do acoustic filters work?',
  })], next: null});
  const {host} = await render(researchHref());
  await settled(() => expect(control(host, 'Load more runs')).toBeDefined());
  await click(host, 'Load more runs');
  await settled(() => expect(host.querySelectorAll('.research-run-row')).toHaveLength(2));
  expect(mock.list.mock.calls.map(([page]) => page)).toEqual([null, cursor]);
  expect(control(host, 'Load more runs')).toBeUndefined();
});

it('prefills the command topic and opens only the owner’s Claude chat after persisting the flag', async () => {
  const {host, router} = await render('/read');
  const query = '/research  How is copper recycled?';
  expect(previewSearchCommands(query)[0].title).toBe('Research “How is copper recycled?” with Claude');
  expect(previewSearchCommands('/rese').map(row => row.id)).toEqual(['research']);
  await act(async () => { await runResearchSearch(router,query); });
  await settled(() => expect(host.querySelector('textarea')?.value).toBe('How is copper recycled?'));
  expect(router.state.location.search).toBe('?research=1&new=1');
  expect(mock.enable).not.toHaveBeenCalled();

  let allow!: () => void;
  mock.enable.mockReturnValue(new Promise<void>(resolve => { allow = resolve; }));
  const popup = {opener: window, closed: false, close: vi.fn(), location: {replace: vi.fn()}};
  const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
  await click(host, 'Start in Claude');
  expect(open).toHaveBeenCalledWith('about:blank', '_blank');
  expect(popup.opener).toBeNull();
  expect(popup.location.replace).not.toHaveBeenCalled();
  await act(async () => allow());
  expect(mock.enable).toHaveBeenCalledOnce();
  expect(mock.control).not.toHaveBeenCalled();
  const url = new URL(popup.location.replace.mock.calls[0][0]);
  expect(url.origin).toBe('https://claude.ai');
  expect(JSON.parse(url.searchParams.get('q')!.split('\n\n').at(-1)!)).toEqual({op: 'start', data: {
    question: 'How is copper recycled?', depth: 'standard', prefer: [], avoid: [], visible: false,
  }});
  expect(control(host, 'View runs')).toBeDefined();
});

it('does not show the Research entry or issue account queries with the flag off', async () => {
  window.history.replaceState({}, '', '/?flags=reader,-researchRuns');
  const {host} = await render(researchHref({runId}));
  await settled(() => expect(host.querySelector('h1')?.textContent).toBe('Library'));
  await settled(() => expect(host.querySelector('[aria-labelledby=reader-all]')?.textContent).toContain(report.title));
  expect(host.querySelector('[aria-labelledby=reader-research]')).toBeNull();
  expect(control(host, 'Research runs')).toBeUndefined();
  expect(previewSearchCommands('/research topic')).toEqual([]);
  expect(previewSearchCommands('/rese')).toEqual([]);
  expect(mock.run).not.toHaveBeenCalled();
  expect(mock.list).not.toHaveBeenCalled();
  expect(mock.enable).not.toHaveBeenCalled();
});

it('keeps the question available when the account flag write fails and offers a link when popups are blocked', async () => {
  const {host, router} = await render('/read');
  await act(async () => { await runResearchSearch(router,'/research What changed?'); });
  await settled(() => expect(control(host, 'Start in Claude')).toBeDefined());
  const popup = {opener: window, closed: false, close: vi.fn(), location: {replace: vi.fn()}};
  vi.spyOn(window, 'open').mockReturnValueOnce(popup as unknown as Window).mockReturnValueOnce(null);
  mock.enable.mockRejectedValueOnce(new Error('Could not save flags.')).mockResolvedValueOnce(undefined);
  await click(host, 'Start in Claude');
  await settled(() => expect(host.querySelector('[role=alert]')?.textContent).toBe('Could not save flags.'));
  expect(host.querySelector('textarea')?.value).toBe('What changed?');
  expect(popup.close).toHaveBeenCalledOnce();
  expect(popup.location.replace).not.toHaveBeenCalled();
  await click(host, 'Start in Claude');
  await settled(() => expect(control(host, 'Open Claude')?.getAttribute('href')).toMatch(/^https:\/\/claude\.ai\/new\?q=/));
});

it('undoes opening an empty Research setup without enabling the Edge flag', async () => {
  const {host, router} = await render('/read?book=notes');
  let undo!: () => Promise<void>;
  await act(async () => { undo = await runResearchSearch(router,'/research'); });
  await settled(() => expect(host.querySelector('textarea')?.value).toBe(''));
  await act(async () => { await undo(); });
  expect(router.state.location.search).toBe('?book=notes');
  expect(mock.enable).not.toHaveBeenCalled();
});

it('does not reopen a previous account session’s Research question after an account change', async () => {
  const {host, router} = await render('/read');
  const query = '/research A private draft question';
  const [previousPreview] = previewSearchCommands(query);
  await act(async () => { await runResearchSearch(router,query); });
  await settled(() => expect(host.querySelector('textarea')?.value).toBe('A private draft question'));

  for (const id of ['owner-b','owner-a']) {
    await act(async () => publishAuth({id}));
    await settled(() => expect(host.querySelector('textarea')?.value).toBe(''));
    expect(router.state.location.search).toBe('?research=1&new=1');
  }
  const navigate = vi.fn();
  await expect(runSearchCommand(previousPreview,{getLocation: () => '/read',navigate})).rejects.toThrow('Your account changed.');
  expect(navigate).not.toHaveBeenCalled();
  expect(mock.enable).not.toHaveBeenCalled();
});

it('handles demo and invalid run URLs without hitting live research endpoints', async () => {
  window.history.replaceState({}, '', '/?demo=1&flags=reader,researchRuns');
  const {host, router} = await render(researchHref({runId}));
  await settled(() => expect(control(host, 'Sign in')).toBeDefined());
  window.history.replaceState({}, '', '/?demo=0&flags=reader,researchRuns');
  await act(async () => { await router.navigate(researchHref({runId: 'invalid'})); });
  expect(host.textContent).toContain('This research run is unavailable.');
  expect(mock.run).not.toHaveBeenCalled();
});
