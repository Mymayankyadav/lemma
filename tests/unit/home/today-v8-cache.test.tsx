import {notifyManager, QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {getApi, type HomeSummary} from '../../../src/data';
import {publishAuth} from '../../../src/data/authBoundary';
import V7Today from '../../../src/features/home/v7/V7Today';
import {SnackbarProvider, UniversalBarProvider} from '../../../src/ui/v8';

const fake = vi.hoisted(() => ({workspace: vi.fn()}));
vi.mock('../../../src/features/home/v7/lifeWorkspaceBoot', () => ({
  lifeWorkspaceBoot: () => null, isLifeWorkspaceLaunch: () => false,
}));
vi.mock('../../../src/features/home/v7/readLifeTodayDay', () => ({readLifeWorkspaceHome: fake.workspace}));

let host: HTMLDivElement, root: Root, client: QueryClient, cached: HomeSummary;
const wait = async (check: () => void) => vi.waitFor(async () => {await act(async () => {}); check();});
async function renderToday() {
  await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter><SnackbarProvider>
    <UniversalBarProvider fallbackOpen={() => {}}><V7Today/></UniversalBarProvider>
  </SnackbarProvider></MemoryRouter></QueryClientProvider>));
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  notifyManager.setNotifyFunction(callback => {act(callback);});
  window.history.replaceState(null, '', '/?demo=1');
  const home = await getApi().getHome(), settings = await getApi().getSettings();
  cached = {...home, due: 41, projects: [{...home.projects[0], title: 'Cached logic'}]};
  window.history.replaceState(null, '', '/?demo=0&flags=v7Shell,v8Look,life,-reader,-money#/');
  publishAuth(null); publishAuth({id: '11111111-1111-4111-8111-111111111111'});
  client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  client.setQueryData(['settings'], settings);
  fake.workspace.mockReset().mockRejectedValue(new Error('Unavailable'));
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove(); client.clear(); publishAuth(null);
  notifyManager.setNotifyFunction(callback => callback());
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it('keeps the standard Home cache after a cold workspace error and replaces it on Retry without another Home request', async () => {
  client.setQueryData(['home'], cached, {updatedAt: Date.now() - 60_000});
  const standard = vi.spyOn(getApi(), 'getHome');
  await renderToday();
  await wait(() => expect(host.querySelector('.v8-banner')?.textContent).toContain('Couldn’t refresh Today'));
  expect(host.querySelector('.v8-banner')?.textContent).toContain('Last updated');
  expect(host.textContent).toContain('41 cards due');
  expect(host.textContent).toContain('Cached logic');
  expect(standard).not.toHaveBeenCalled();
  expect(fake.workspace).toHaveBeenCalledTimes(1);

  fake.workspace.mockResolvedValue({...cached, due: 42, projects: [{...cached.projects[0], title: 'Fresh logic'}],
    todayWorkspace: {day: '2026-12-08', zone: 'UTC', subjects: [], planReleased: true, reviewOpen: false,
      reviewProjects: [], weekdaysConfigured: true, checkpointSources: {checkpoints: [], cpConcepts: [], prereqs: []},
      blocks: [], entries: [], active: null, tasks: [], topics: [], closed: false, answered: 0, logged: 0, overdue: 0}} satisfies HomeSummary);
  await act(async () => host.querySelector<HTMLButtonElement>('.v8-banner button')!.click());
  await wait(() => expect(host.textContent).toContain('42 cards due'));
  expect(host.textContent).toContain('Fresh logic');
  expect(host.textContent).not.toContain('Cached logic');
  expect(host.querySelector('.v8-banner')).toBeNull();
  expect(standard).not.toHaveBeenCalled();
  expect(fake.workspace).toHaveBeenCalledTimes(2);
});

it('observes late owner-cache hydration and stops showing it when the auth boundary clears it', async () => {
  await renderToday();
  await wait(() => expect(host.querySelector('.v8-banner')).not.toBeNull());
  await act(async () => client.setQueryData(['home'], cached));
  await wait(() => expect(host.textContent).toContain('41 cards due'));
  await act(async () => {
    client.removeQueries({queryKey: ['home'], exact: true});
    publishAuth(null);
  });
  expect(host.textContent).not.toContain('41 cards due');
  expect(host.textContent).not.toContain('Cached logic');
});
