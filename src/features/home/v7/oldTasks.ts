import type {TaskApi, TaskRecord} from '../../../data/tasks/contract';
import {shiftDay} from '../../calendar/model';
import {dueDay} from '../../tasks/v7/tasksModel';

export function oldTodayTasks(tasks: readonly TaskRecord[], day: string, zone: string, dismissed: ReadonlySet<string>): TaskRecord[] {
  const cutoff = shiftDay(day, -7);
  return tasks.filter(task => {
    const date = dueDay(task, zone);
    return (task.status === 'backlog' || task.status === 'in_progress') && !!date && date < cutoff && !dismissed.has(task.id);
  });
}

type Cleared = {task: TaskRecord; version: number};

/** Use each command's returned version for Undo; never overwrite a subsequent edit.
 * The task API has no batch command, so preserve successful receipts on partial failure. */
export async function clearOldTaskDates(api: Pick<TaskApi, 'updateTask'>, tasks: readonly TaskRecord[], current: () => boolean) {
  const cleared: Cleared[] = [];
  let failed = 0;
  for (const task of tasks) {
    if (!current()) break;
    try {
      const receipt = await api.updateTask(task.id, task.version, {due: {kind: 'none'}});
      cleared.push({task, version: receipt.record.version});
    } catch { failed++; }
  }
  return {cleared, failed, undo: async () => {
    let restored = 0;
    for (const {task, version} of cleared) {
      if (!current()) break;
      try { await api.updateTask(task.id, version, {due: task.due}); restored++; } catch { /* a newer edit wins */ }
    }
    return restored;
  }};
}

export function readDismissedOldTasks(storage: Pick<Storage, 'getItem'>, key: string | null): Set<string> {
  if (!key) return new Set();
  try {
    const value: unknown = JSON.parse(storage.getItem(key) ?? '[]');
    return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []);
  } catch { return new Set(); }
}

export function dismissOldTasks(storage: Pick<Storage, 'getItem' | 'setItem'>, key: string, tasks: readonly TaskRecord[]) {
  const dismissed = readDismissedOldTasks(storage, key);
  tasks.forEach(task => dismissed.add(task.id));
  storage.setItem(key, JSON.stringify([...dismissed]));
}
