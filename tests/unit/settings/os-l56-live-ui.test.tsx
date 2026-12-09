import {createClient, type SupabaseClient, type User} from '@supabase/supabase-js';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {useSettings, useSubjects} from '../../../src/data/hooks';
// Keep the real adapter's first module transform outside the interaction assertions.
import '../../../src/data/live/adapter';
import type {UiPreferences} from '../../../src/data/types';
import {Appearance} from '../../../src/features/settings/v8/Appearance';
import {Subjects} from '../../../src/features/settings/v8/Subjects';
import {useSettingsUi} from '../../../src/features/settings/v8/settingsUi';
import {applyReduceEffects} from '../../../src/ui/v7/effects';
import {SnackbarProvider} from '../../../src/ui/v8';

const fixture = vi.hoisted(() => ({client: null as SupabaseClient | null}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => fixture.client}));

const owner = '10000000-0000-4000-8000-000000000001';
const subjectId = '10000000-0000-4000-8000-000000000002';
const otherSubjectId = '10000000-0000-4000-8000-000000000003';
const auth = 'Bearer fixture-settings-owner';
const settingsBefore = {
  mode: 'night', haptics: false, chime: true,
  subjectColours: {[subjectId]: 'Geometry', [otherSubjectId]: 'Future palette'},
  futurePreference: {enabled: true, layout: ['future']},
} satisfies UiPreferences;

let row: {ui: UiPreferences; version: number};
let reads: string[], attempts: number[], savedWrites: number;
let beforeFirstWrite: (() => void) | undefined;
let host: HTMLDivElement, root: Root, cache: QueryClient;

function transport(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const headers = new Headers(init?.headers);
  const table = url.pathname.split('/').at(-1);
  if (headers.get('authorization') !== auth || url.searchParams.get('user_id') !== `eq.${owner}`) {
    return Promise.resolve(Response.json({code: '42501', message: 'Permission denied'}, {status: 403}));
  }
  if (table === 'subjects' && init?.method === 'GET') {
    return Promise.resolve(Response.json([{id: subjectId, user_id: owner, name: 'Real Analysis', hue: 'violet', glyph: 'A', position: 0}]));
  }
  if (table !== 'settings') return Promise.resolve(Response.json({code: '42P01', message: 'Unexpected resource'}, {status: 404}));
  if (init?.method === 'PATCH') {
    const expected = Number(url.searchParams.get('version')?.replace('eq.', ''));
    attempts.push(expected);
    beforeFirstWrite?.();
    beforeFirstWrite = undefined;
    if (expected !== row.version) return Promise.resolve(Response.json([]));
    const patch = JSON.parse(String(init.body));
    expect(Object.keys(patch)).toEqual(['ui']);
    row = {ui: patch.ui, version: row.version + 1};
    savedWrites++;
    return Promise.resolve(Response.json([row]));
  }
  const selection = url.searchParams.get('select') ?? '';
  reads.push(selection);
  const snapshot = {...row, user_id: owner, time_zone: 'UTC', rollover_hour: 4};
  return Promise.resolve(Response.json(selection === 'ui,version' ? row : snapshot));
}

function MountedSettings({page}: {page: 'appearance' | 'subject'}) {
  const settings = useSettings(), subjects = useSubjects();
  const {ui} = useSettingsUi();
  if (!settings.data || !subjects.data) return null;
  return <>
    <output data-testid="ui-document">{JSON.stringify(ui)}</output>
    {page === 'appearance' ? <Appearance settings={settings.data}/> :
      <Subjects settings={settings.data} rows={subjects.data} selected={subjects.data[0]}/>}
  </>;
}

const newCache = () => new QueryClient({defaultOptions: {queries: {retry: false, gcTime: 0}}});

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  vi.stubGlobal('matchMedia', (query: string) => Object.assign(new EventTarget(), {matches: false, media: query}));
  sessionStorage.clear();localStorage.clear();
  history.replaceState(null, '', '/lemma/?demo=0&flags=v7Shell,v8Look');
  publishAuth({id: owner});
  const client = createClient('https://settings-fixture.example.invalid', 'fixture-publishable-key', {
    global: {headers: {Authorization: auth}, fetch: transport}, auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false},
  });
  vi.spyOn(client.auth, 'getUser').mockResolvedValue({data: {user: {id: owner} as User}, error: null});
  fixture.client = client;
  row = {ui: structuredClone(settingsBefore), version: 7};reads = [];attempts = [];savedWrites = 0;
  beforeFirstWrite = undefined;
  host = document.createElement('div');document.body.append(host);root = createRoot(host);cache = newCache();
});

afterEach(async () => {
  await act(async () => root.unmount());cache.clear();host.remove();fixture.client = null;
  publishAuth(null);applyReduceEffects(false);localStorage.clear();sessionStorage.clear();vi.unstubAllGlobals();
});

async function render(page: 'appearance' | 'subject') {
  await act(async () => root.render(<MemoryRouter><QueryClientProvider client={cache}><SnackbarProvider>
    <MountedSettings page={page}/>
  </SnackbarProvider></QueryClientProvider></MemoryRouter>));
  await expect.poll(() => ['settings', 'subjects'].map(key => {
    const state = cache.getQueryState([key]);
    return state?.error?.message ?? state?.status;
  })).toEqual(['success','success']);
}

function button(label: string) {
  return [...host.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === label || button.textContent?.trim() === label);
}

async function click(label: string) {
  const control = button(label);
  expect(control?.disabled, label).toBe(false);
  await act(async () => control!.click());
}

async function waitForButton(label: string) {await expect.poll(() => button(label)?.disabled).toBe(false);}

describe('OS-L56 live UI document', () => {
  it('hydrates the real live adapter path and preserves overlapping owner edits, Undo and remount', async () => {
    await render('appearance');
    await waitForButton('Haptics');
    expect(reads).toContain('*');
    expect(reads).toContain('ui,version');
    expect(button('Phase chime')?.getAttribute('aria-checked')).toBe('true');
    expect(button('Haptics')?.getAttribute('aria-checked')).toBe('false');
    const syncFromAnotherDevice = {retained: 'concurrent'};
    beforeFirstWrite = () => {row = {ui: {...row.ui, anotherDevice: syncFromAnotherDevice}, version: row.version + 1};};

    await act(async () => {button('Phase chime')!.click();button('Sounds')!.click();});
    await expect.poll(() => savedWrites).toBe(2);
    expect(attempts).toEqual([7, 8, 9]);
    expect(row.ui).toEqual({...settingsBefore, chime: false, sounds: true, anotherDevice: syncFromAnotherDevice});
    await waitForButton('Undo');
    await click('Undo');
    await expect.poll(() => savedWrites).toBe(3);
    expect(row.ui).toEqual({...settingsBefore, chime: false, anotherDevice: syncFromAnotherDevice});

    await click('Reduce effects and motion');
    await expect.poll(() => row.ui.reduceEffects).toBe(true);
    await waitForButton('Undo');
    await click('Undo');
    await expect.poll(() => row.ui.reduceEffects).toBeUndefined();
    await expect.poll(() => document.documentElement.hasAttribute('data-v7-reduce-effects')).toBe(false);

    await act(async () => root.render(null));cache.clear();cache = newCache();
    await render('subject');
    await waitForButton('Geometry');
    expect(button('Geometry')?.getAttribute('aria-pressed')).toBe('true');
    await click('Algebra');
    await expect.poll(() => row.ui.subjectColours).toEqual({...settingsBefore.subjectColours, [subjectId]: 'Algebra'});
    expect(row.ui).toMatchObject({haptics: false, chime: false, futurePreference: settingsBefore.futurePreference, anotherDevice: syncFromAnotherDevice});
    await waitForButton('Undo');
    await click('Undo');
    await expect.poll(() => row.ui.subjectColours).toEqual(settingsBefore.subjectColours);
    await expect.poll(() => JSON.parse(host.querySelector('[data-testid="ui-document"]')?.textContent ?? 'null')).toEqual(row.ui);
    expect(button('Geometry')?.getAttribute('aria-pressed')).toBe('true');
  });
});
