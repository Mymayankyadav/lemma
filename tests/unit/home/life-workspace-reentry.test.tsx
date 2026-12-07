import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {authGeneration, publishAuth} from '../../../src/data/authBoundary';
import {useHome} from '../../../src/data/hooks';
import {activeFocusKey} from '../../../src/data/study/activeFocusKey';
import type {HomeSummary} from '../../../src/data/types';

const fake = vi.hoisted(() => ({workspace: vi.fn(), home: vi.fn()}));
vi.mock('../../../src/data/index', () => ({getApi: () => ({getHome: fake.home})}));
vi.mock('../../../src/data/mode', () => ({getMode: () => 'live'}));
vi.mock('../../../src/flags', () => ({currentEffectiveShell: () => 'v7', isFlagOn: (name: string) => name === 'life'}));
vi.mock('../../../src/data/sync', () => ({subscribeOwnerChanges: vi.fn(), clearOwnerChangesCursor: vi.fn()}));
vi.mock('../../../src/features/home/v7/lifeWorkspaceBoot', () => ({
  lifeWorkspaceBoot: () => null, isLifeWorkspaceLaunch: () => true,
}));
vi.mock('../../../src/features/home/v7/readLifeTodayDay', () => ({readLifeWorkspaceHome: fake.workspace}));

const owner = '11111111-1111-4111-8111-111111111111';
const summary = (title: string): HomeSummary => ({
  projects: [], resume: null, due: 0, pendingProposals: 0,
  todayWorkspace: {day: '2026-12-06', zone: 'UTC', subjects: [], planReleased: true, reviewOpen: false,
    reviewProjects: [], weekdaysConfigured: true, checkpointSources: {checkpoints: [], cpConcepts: [], prereqs: []},
    blocks: [{id: 'calendar-block', title, kind: 'study', status: 'planned', version: 1,
      startsAt: '2026-12-06T13:00:00Z', endsAt: '2026-12-06T13:30:00Z', timeZone: 'UTC'}],
    entries: [], active: null, tasks: [], topics: [], closed: false, answered: 0, logged: 0, overdue: 0},
});
function Reader() {
  const home = useHome();
  return <p>{home.data?.todayWorkspace?.blocks[0]?.title ?? 'Study'}</p>;
}
let client: QueryClient, root: ReturnType<typeof createRoot>, host: HTMLDivElement;
const wait = async (check: () => void) => vi.waitFor(async () => {await act(async () => {}); check();});
async function render(route: string, readers = 1) {
  await act(async () => {
    // Match createHashRouter's ordinary pushes, which do not emit hashchange.
    window.history.pushState(null, '', '/#' + route);
    root.render(<QueryClientProvider client={client}>
      {Array.from({length: readers}, (_, index) => <Reader key={index}/>)}
    </QueryClientProvider>);
  });
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  publishAuth(null); publishAuth({id: owner});
  fake.workspace.mockReset().mockResolvedValue(summary('Original block'));
  fake.home.mockReset().mockResolvedValue({projects: [], resume: null, due: 0, pendingProposals: 0});
  client = new QueryClient({defaultOptions: {queries: {networkMode: 'always', retry: false}}});
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount()); host.remove(); client.clear(); vi.unstubAllGlobals();
});

it.each([false, true])('refreshes after a Calendar edit while preserving cold sharing (pending poll: %s)', async pending => {
  await render('/', 2);
  await wait(() => expect(host.textContent).toBe('Original blockOriginal block'));
  await render('/', 3);
  expect(fake.workspace).toHaveBeenCalledOnce();
  const key = ['home', 'workspace', owner, authGeneration()];
  let oldResult: ((home: HomeSummary) => void) | undefined;
  let oldRead: Promise<void> | undefined;
  if (pending) {
    fake.workspace.mockImplementationOnce(() => new Promise<HomeSummary>(resolve => {oldResult = resolve;}));
    await act(async () => {oldRead = client.refetchQueries({queryKey: key, exact: true});});
    await wait(() => expect(oldResult).toBeDefined());
  }
  await render('/calendar');
  // Calendar Day only refreshes these caches after its write.
  await client.invalidateQueries({queryKey: ['calendar-ranges']});
  await client.invalidateQueries({queryKey: ['calendar-dues']});
  if (oldResult) {
    const focus = activeFocusKey(false, owner, authGeneration());
    client.setQueryData(['home'], {...summary('Edited block'), due: 7});
    client.setQueryData(focus, {id: 'new-focus'});
    client.setQueryData(['plan-release', 'live', authGeneration()], false);
    await act(async () => {oldResult!(summary('Old pending response')); await oldRead;});
    expect(client.getQueryData<HomeSummary>(['home'])?.due).toBe(7);
    expect(client.getQueryData(focus)).toEqual({id: 'new-focus'});
    expect(client.getQueryData(['plan-release', 'live', authGeneration()])).toBe(false);
  }
  let finish!: (home: HomeSummary) => void;
  fake.workspace.mockImplementationOnce(() => new Promise<HomeSummary>(resolve => {finish = resolve;}));
  await render('/');
  expect(host.textContent).toBe('Original block');
  await wait(() => expect(fake.workspace).toHaveBeenCalledTimes(pending ? 3 : 2));
  await act(async () => {finish(summary('Edited block'));});
  await wait(() => expect(host.textContent).toBe('Edited block'));
});
