import {useSyncExternalStore} from 'react';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {authGeneration, authOwner, onAccountChange} from '../../../data/authBoundary';
import {liveClient} from '../../../data/live/client';
import {checked, owner} from '../../../data/live/helpers';
import {getMode} from '../../../data/mode';
import type {UiPreferences} from '../../../data/types';
import {settingsValuesEqual, SettingsSaveError, useSettingsAutoSave} from './useSettingsAutoSave';

type UiRow = {ui: UiPreferences | null; version: number};

function verifyOwner(generation: number, userId: string | null) {
  if (!userId || getMode() !== 'live' || generation !== authGeneration() || userId !== authOwner()) {
    throw new SettingsSaveError('The signed-in account changed.');
  }
  return userId;
}

async function ownerClient(generation: number, userId: string | null) {
  const id = verifyOwner(generation, userId);
  const db = liveClient();
  if (await owner(db) !== id) throw new SettingsSaveError('The signed-in account changed.');
  verifyOwner(generation, id);
  return {db, id};
}

async function readUiRow(db: ReturnType<typeof liveClient>, id: string, signal?: AbortSignal) {
  const request = db.from('settings').select('ui,version').eq('user_id', id);
  const row = checked(await (signal ? request.abortSignal(signal) : request).single<UiRow>());
  if (!Number.isSafeInteger(row.version) || row.version < 1) throw new Error('Could not verify the settings version');
  return row;
}

function useUiDocument() {
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration);
  const userId = authOwner();
  const key = ['settings-ui-v8', generation, userId] as const;
  const demo = getMode() === 'demo';
  const query = useQuery({queryKey: key, enabled: !demo && !!userId, queryFn: async ({signal}) => {
    const {db, id} = await ownerClient(generation, userId);
    const row = await readUiRow(db, id, signal);
    verifyOwner(generation, id);
    return row;
  }});
  return {query, key, demo, userId, generation};
}

/** The generic Settings adapter does not project this JSON column. Read it under the same owner session. */
export function useSettingsUi() {
  const {query} = useUiDocument();
  return {ui: query.data?.ui, isPending: query.isPending, isError: query.isError, refetch: query.refetch};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function ownValue(record: Record<string, unknown> | undefined, key: string) {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

function mergeUiChange(current: unknown, before: unknown, after: unknown): unknown {
  if (settingsValuesEqual(before, after)) return current;
  if (settingsValuesEqual(current, before) || settingsValuesEqual(current, after)) return after;
  if (isRecord(current) && (isRecord(before) || before === undefined) && (isRecord(after) || after === undefined)) {
    const next = {...current};
    for (const key of new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])) {
      const value = mergeUiChange(ownValue(current, key), ownValue(before, key), ownValue(after, key));
      if (value === undefined) delete next[key];
      else Object.defineProperty(next, key, {value, enumerable: true, configurable: true, writable: true});
    }
    return Object.keys(next).length === 0 && after === undefined ? undefined : next;
  }
  throw new SettingsSaveError('This preference changed on another device. Your saved settings have been refreshed.');
}

export function useSettingsUiEditor() {
  const cache = useQueryClient();
  const {query, key, demo, userId, generation} = useUiDocument();
  const editor = useSettingsAutoSave<UiPreferences>({
    value: query.data?.ui ?? {}, equal: settingsValuesEqual,
    restore: (current, previous, saved) => {
      try {return mergeUiChange(current, saved, previous) as UiPreferences;}
      catch {return current;}
    },
    persist: async (next, previous) => {
      if (demo || !query.isSuccess) throw new SettingsSaveError('Wait for your settings to finish loading.');
      const {db, id} = await ownerClient(generation, userId);
      async function accept(row: UiRow) {
        await cache.cancelQueries({queryKey: key, exact: true});
        verifyOwner(generation, id);
        cache.setQueryData<UiRow>(key, prior => prior && prior.version > row.version ? prior : row);
      }
      // The version predicate prevents a whole-document write from dropping an edit from another tab or device.
      for (let attempt = 0; attempt < 3; attempt++) {
        const fresh = await readUiRow(db, id);
        verifyOwner(generation, id);
        let merged: UiPreferences;
        try {merged = mergeUiChange(fresh.ui ?? {}, previous, next) as UiPreferences;}
        catch (error) {await accept(fresh);throw error;}
        if (settingsValuesEqual(merged, fresh.ui ?? {})) {await accept(fresh);return;}
        const result = await db.from('settings').update({ui: merged}).eq('user_id', id).eq('version', fresh.version)
          .select('ui,version').maybeSingle<UiRow>();
        verifyOwner(generation, id);
        if (result.error) throw result.error;
        if (result.data) {
          if (result.data.version <= fresh.version || !settingsValuesEqual(merged, result.data.ui)) throw new Error('Could not verify the saved UI preferences');
          await accept(result.data);
          return;
        }
      }
      await accept(await readUiRow(db, id));
      throw new SettingsSaveError('Settings kept changing. Try again.');
    },
  });
  return {ui: editor.value, save: editor.save, isPending: query.isPending, isError: query.isError, refetch: query.refetch};
}
