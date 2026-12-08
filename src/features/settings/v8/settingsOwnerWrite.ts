import {useMutation} from '@tanstack/react-query';
import {createClient} from '@supabase/supabase-js';
import {getApi} from '../../../data';
import type {SettingsPatch} from '../../../data/api';
import {authGeneration, authOwner} from '../../../data/authBoundary';
import {deviceSessionId, readDeviceSession} from '../../../data/deviceSession';
import {supabasePublishableKey, supabaseUrl} from '../../../data/env';
import {liveClient} from '../../../data/live/client';
import {checked, toDb} from '../../../data/live/helpers';
import {getDemoProfile, getMode, type DemoProfile} from '../../../data/mode';
import type {Subject} from '../../../data/types';

export type SettingsOwnerScope = Readonly<
  {mode: 'demo'; profile: DemoProfile} |
  {mode: 'live'; owner: string | null; generation: number; savedSession: ReturnType<typeof readDeviceSession>}
>;

export function captureSettingsOwner(): SettingsOwnerScope {
  return getMode() === 'demo' ? {mode: 'demo', profile: getDemoProfile()} :
    {mode: 'live', owner: authOwner(), generation: authGeneration(), savedSession: readDeviceSession()};
}

export function isSettingsOwnerCurrent(scope: SettingsOwnerScope) {
  if (getMode() !== scope.mode) return false;
  if (scope.mode === 'demo') return getDemoProfile() === scope.profile;
  if (!scope.owner || scope.owner !== authOwner() || scope.generation !== authGeneration()) return false;
  const saved = readDeviceSession();
  return (!saved || saved.ownerId === scope.owner) &&
    (!scope.savedSession || saved?.sessionId === scope.savedSession.sessionId);
}

export function assertSettingsOwner(scope: SettingsOwnerScope) {
  if (!isSettingsOwnerCurrent(scope)) throw new Error('The signed-in account changed.');
}

/** Keep the app session fixed while PostgREST or an Edge function obtains its bearer and sends a write. */
export async function settingsOwnerClient(scope: SettingsOwnerScope) {
  assertSettingsOwner(scope);
  if (scope.mode !== 'live' || !scope.owner) throw new Error('Sign in to change these settings.');
  const expectedOwner = scope.owner;
  const {data: {session}, error} = await liveClient().auth.getSession();
  assertSettingsOwner(scope);
  if (error || !session || session.user.id !== expectedOwner) throw new Error('The signed-in account changed.');
  const token = session.access_token;
  const sessionId = deviceSessionId(token, expectedOwner);
  if (!sessionId) throw new Error('Could not verify the signed-in account.');
  if (!supabaseUrl || !supabasePublishableKey) throw new Error('Lemma configuration is missing.');
  const started = scope.savedSession ?? readDeviceSession();
  const sameSession = (saved: ReturnType<typeof readDeviceSession>) => saved?.ownerId === expectedOwner && saved.sessionId === sessionId;
  const verify = () => {
    assertSettingsOwner(scope);
    const saved = readDeviceSession();
    if ((started && !sameSession(started)) || ((started || saved) && !sameSession(saved))) throw new Error('The signed-in account changed.');
  };
  verify();
  const db = createClient(supabaseUrl, supabasePublishableKey, {
    accessToken: async () => token,
    global: {headers: {Authorization: `Bearer ${token}`}, fetch: (input, init) => {
      verify();
      return fetch(input, init);
    }},
  });
  return {db, owner: expectedOwner, sessionId, verify};
}

/** TanStack may defer execution. The variables keep their initiating scope even when hook options change. */
export function useSettingsOwnerMutation<Input, Result>(
  write: (input: Input, scope: SettingsOwnerScope) => Promise<Result>,
  onSuccess?: (result: Result, input: Input, scope: SettingsOwnerScope) => void | Promise<unknown>,
) {
  const scope = captureSettingsOwner();
  const mutation = useMutation({
    mutationFn: async ({scope, input}: {scope: SettingsOwnerScope; input: Input}) => {
      assertSettingsOwner(scope);
      const result = await write(input, scope);
      assertSettingsOwner(scope);
      return result;
    },
    onSuccess: async (result, {scope, input}) => {
      assertSettingsOwner(scope);
      await onSuccess?.(result, input, scope);
      assertSettingsOwner(scope);
    },
  });
  return {...mutation, mutate: (input: Input) => mutation.mutate({scope, input}),
    mutateAsync: (input: Input) => mutation.mutateAsync({scope, input})};
}

export async function writeOwnerSettings(patch: SettingsPatch, scope: SettingsOwnerScope) {
  if (scope.mode === 'demo') {await getApi().updateSettings(patch);return;}
  const {db, owner, verify} = await settingsOwnerClient(scope);
  const columns = toDb(patch);
  if ('clock24h' in patch) {columns.clock_24h = patch.clock24h;delete columns.clock24h;}
  for (const key of ['connector_secret', 'connector_last_client', 'connector_last_seen_at', 'user_id']) delete columns[key];
  if (patch.notify && typeof patch.notify === 'object') {
    const result = await db.rpc('patch_notify_settings', {p_patch: patch.notify});
    verify();checked(result);
    delete columns.notify;
  }
  if (Object.keys(columns).length) {
    const result = await db.from('settings').update(columns).eq('user_id', owner).select('user_id').single();
    verify();checked(result);
  }
}

export async function writeOwnerSubject({id, patch}: {id: string; patch: Partial<Pick<Subject, 'name' | 'glyph'>>}, scope: SettingsOwnerScope) {
  if (scope.mode === 'demo') {await getApi().updateSubject(id, patch);return;}
  const {db, owner, verify} = await settingsOwnerClient(scope);
  const result = await db.from('subjects').update(patch).eq('user_id', owner).eq('id', id).select('id').single();
  verify();checked(result);
}
