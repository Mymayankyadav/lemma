import type {NewTask, TaskApi, TaskDue, TaskRecord} from '../data/tasks/contract';
import {isNative} from '../platform/native';
import {defineAction, type Check, type KnownTask, type PathValue} from './types';
import {checkPath} from './open';
import {addDays, dayWords, first, isPast, joined, lengthWords} from './words';

const KEYS = ['tasks', 'home', 'calendar'];
export interface TaskValues {title: string; date: string | null; time: string | null; minutes: number | null; priority: 'low' | 'normal' | 'high'; path: PathValue | null; remind?: true;beforeTime?:true}
export function reminderTime(at:string,values:Pick<TaskValues,'beforeTime'>) {
  return values.beforeTime?new Date(Date.parse(at)-30*60_000).toISOString():at;
}
export interface TaskPick {task: KnownTask}
export interface TaskMoveValues extends TaskPick {date: string; time: string | null}

async function due(date: string | null, time: string | null, zone: string): Promise<TaskDue | null> {
  if (!date) return {kind: 'none'};
  if (!time) return {kind: 'date', date};
  const {instantInZone} = await import('../features/calendar/block-sheet/blockTime');
  const at = instantInZone(date + 'T' + time, zone);
  return at ? {kind: 'instant', at} : null;
}
/** The task as it is now, or the reason to stop. */
async function current(known: KnownTask): Promise<{task: TaskRecord} | Extract<Check, {ok: false}>> {
  const {getTaskApi} = await import('../data/tasks');
  const task = await getTaskApi().getTask(known.id);
  if (!task) return {ok: false, why: 'gone', says: 'That task is not there any more.'};
  if (task.title !== known.title || task.version !== known.version) return {ok: false, why: 'changed', says: '“' + known.title + '” changed since you wrote this.'};
  if (task.status === 'completed' || task.status === 'cancelled') return {ok: false, why: 'changed', says: '“' + known.title + '” is already closed.'};
  return {task};
}
async function checkTask(values: TaskPick): Promise<Check> {
  const now = await current(values.task);
  return 'task' in now ? {ok: true} : now;
}
const read = async (known: KnownTask) => {
  const now = await current(known);
  if (!('task' in now)) throw Error(now.says);
  return now.task;
};

function refreshReminders(task: TaskRecord) {
  if (!task.remindAt || !isNative()) return;
  void import('../platform/start').then(({refreshChosenReminders}) => refreshChosenReminders()).catch(() => {
    // The phone refreshes the full schedule again on resume.
  });
}

/** A task and its chosen time use separate owner commands. Accept a lost reply
 * only for the matching reminder, and never delete a task someone else edited. */
async function attachReminder(api: TaskApi, task: TaskRecord, at: string, assertCurrent: () => void) {
  const applied = (row: TaskRecord | null) => row?.id === task.id && row.version === 2 &&
    !!row.remindAt && Date.parse(row.remindAt) === Date.parse(at);
  if (applied(task)) return task;
  if (task.version !== 1 || !api.updateTaskExtra) throw Error('Check this task first.');
  try {
    const {record} = await api.updateTaskExtra(task.id, task.version, {remindAt: at});
    assertCurrent();
    if (!applied(record)) throw Error('Check this reminder first.');
    return record;
  } catch (error) {
    assertCurrent();
    const fresh = await api.getTask(task.id);
    assertCurrent();
    if (fresh && applied(fresh)) return fresh;
    if (fresh && fresh.version === task.version && !fresh.remindAt) await api.deleteTask(task.id, task.version);
    throw error;
  }
}

export const taskAdd = defineAction<TaskValues>({
  name: 'Add a task', area: 'tasks', says: ['buy graph paper friday', 'remind me to call the library before six', 'task finish problem 4 30 min high'],
  class: 'one-yes', undo: 'tested', offline: 'waits', leaves: 'account', knows: ['paths'],
  reads: {
    cues: [
      ...['^remind me to', '^remind me', '^remind me about', '^task', '^todo', '^to do', '^add task', '^add a task', '^add a task to', '^new task', '^i need to', '^i have to',
        '^i must', '^need to', '^have to', '^must', "^don't forget to", '^dont forget to', '^remember to', 'yaad dilana$', 'yaad dila dena$', 'yaad dila do$', '^mujhe yaad dilana', 'karna hai$',
        'karni hai$', 'karne hai$', 'karna h$', 'reminder$', '^reminder to', '^reminder', '^mujhe'].map(words => ({words, weight: words === '^mujhe' ? .2 : .86})),
      // A plain request to oneself. Without a day or a time it is only offered: a note is never made a task by guessing.
      ...['^answer', '^call', '^buy', '^get', '^email', '^mail', '^text', '^message', '^ask', '^finish', '^submit', '^return', '^book', '^print', '^read', '^write', '^fix', '^send', '^pick up', '^collect',
        '^renew', '^clean', '^wash', '^check', '^prepare', '^solve', '^revise', '^complete', '^meet', '^visit', '^bring', '^pack', '^download', '^upload', '^apply', '^fill', '^register',
        '^reply to', '^talk to', '^tell', '^give', '^take', '^cancel', '^plan', '^sign', '^scan', '^learn', '^memorise', '^practise', '^practice'].map(words => ({words, weight: .5, keep: true as const})),
      ...['karna$', 'lena$', 'lana$', 'dena$', 'bhejna$', 'khareedna$', 'kharidna$', 'le aana$', 'ko call$', 'jana hai$', 'jaana hai$'].map(words => ({words, weight: .5, keep: true as const})),
    ],
    slots: {date: 'takes', time: 'takes', minutes: 'takes', priority: 'takes', path: 'takes'}, tense: 'future', text: 'needs',
    make({values, text, said, cue, beforeTime}, context) {
      const plain = !/remind|task|to ?do|need|must|have|forget|remember|yaad|karn[aie] h/.test(cue);
      const time = values.time ?? null;
      let date = values.date ?? (time ? context.today : null);
      const assumed: (keyof TaskValues & string)[] = [];
      if (time && !said.has('date')) {assumed.push('date'); if (date && isPast(date, time, context)) date = addDays(date, 1);}
      const remind = time && /remind|yaad/.test(cue);
      return {values: {title: first(text), date, time, minutes: values.minutes ?? null, priority: values.priority ?? 'normal',
        path: values.path ?? null, ...(remind && {remind: true as const}), ...(remind && beforeTime && {beforeTime:true as const})}, assumed,
        surer: plain && (date || values.priority || values.minutes || cue === 'buy') ? .28 : 0};
    },
  },
  needs: [{field: 'title', slot: 'text', ask: 'What is there to do?'}], touches: () => null,
  button: () => 'Add task',
  tells: (values, {today}) => joined(values.title, values.date && dayWords(values.date, today), values.time, values.minutes ? lengthWords(values.minutes) : null,
    values.priority !== 'normal' && values.priority, values.path?.title),
  async check(values, context) {
    if (!values.title.trim() || values.title.length > 200) return {ok: false, why: 'not-allowed', says: 'Give the task a title of up to 200 letters.'};
    if (!await due(values.date, values.time, context.zone)) return {ok: false, why: 'not-allowed', says: 'That time does not exist on this day.'};
    return await checkPath(values.path) ?? {ok: true};
  },
  async run(values, context) {
    const {getTaskApi} = await import('../data/tasks');
    const when = await due(values.date, values.time, context.zone);
    context.assertCurrent();
    const input: NewTask = {operationId:context.operationId, title: values.title, estimateMinutes: values.minutes, priority: values.priority, due: when!,
      ...(values.path && {projectId: values.path.id, subjectId: values.path.subjectId})};
    const api = getTaskApi();
    if (values.remind && (!api.updateTaskExtra || when?.kind !== 'instant')) throw Error('Check the reminder time first.');
    const {record: created, actionNo} = await api.createTask(input);
    context.assertCurrent();
    const record = values.remind && when?.kind === 'instant'
      ? await attachReminder(api, created, reminderTime(when.at,values), context.assertCurrent) : created;
    refreshReminders(record);
    context.invalidate?.(KEYS);
    return {actionNo, message: 'Task added', undo: async () => {
      await api.deleteTask(record.id, record.version);
      refreshReminders(record);
      context.invalidate?.(KEYS);
    }};
  },
});

export const taskDone = defineAction<TaskPick>({
  name: 'Mark a task done', area: 'tasks', says: ['problem set 6 done', 'finished the reading notes', 'graph paper ho gaya'],
  class: 'one-yes', undo: 'tested', offline: 'waits', leaves: 'account', knows: ['tasks'],
  reads: {
    cues: ['done$', '^done', '^done with', 'is done$', '^finished', '^completed', 'finished$', 'completed$', '^tick', '^tick off', '^mark', 'as done$', 'ho gaya$', 'ho gayi$', 'kar liya$', 'kar li$', 'khatam$',
      '^i finished', '^i did', 'complete$'].map(words => ({words, weight: .62})),
    slots: {task: 'needs'}, text: 'none',
    make: ({values}) => values.task ? {values: {task: values.task}, surer: .24} : null,
  },
  needs: [{field: 'task', slot: 'task', ask: 'Which task?'}], touches: values => 'task:' + values.task.id,
  button: () => 'Mark done', tells: values => values.task.title + ', done',
  check: checkTask,
  async run(values, context) {
    const {getTaskApi} = await import('../data/tasks');
    const before = await read(values.task);
    context.assertCurrent();
    const api = getTaskApi(), {record,actionNo} = context.waited
      ? await api.updateTask(before.id,before.version,{status:'completed'},{operationId:context.operationId})
      : await api.updateTask(before.id,before.version,{status:'completed'});
    refreshReminders(before);
    context.invalidate?.(KEYS);
    return {actionNo, message: '“' + before.title + '” is done', undo: async () => {
      await api.updateTask(record.id, record.version, {status: before.status});
      refreshReminders(before);
      context.invalidate?.(KEYS);
    }};
  },
});

export const taskMove = defineAction<TaskMoveValues>({
  name: 'Move a task to another day', area: 'tasks', says: ['problem set 6 to thursday', 'move the reading notes to tomorrow'],
  class: 'one-yes', undo: 'tested', offline: 'waits', leaves: 'account', knows: ['tasks'],
  reads: {
    cues: [...['^move', '^shift', '^push', '^postpone', '^reschedule', '^delay', 'moved to', '^put', '^make', 'shift karo$', 'kar do$'].map(words => ({words, weight: .5})),
      {words: 'to', weight: .3}, {words: 'due', weight: .4}],
    slots: {task: 'needs', date: 'takes', time: 'takes'}, tense: 'future', text: 'none',
    make({values}, context) {
      if (!values.task || (!values.date && !values.time)) return null;
      return {values: {task: values.task, date: values.date ?? values.task.due ?? context.today, time: values.time ?? null}, surer: .36, assumed: values.date ? [] : ['date']};
    },
  },
  needs: [{field: 'task', slot: 'task', ask: 'Which task?'}, {field: 'date', slot: 'date', ask: 'To which day?'}], touches: values => 'task:' + values.task.id,
  button: () => 'Move it', tells: (values, {today}) => values.task.title + ', ' + joined(dayWords(values.date, today), values.time),
  async check(values, context) {
    if (!await due(values.date, values.time, context.zone)) return {ok: false, why: 'not-allowed', says: 'That time does not exist on this day.'};
    return checkTask(values);
  },
  async run(values, context) {
    const {getTaskApi} = await import('../data/tasks');
    const before = await read(values.task), when = await due(values.date, values.time, context.zone);
    context.assertCurrent();
    const api = getTaskApi(), {record,actionNo} = context.waited
      ? await api.updateTask(before.id,before.version,{due:when!},{operationId:context.operationId})
      : await api.updateTask(before.id,before.version,{due:when!});
    refreshReminders(before);
    context.invalidate?.(KEYS);
    return {actionNo, message: '“' + before.title + '” moved', undo: async () => {
      await api.updateTask(record.id, record.version, {due: before.due});
      refreshReminders(before);
      context.invalidate?.(KEYS);
    }};
  },
});

export const taskRemove = defineAction<TaskPick>({
  name: 'Delete a task', area: 'tasks', says: ['delete the task graph paper'],
  class: 'own-yes', undo: 'tested', offline: 'needs', leaves: 'account', knows: ['tasks'],
  reads: {
    cues: ['^delete', '^delete the task', '^delete task', '^remove', '^remove the task', '^remove task', '^trash', 'hata do$', 'delete kar do$', 'delete karo$'].map(words => ({words, weight: .6})),
    slots: {task: 'needs'}, text: 'none', make: ({values}) => values.task ? {values: {task: values.task}, surer: .24} : null,
  },
  needs: [{field: 'task', slot: 'task', ask: 'Which task?'}], touches: values => 'task:' + values.task.id,
  button: () => 'Delete task', tells: values => values.task.title + ', deleted',
  check: checkTask,
  async run(values, context) {
    const {getTaskApi} = await import('../data/tasks');
    const before = await read(values.task);
    context.assertCurrent();
    const api = getTaskApi(), receipt = await api.deleteTask(before.id, before.version);
    refreshReminders(before);
    context.invalidate?.(KEYS);
    return {actionNo:receipt.actionNo, message: '“' + before.title + '” deleted', undo: !api.restoreDeletedTask ? null : async () => {
      await api.restoreDeletedTask!(before, receipt.actionNo);
      refreshReminders(before);
      context.invalidate?.(KEYS);
    }};
  },
});
