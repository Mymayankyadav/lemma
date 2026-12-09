import type {QueryClient, QueryKey} from '@tanstack/react-query';
import {checked, toDb} from '../../../data/live/helpers';
import {LemmaError} from '../../../data/api';
import {getPresetApi} from '../../../data/presets';
import type {PresetApi, PresetRecord} from '../../../data/presets/contract';
import {getGoalApi, type GoalApi, type GoalRecord} from '../../../data/study-goals';
import {assertSettingsOwner, settingsOwnerClient, type SettingsOwnerScope} from './settingsOwnerWrite';

type BoundOwner = Awaited<ReturnType<typeof settingsOwnerClient>>;
type Target = {id: string; version: number};
type Edit = {operation: string; patch: object; target?: Target};

/** A queued edit carries only the fields the owner changed. */
export function changedStudyFields<Fields extends object>(previous: Fields, next: Fields): Partial<Fields> {
  const patch: Partial<Fields> = {};
  for (const field of Object.keys(next) as (keyof Fields)[]) {
    if (!Object.is(previous[field], next[field])) patch[field] = next[field];
  }
  return patch;
}

/** An earlier list request must not overwrite an accepted write receipt. */
export async function cacheStudyRecord<Row extends Target>(cache: QueryClient, queryKey: QueryKey,
  record: Row, isCurrent: () => boolean, compare?: (left: Row, right: Row) => number) {
  if (!isCurrent()) return false;
  const query = {queryKey, exact: true};
  const interrupted = cache.getQueryState(queryKey)?.fetchStatus !== 'idle';
  await cache.cancelQueries(query);
  if (!isCurrent()) return false;

  const rows = cache.getQueryData<Row[]>(queryKey);
  if (rows) {
    const previous = rows.find(row => row.id === record.id);
    if (!previous || previous.version < record.version) {
      const next = previous ? rows.map(row => row === previous ? record : row) : [...rows, record];
      cache.setQueryData(queryKey, compare ? next.sort(compare) : next);
    }
  }
  if (interrupted || !rows) void cache.invalidateQueries(query);
  return true;
}

async function writeStudyCommand(session: BoundOwner, resource: 'study_goals' | 'presets', edit: Edit, operationId: string) {
  const p = {schemaVersion: 1, resource, operation: edit.operation, operationId, patch: toDb({...edit.patch}),
    ...(edit.target ? {target: {id: edit.target.id}, expectedVersion: edit.target.version} : {target: {}})};
  const call = () => session.db.rpc(resource === 'study_goals' ? 'study_goals_command' : 'presets_command', {p});
  let response = await call();
  session.verify();
  if (response.error && /network|failed to fetch|timeout/i.test(response.error.message)) {
    response = await call();
    session.verify();
  }
  const receipt = checked(response);
  if (receipt.status === 'conflict') throw new LemmaError('conflict', 'This study setting changed elsewhere.');
  const changed = Array.isArray(receipt.changed) && receipt.changed.length === 1 ? receipt.changed[0] : null;
  if (receipt.status !== 'ok' || receipt.operationId !== operationId || typeof changed?.id !== 'string' ||
    (edit.target && changed.id !== edit.target.id) || !Number.isSafeInteger(changed.version) || changed.version < 1) {
    throw new Error('Could not verify the saved study setting.');
  }
  return {id: changed.id as string, version: changed.version as number, receipt,
    actionNo: Number.isSafeInteger(receipt.actionNo) ? Number(receipt.actionNo) : null};
}

export function settingsGoalWrites(scope: SettingsOwnerScope): Pick<GoalApi, 'createGoal' | 'updateGoal' | 'archiveGoal' | 'restoreGoal'> {
  assertSettingsOwner(scope);
  if (scope.mode === 'demo') return getGoalApi();
  async function write(edit: Edit) {
    const session = await settingsOwnerClient(scope);
    const {receipt, id, version, actionNo} = await writeStudyCommand(session, 'study_goals', edit, crypto.randomUUID());
    const row = receipt.goal;
    if (!row || row.user_id !== session.owner || row.id !== id || row.version !== version) throw new Error('Could not verify the saved study goal.');
    const record: GoalRecord = {id, version, period: row.period, startDate: row.start_date, endDate: row.end_date,
      timeZone: row.time_zone, targetMinutes: row.target_minutes, subjectId: row.subject_id, projectId: row.project_id,
      archivedAt: row.archived_at, createdAt: row.created_at, updatedAt: row.updated_at};
    return {record, actionNo};
  }
  return {
    createGoal: patch => write({operation: 'create', patch: {subjectId: null, projectId: null, ...patch}}),
    updateGoal: (id, version, patch) => write({operation: 'update', target: {id, version}, patch}),
    archiveGoal: (id, version) => write({operation: 'archive', target: {id, version}, patch: {}}),
    restoreGoal: (id, version) => write({operation: 'restore', target: {id, version}, patch: {}}),
  };
}

export function settingsPresetWrites(scope: SettingsOwnerScope, retryIds: Map<string, string>):
  Pick<PresetApi, 'createPreset' | 'updatePreset' | 'reorderPreset' | 'archivePreset' | 'restorePreset'> {
  assertSettingsOwner(scope);
  if (scope.mode === 'demo') return getPresetApi();
  async function write(edit: Edit) {
    assertSettingsOwner(scope);
    const session = await settingsOwnerClient(scope);
    const key = JSON.stringify(edit);
    const operationId = retryIds.get(key) ?? crypto.randomUUID();
    retryIds.set(key, operationId);
    const {id, version, actionNo} = await writeStudyCommand(session, 'presets', edit, operationId).catch(error => {
      if (error instanceof LemmaError && error.code !== 'server' && error.code !== 'offline') retryIds.delete(key);
      throw error;
    });
    const result = await session.db.from('presets').select('*').eq('user_id', session.owner).eq('id', id).single();
    session.verify();
    const row = checked(result);
    if (row.user_id !== session.owner || row.id !== id || row.version < version) throw new Error('Could not verify the saved activity.');
    retryIds.delete(key);
    const record: PresetRecord = {id, version: row.version, label: row.label, mode: row.mode,
      subjectId: row.subject_id, projectId: row.project_id, checkpointId: row.checkpoint_id,
      focusMinutes: row.focus_minutes, breakMinutes: row.break_minutes, longBreakMinutes: row.long_break_minutes,
      cycles: row.cycles, position: row.position, archivedAt: row.archived_at, createdAt: row.created_at, updatedAt: row.updated_at};
    return {record, actionNo};
  }
  return {
    createPreset: patch => write({operation: 'create', patch: {mode: 'pomodoro', focusMinutes: 25, breakMinutes: 5, longBreakMinutes: 15,
      cycles: 4, position: 0, subjectId: null, projectId: null, checkpointId: null, ...patch}}),
    updatePreset: (id, version, patch) => write({operation: 'update', target: {id, version}, patch}),
    reorderPreset: (id, version, position) => write({operation: 'reorder', target: {id, version}, patch: {position}}),
    archivePreset: (id, version) => write({operation: 'archive', target: {id, version}, patch: {}}),
    restorePreset: (id, version) => write({operation: 'restore', target: {id, version}, patch: {}}),
  };
}
