import {createClient, type SupabaseClient, type Session, type User} from '@supabase/supabase-js';
import {onlineManager, QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ATLAS_DEFAULTS} from '../../../supabase/functions/_shared/adaptive/policy';
import {authOwner, publishAuth} from '../../../src/data/authBoundary';
import type {Settings, Subject} from '../../../src/data/types';
import {writeAtlasSettings} from '../../../src/features/settings/v8/atlasSettingsWrites';
import {SettingsDiagnostics} from '../../../src/features/settings/v8/SettingsDiagnostics';
import {ReminderPreferences} from '../../../src/features/settings/v8/SettingsPreferences';
import {Subjects} from '../../../src/features/settings/v8/Subjects';
import {captureSettingsOwner} from '../../../src/features/settings/v8/settingsOwnerWrite';
import {settingsGoalWrites, settingsPresetWrites} from '../../../src/features/settings/v8/studySettingsWrites';
import {useSettingsSignOut} from '../../../src/features/settings/v8/useSettingsSignOut';
import {SnackbarProvider} from '../../../src/ui/v8';

const fixture = vi.hoisted(() => ({url: 'https://settings-write-fixture.example.invalid', client: null as (() => SupabaseClient) | null}));
vi.mock('../../../src/data/env', () => ({supabaseUrl: fixture.url, supabasePublishableKey: 'test-publishable-key'}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => fixture.client!()}));

const [alice, bob, subjectId, sessionId] = [1, 2, 3, 4].map(i => `30000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
const prefs = {enabled: false, mode: 'daily', quiet: {start: '22:00', end: '07:00'}} as const;
const settings = {notify: prefs, timeZone: 'UTC'} as Settings;
const subject = {id: subjectId, name: 'Real Analysis', hue: 'violet', glyph: 'A', position: 0} as Subject;
let writes: Array<{request: string; bearer: string | null; body: unknown}>;
let root: Root, host: HTMLDivElement, cache: QueryClient, wasOnline: boolean;
let clientNumber = 0;

function SignOut() {
  const action = useSettingsSignOut();
  return <button type="button" aria-label="Sign out" onClick={() => {void action.signOut();}}>Sign out</button>;
}

function testSession(owner: string) {
  const access_token = [btoa('{}'), btoa(JSON.stringify({sub: owner, session_id: sessionId})), 'test'].join('.');
  return {user: {id: owner} as User, access_token} as Session;
}

function testClient(owner: string) {
  const session = testSession(owner);
  const client = createClient(fixture.url, 'test-publishable-key', {
    auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `test-settings-session-${++clientNumber}`},
    global: {headers: {Authorization: `Bearer ${session.access_token}`}},
  });
  vi.spyOn(client.auth, 'getSession').mockResolvedValue({data: {session}, error: null});
  vi.spyOn(client.auth, 'getUser').mockResolvedValue({data: {user: session.user}, error: null});
  return client;
}

async function http(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const request = url.pathname.split('/rest/v1/').at(-1)!;
  const bearer = new Headers(init?.headers).get('authorization');
  const user_id = bearer === `Bearer ${testSession(alice).access_token}` ? alice : bob;
  if (request === 'settings' && init?.method === 'GET') return Response.json({ui: {}, version: 1});
  if (request === 'presets' && init?.method === 'GET' && url.searchParams.get('user_id') === `eq.${user_id}`) {
    return Response.json({user_id, id: subjectId, version: 2, label: 'Reading', mode: 'pomodoro', subject_id: null,
      project_id: null, checkpoint_id: null, focus_minutes: 25, break_minutes: 5, long_break_minutes: 15, cycles: 4, position: 0,
      archived_at: null, created_at: '2026-12-08T08:00:00Z', updated_at: '2026-12-08T08:00:00Z'});
  }
  if (init?.method === 'POST' || init?.method === 'PATCH') {
    const body = JSON.parse(String(init?.body ?? '{}'));
    writes.push({request, bearer, body});
    if (request === 'rpc/study_goals_command' || request === 'rpc/presets_command') {
      return Response.json({operationId: body.p.operationId, status: 'ok', changed: [{id: subjectId, version: 2}], actionNo: 3,
        ...(request === 'rpc/study_goals_command' && {goal: {...body.p.patch, id: subjectId, version: 2, user_id, archived_at: null,
          created_at: '2026-12-08T08:00:00Z', updated_at: '2026-12-08T08:00:00Z'}})});
    }
    return Response.json({id: subjectId, user_id});
  }
  return Response.json({code: '42501', message: 'Unexpected fixture request'}, {status: 403});
}

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  localStorage.clear();sessionStorage.clear();history.replaceState({}, '', '/lemma/?demo=0&flags=atlasV3,-atlasAgendaV1');
  writes = [];wasOnline = onlineManager.isOnline();onlineManager.setOnline(true);
  vi.stubGlobal('fetch', http);
  const clients = {[alice]: testClient(alice), [bob]: testClient(bob)};
  fixture.client = () => clients[authOwner()!];
  publishAuth({id: alice});
  host = document.createElement('div');document.body.append(host);root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {networkMode: 'online', retry: false}}});
});

afterEach(async () => {
  await act(async () => root.unmount());cache.clear();host.remove();fixture.client = null;
  onlineManager.setOnline(wasOnline);publishAuth(null);vi.unstubAllGlobals();
});

type Page = 'reminders' | 'subject' | 'atlas';

function render(page: Page) {
  if (page === 'atlas') {
    cache.setQueryData(['settings'], settings);
    cache.setQueryData(['atlas-model'], {settings: ATLAS_DEFAULTS, model: {trace: [], facts: {concepts: []}}, health: [], facets: {}});
  }
  const pages = {reminders: <ReminderPreferences settings={settings}/>, subject: <Subjects settings={settings} rows={[subject]} selected={subject}/>,
    atlas: <SettingsDiagnostics/>};
  root.render(<MemoryRouter><QueryClientProvider client={cache}><SnackbarProvider>
    {pages[page]}
  </SnackbarProvider></QueryClientProvider></MemoryRouter>);
}

function button(name: string) {
  return Array.from(host.querySelectorAll('button')).find(button => button.getAttribute('aria-label') === name)!;
}

async function pauseEdit(page: Page, label: string) {
  await act(async () => render(page));
  expect(button(label)).toBeDefined();
  await act(async () => {onlineManager.setOnline(false);button(label).click();});
  const [queued] = cache.getMutationCache().getAll();
  expect(queued?.state.isPaused).toBe(true);
  expect(writes).toEqual([]);
  return queued;
}

async function resume() {
  await act(async () => {onlineManager.setOnline(true);await cache.resumePausedMutations();});
}

describe('OS-L56 offline settings owner binding', () => {
  it.each([['reminders', 'Allow reminders'], ['subject', 'Use λ'], ['atlas', 'Ask confidence before problems']] as const)(
    'rejects a paused %s write after the account changes, even if the component rerenders', async (page, label) => {
      const queued = await pauseEdit(page, label);
      await act(async () => {publishAuth({id: bob});render(page);});
      await resume();
      expect(queued.state.error).toEqual(new Error('The signed-in account changed.'));
      expect(writes).toEqual([]);
      expect(host.querySelector('.v8-snackbar-message')?.textContent).not.toContain('Saved');
    },
  );

  it('resumes the real reminder RPC for the same owner with that owner’s bearer', async () => {
    const queued = await pauseEdit('reminders', 'Allow reminders');
    await resume();
    expect(queued.state.status).toBe('success');
    expect(writes).toEqual([{request: 'rpc/patch_notify_settings', bearer: `Bearer ${testSession(alice).access_token}`,
      body: {p_patch: {enabled: true}}}]);
  });

  it.each(['goal', 'activity'] as const)('does not create a %s when the account changes while authorizing the request', async kind => {
    let release!: (value: {data: {session: Session}; error: null}) => void;
    const pending = new Promise<{data: {session: Session}; error: null}>(resolve => {release = resolve;});
    vi.mocked(fixture.client!().auth.getSession).mockReturnValueOnce(pending);
    const scope = captureSettingsOwner();
    const creation = kind === 'goal' ? settingsGoalWrites(scope).createGoal({
      period: 'week', startDate: '2026-12-07', endDate: '2026-12-13', targetMinutes: 120, timeZone: 'UTC',
    }) : settingsPresetWrites(scope, new Map()).createPreset({label: 'Reading'});
    publishAuth({id: bob});
    release({data: {session: testSession(bob)}, error: null});
    await expect(creation).rejects.toThrow('The signed-in account changed.');
    expect(writes).toEqual([]);
  });

  it('uses the existing versioned study commands and owner-pinned readback when authorized', async () => {
    const scope = captureSettingsOwner();
    const goal = await settingsGoalWrites(scope).createGoal({
      period: 'week', startDate: '2026-12-07', endDate: '2026-12-13', targetMinutes: 120, timeZone: 'UTC',
    });
    expect(goal.record).toMatchObject({id: subjectId, version: 2, targetMinutes: 120});
    const preset = await settingsPresetWrites(scope, new Map()).createPreset({label: 'Reading'});
    expect(preset.record).toMatchObject({id: subjectId, version: 2, label: 'Reading', focusMinutes: 25});
    const bearer = `Bearer ${testSession(alice).access_token}`;
    expect(writes).toMatchObject([
      {request: 'rpc/study_goals_command', bearer, body: {p: {resource: 'study_goals', operation: 'create', patch: {target_minutes: 120}}}},
      {request: 'rpc/presets_command', bearer, body: {p: {resource: 'presets', operation: 'create', patch: {label: 'Reading'}}}},
    ]);
  });

  it('does not queue offline sign-out and leaves the next owner signed in when native authorization spans an account switch', async () => {
    vi.stubGlobal('Capacitor', {isNativePlatform: () => true, getPlatform: () => 'android'});
    const shared = fixture.client!();
    const signOut = vi.spyOn(shared.auth, 'signOut');
    let release!: (value: {data: {session: Session}; error: null}) => void;
    const pending = new Promise<{data: {session: Session}; error: null}>(resolve => {release = resolve;});
    vi.mocked(shared.auth.getSession).mockReturnValueOnce(pending);
    await act(async () => root.render(<QueryClientProvider client={cache}><SignOut/></QueryClientProvider>));
    await act(async () => {onlineManager.setOnline(false);button('Sign out').click();});
    const [action] = cache.getMutationCache().getAll();
    expect(action.state.isPaused).toBe(false);
    await expect.poll(() => vi.mocked(shared.auth.getSession).mock.calls.length).toBe(1);
    await act(async () => {
      publishAuth({id: bob});
      release({data: {session: testSession(bob)}, error: null});
    });
    expect(action.state.data).toBe(false);
    expect(signOut).not.toHaveBeenCalled();
    expect(authOwner()).toBe(bob);
    expect(writes).toEqual([]);
  });

  it('signs out the initiating owner even while React Query is offline', async () => {
    const signOut = vi.spyOn(fixture.client!().auth, 'signOut').mockImplementation(async () => {
      publishAuth(null);
      return {error: null};
    });
    await act(async () => root.render(<QueryClientProvider client={cache}><SignOut/></QueryClientProvider>));
    await act(async () => {onlineManager.setOnline(false);button('Sign out').click();});
    const [action] = cache.getMutationCache().getAll();
    expect(action.state.isPaused).toBe(false);
    expect(action.state.data).toBe(true);
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(authOwner()).toBeNull();
  });
});

describe('OS-L56 Atlas settings writes', () => {
  it('renders a single Atlas tuning editor with no legacy Save form', async () => {
    await act(async () => render('atlas'));
    expect(host.querySelectorAll('[aria-label="Ask confidence before problems"]')).toHaveLength(1);
    expect(host.querySelectorAll('[data-setting-id="atlas-tuning"] input[type="range"]')).toHaveLength(5);
    expect(button('Increase Plan-first minimum minutes')).toBeDefined();
    expect(host.querySelector('form, input[type="number"]')).toBeNull();
    expect(host.textContent).not.toContain('Save Atlas settings');
    const disclosures = [...host.querySelectorAll('.v7-disclosure-trigger')].map(trigger => trigger.textContent);
    expect(disclosures).toEqual(['Scheduling decision', 'Schedule details', 'Knowledge by area', 'Model health', 'Diagnostic key']);
  });

  it('does not dispatch the RPC if the account changes during authorization', async () => {
    let release!: (value: {data: {session: Session}; error: null}) => void;
    const pending = new Promise<{data: {session: Session}; error: null}>(resolve => {release = resolve;});
    vi.mocked(fixture.client!().auth.getSession).mockReturnValueOnce(pending);
    const edit = writeAtlasSettings({ask_confidence: false}, captureSettingsOwner());
    publishAuth({id: bob});
    release({data: {session: testSession(bob)}, error: null});
    await expect(edit).rejects.toThrow('The signed-in account changed.');
    expect(writes).toEqual([]);
  });

  it('validates Atlas settings and sends the audited envelope with the initiating bearer', async () => {
    const scope = captureSettingsOwner();
    await expect(writeAtlasSettings({threshold_p: .99}, scope)).rejects.toThrow('Invalid Atlas setting threshold_p');
    expect(writes).toEqual([]);
    await writeAtlasSettings({ask_confidence: false}, scope);
    expect(writes).toEqual([{request: 'rpc/atlas_command', bearer: `Bearer ${testSession(alice).access_token}`, body: {p: {
      operationId: expect.stringMatching(/^[0-9a-f-]{36}$/), schemaVersion: 1, resource: 'atlas_settings', operation: 'update',
      target: {}, patch: {ask_confidence: false},
    }}}]);
  });

  it('persists demo Atlas edits through the existing overlay', async () => {
    history.replaceState({}, '', '/lemma/?demo=1');
    await writeAtlasSettings({ask_confidence: false}, captureSettingsOwner());
    expect(JSON.parse(localStorage.getItem('lemma.demo.atlas-v3')!)).toEqual({atlas: {ask_confidence: false}, kinds: {}, links: {}});
    expect(writes).toEqual([]);
  });
});
