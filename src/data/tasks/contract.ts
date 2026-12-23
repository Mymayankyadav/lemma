// v6 task contract (priority run 2026-11-06, owner-setup). One typed interface shared by the demo adapter
// (src/data/tasks/demo.ts), the live adapter (src/data/tasks/live.ts, over public.task_command) and every screen
// that shows or edits tasks (backlog sheet, planner, Today, MCP parity tests). Shapes follow public.tasks
// (supabase/migrations/20261106160000_v6_tasks.sql) in camelCase. Screens import only this file and getTaskApi()
// from ./index, so adapters and screens can be built in parallel. Change it only additively.
import { LemmaError } from '../api';
import type { StudyReceipt } from '../study/contract';

export type TaskStatus = 'backlog' | 'in_progress' | 'completed' | 'cancelled';
export type TaskPriority = 'low' | 'normal' | 'high';
/** A due date is a civil date (YYYY-MM-DD); a due instant is an ISO instant. Never treat one as the other. */
export type TaskDue = { kind: 'none' } | { kind: 'date'; date: string } | { kind: 'instant'; at: string };

export interface TaskLinks {
 subjectId?: string | null;
 projectId?: string | null;
 checkpointId?: string | null;
}

export interface TaskPart { id: string; title: string; done: boolean }

export interface TaskDetails {
 parts?: TaskPart[];
 link?: string | null;
 fileId?: string | null;
 remindAt?: string | null;
}
export type TaskExtraPatch = Omit<TaskDetails, 'parts'> & { parts?: TaskPart[] | null };

export interface TaskRecord extends TaskLinks, TaskDetails {
 id: string;
 title: string;
 body: string;
 /** Whole minutes, or null when not estimated. */
 estimateMinutes: number | null;
 priority: TaskPriority;
 due: TaskDue;
 /** Order within a status column; lower first. */
 position: number;
 status: TaskStatus;
 /** Set exactly when status is completed. */
 completedAt: string | null;
 version: number;
 createdAt: string;
 updatedAt: string;
}

export interface NewTask extends TaskLinks {
 /** Optional stable operation identifier for an explicit draft retry. */
 operationId?: string;
 title: string;
 body?: string;
 estimateMinutes?: number | null;
 priority?: TaskPriority;
 due?: TaskDue;
 position?: number;
}

export type TaskPatch = Partial<Pick<TaskRecord, 'title' | 'body' | 'estimateMinutes' | 'priority' | 'due' | 'position' | 'status'>> & TaskLinks;

export interface TaskQuery {
 /** Default: backlog and in_progress. */
 status?: TaskStatus[];
 /** Inclusive start instant, in the owner's chosen time zone. */
 completedSince?: string;
 /** Page size, 1–50; default 20. */
 limit?: number;
 /** Opaque cursor from a previous page. */
 cursor?: string | null;
}

function taskInstant(value: unknown): value is string {
 return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10) === value.slice(0,10);
}

/** Keep old unbounded cursors valid, and bind new cursors to their entire filter. */
export function taskFilterKey(statuses: TaskStatus[], since?: string): string {
 const key = statuses.join(',');
 if (since === undefined) return key;
 if (!taskInstant(since)) throw new LemmaError('invalid', 'Invalid task completion time');
 return key + '@' + since;
}

/** One bounded page; total counts all tasks matching the query, not just this page. */
export interface TaskPage { items: TaskRecord[]; total: number; nextCursor: string | null }

export interface TaskApi {
 readonly mode: 'live' | 'demo';
 /** Ordered by status, then position, then createdAt. */
 listTasks(query?: TaskQuery): Promise<TaskPage>;
 getTask(id: string): Promise<TaskRecord | null>;
 /** Look up a create receipt before repeating an uncertain write. */
 createdTask?(operationId:string): Promise<TaskRecord | null>;
 createTask(input: NewTask): Promise<StudyReceipt<TaskRecord>>;
 /** Fails with a conflict when expectedVersion is stale. Setting status completed sets completedAt; leaving it clears completedAt. */
 updateTask(id: string, expectedVersion: number, patch: TaskPatch, options?: {operationId?:string}): Promise<StudyReceipt<TaskRecord>>;
 /** Only the listed details change. Null removes a value, including the list of parts. */
 updateTaskExtra?(id: string, expectedVersion: number, patch: TaskExtraPatch): Promise<StudyReceipt<TaskRecord>>;
 restoreDeletedTask?(task:TaskRecord,actionNo:number|null):Promise<TaskRecord>;
 deleteTask(id: string, expectedVersion: number): Promise<StudyReceipt<{ id: string }>>;
}

export function validTaskParts(parts: unknown): parts is TaskPart[] {
 if (!Array.isArray(parts) || parts.length > 50) return false;
 const ids = new Set<string>();
 for (const part of parts) {
  if (!part || typeof part !== 'object' || Array.isArray(part) || Object.keys(part).length !== 3 ||
      typeof part.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(part.id) || ids.has(part.id) ||
      typeof part.title !== 'string' || !part.title || part.title.trim() !== part.title ||
      [...part.title].length > 200 || typeof part.done !== 'boolean') return false;
  ids.add(part.id);
 }
 return true;
}

/** Validate both adapters identically. Never spread unknown fields into a demo record. */
export function taskDetails(patch: TaskExtraPatch): TaskDetails {
 const invalid = () => new LemmaError('invalid', 'Invalid task details');
 if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw invalid();
 const fields = Object.keys(patch);
 if (!fields.length || fields.some(key => !['parts','link','fileId','remindAt'].includes(key))) throw invalid();
 const out: TaskDetails = {};
 if ('parts' in patch) {
  const parts = patch.parts === null ? [] : patch.parts;
  if (!validTaskParts(parts)) throw invalid();
  out.parts = parts.map(({id,title,done}) => ({id,title,done}));
 }
 if ('link' in patch) {
  const url = patch.link;
  if (url !== null && (typeof url !== 'string' || [...url].length > 2000 ||
      !/^https?:\/\/[^/@?#]+(?:[/?#]|$)/.test(url) || /[\s\\\p{Cc}]/u.test(url))) throw invalid();
  out.link = url;
 }
 if ('fileId' in patch) {
  if (patch.fileId !== null && (typeof patch.fileId !== 'string' || !patch.fileId.trim())) throw invalid();
  out.fileId = patch.fileId;
 }
 if ('remindAt' in patch) {
  if (patch.remindAt !== null && !taskInstant(patch.remindAt)) throw invalid();
  out.remindAt = patch.remindAt;
 }
 return out;
}

/** A tick is an assignment to one stable id, never a toggle of another device's new list. */
export async function setTaskPartDone(api: TaskApi, task: TaskRecord, partId: string, done: boolean): Promise<StudyReceipt<TaskRecord>> {
 const save = api.updateTaskExtra;
 if (!save) throw new TaskNotImplemented(api.mode, 'updateTaskExtra');
 const changed = () => new LemmaError('conflict', 'This changed on another device.');
 const apply = (current: TaskRecord) => {
  const parts = current.parts;
  if (!parts?.some(part => part.id === partId)) throw changed();
  return save(current.id, current.version, {parts: parts.map(part => part.id === partId ? {...part, done} : part)});
 };
 try { return await apply(task); }
 catch (error) {
  if (!(error instanceof LemmaError) || error.code !== 'conflict') throw error;
  const fresh = await api.getTask(task.id);
  if (!fresh || fresh.parts?.find(part => part.id === partId)?.done === done) throw changed();
  return apply(fresh);
 }
}

export class TaskNotImplemented extends Error {
 readonly code = 'not_implemented';
 constructor(mode: string, method: string) { super(`tasks ${mode} adapter: ${method} is not implemented yet`); this.name = 'TaskNotImplemented'; }
}

/** An adapter that reads nothing and refuses writes: the placeholder until the demo and live adapters land. */
export function emptyTaskApi(mode: 'live' | 'demo'): TaskApi {
 const refuse = (method: string) => () => Promise.reject(new TaskNotImplemented(mode, method));
 return {
  mode,
  listTasks: () => Promise.resolve({ items: [], total: 0, nextCursor: null }),
  getTask: () => Promise.resolve(null),
  createTask: refuse('createTask'),
  updateTask: refuse('updateTask'),
  deleteTask: refuse('deleteTask'),
 };
}
