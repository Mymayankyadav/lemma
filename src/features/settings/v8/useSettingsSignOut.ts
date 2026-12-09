import {useMutation, useQueryClient} from '@tanstack/react-query';
import {getApi} from '../../../data';
import {authGeneration, authOwner} from '../../../data/authBoundary';
import {readDeviceSession} from '../../../data/deviceSession';
import {liveClient} from '../../../data/live/client';
import {fail} from '../../../data/live/helpers';
import {getMode} from '../../../data/mode';
import {clearOwnerChangesCursor} from '../../../data/sync';
import {isNative} from '../../../platform/native';
import {captureSettingsOwner, isSettingsOwnerCurrent, settingsOwnerClient, type SettingsOwnerScope} from './settingsOwnerWrite';

export function useSettingsSignOut() {
  const scope = captureSettingsOwner();
  const cache = useQueryClient();
  const mutation = useMutation({networkMode: 'always', retry: false, mutationFn: async (scope: SettingsOwnerScope) => {
    if (!isSettingsOwnerCurrent(scope)) return false;
    if (scope.mode === 'demo') {
      await getApi().signOut();
      if (!isSettingsOwnerCurrent(scope)) return false;
    } else {
      if (isNative()) {
        try {
          const {deviceKey} = await import('../../../platform/deviceCommands');
          const {db, verify} = await settingsOwnerClient(scope);
          verify();
          await db.rpc('unregister_push_token', {p_key: deviceKey()});
        } catch { /* Android delivery also checks the saved account after an offline sign-out. */ }
      }
      if (!isSettingsOwnerCurrent(scope)) return false;
      const {error} = await liveClient().auth.signOut();
      const current = authOwner(), stored = readDeviceSession();
      if (getMode() !== 'live' || (current && (current !== scope.owner || authGeneration() !== scope.generation)) ||
          (stored && (stored.ownerId !== scope.owner || (scope.savedSession && stored.sessionId !== scope.savedSession.sessionId)))) return false;
      if (error) fail(error);
      sessionStorage.removeItem('lemma:oauth-return');
    }
    clearOwnerChangesCursor();
    void cache.cancelQueries();
    cache.removeQueries({predicate: query => query.queryKey[0] !== 'auth'});
    cache.setQueryData(['auth'], null);
    return true;
  }});
  return {...mutation, signOut: () => mutation.mutateAsync(scope)};
}
