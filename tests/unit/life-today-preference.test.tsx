import {QueryClient, QueryClientProvider, QueryObserver} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {authGeneration, publishAuth} from '../../src/data/authBoundary';
import type {LifeTodayRow} from '../../src/data/life/today';
import type {HomeSummary} from '../../src/data/types';
import {useHideLifeOnToday} from '../../src/features/life/todayPreference';

const owner = 'life-owner';
const delivery: LifeTodayRow = {id: 'regular', kind: 'delivery', title: 'Regular delivery', detail: 'In transit', at: null, minutes: null};
const followed: LifeTodayRow = {...delivery, id: 'followed', title: 'Notebook delivery', detail: 'Following delivery'};
const home: HomeSummary = {due: 0, pendingProposals: 0, resume: null, projects: [], life: {rows: [delivery], followed_delivery: followed}};

let client: QueryClient;
let key: readonly unknown[];
let root: Root;
let unsubscribe: (() => void) | undefined;

function observeWorkspace(queryFn: (context: {signal: AbortSignal}) => Promise<HomeSummary> = async () => home) {
  const observer = new QueryObserver(client, {queryKey: key, queryFn, staleTime: Infinity});
  unsubscribe = observer.subscribe(() => undefined);
  return observer;
}

const workspace = () => client.getQueryData<HomeSummary>(key);

function Preferences() {
  useHideLifeOnToday();
  return null;
}

function mount() {
  act(() => root.render(<QueryClientProvider client={client}><Preferences/></QueryClientProvider>));
}

beforeEach(() => {
  publishAuth({id: owner});
  history.replaceState(null, '', '/?flags=life,v8Look#/');
  client = new QueryClient();
  root = createRoot(document.createElement('div'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  key = ['home', 'workspace', owner, authGeneration()];
});

afterEach(() => {
  act(() => root.unmount());
  unsubscribe?.();
  unsubscribe = undefined;
  client.clear();
  publishAuth(null);
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

it('projects only the active owner workspace and preserves cache freshness and the standard Home response', () => {
  const otherOwner = ['home', 'workspace', 'another-owner', authGeneration()];
  client.setQueryData(key, home, {updatedAt: 123});
  client.setQueryData(otherOwner, home);
  client.setQueryData(['home'], home);
  mount();
  expect(workspace()?.life?.rows).toEqual([delivery]);

  observeWorkspace();
  expect(workspace()?.life?.rows).toEqual([followed]);
  expect(client.getQueryState(key)).toMatchObject({dataUpdatedAt: 123, fetchStatus: 'idle', status: 'success'});
  expect(client.getQueryData(otherOwner)).toBe(home);
  expect(client.getQueryData(['home'])).toBe(home);
  expect(JSON.stringify(workspace())).toBe(JSON.stringify(home));

  act(() => {publishAuth({id: 'another-owner'});});
  expect(workspace()?.life?.rows).toEqual([delivery]);
  client.setQueryData(key, {...home, due: 2, life: {...home.life!, followed_delivery: {...followed, title: 'Another delivery'}}});
  expect(workspace()?.life?.rows).toEqual([delivery]);
});

it('keeps the ordinary rows after a canceled refresh restores its cached snapshot and v8Look is off', async () => {
  client.setQueryData(key, home, {updatedAt: 123});
  const observer = observeWorkspace(({signal}) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), {once: true});
  }));
  mount();
  expect(workspace()?.life?.rows).toEqual([followed]);
  const refresh = observer.refetch();
  expect(client.getQueryState(key)?.fetchStatus).toBe('fetching');

  act(() => root.render(null));
  history.replaceState(null, '', '/?flags=life,-v8Look#/');
  await client.cancelQueries({queryKey: key, exact: true});
  await refresh;

  expect(workspace()?.life?.rows).toEqual([delivery]);
  expect(client.getQueryState(key)).toMatchObject({dataUpdatedAt: 123, fetchStatus: 'idle', status: 'success'});
});
