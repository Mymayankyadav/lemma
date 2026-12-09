import {validateAtlasSettings} from '../../../../supabase/functions/_shared/adaptive/policy';
import {updateAtlasSettings} from '../../../data/adaptive/atlas-api';
import {assertSettingsOwner, settingsOwnerClient, type SettingsOwnerScope} from './settingsOwnerWrite';

export async function writeAtlasSettings(patch: Record<string, unknown>, scope: SettingsOwnerScope) {
  assertSettingsOwner(scope);
  if (scope.mode === 'demo') {
    await updateAtlasSettings(patch);
    return;
  }
  const errors = validateAtlasSettings(patch);
  if (errors.length) throw new Error(errors.join('; '));
  const {db, verify} = await settingsOwnerClient(scope);
  const {error} = await db.rpc('atlas_command', {p: {
    operationId: crypto.randomUUID(), schemaVersion: 1, resource: 'atlas_settings', operation: 'update', target: {}, patch,
  }});
  verify();
  if (error) throw new Error(error.message);
}
