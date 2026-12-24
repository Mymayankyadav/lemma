/**
 * N123 · N1 reminders the phone computes itself. Without a push service (the Owner chose no Firebase), the app
 * schedules what it can know offline from its last snapshot: cards due at the preferred study time and the start of
 * planned study blocks. The rules mirror Settings › Reminders: the main switch, the schedule, each kind, the due
 * threshold, quiet hours and "at most N a day". Pure, so it is unit-tested; the native side only posts at `at`.
 */
import type {NotifyPrefs} from '../data/types';
import type {CalendarBlockRecord} from '../data/study/contract';
import type {TaskApi, TaskRecord} from '../data/tasks/contract';
import type {LemmaNativePlugin, NativeReminder, NativeReminderPlan} from './bridge';

const HORIZON_MS = 48 * 3600_000;
/** AW4 (v7 UX audit r3, Owner decision E16): the reminder kinds this phone can deliver itself (`planReminders` reads
 *  only these). Every other kind needs a push service, so in the app it waits in the Inbox and has no switch. */
export const PHONE_REMINDER_KINDS = ['due', 'plan'] as const;

/** Local wall-clock parts of an instant in an IANA zone. */
export function zonedParts(ms: number, zone: string): {date: string; time: string; minutes: number} {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).formatToParts(new Date(ms)).map(part => [part.type, part.value]));
  const time = parts.hour + ':' + parts.minute;
  return {date: parts.year + '-' + parts.month + '-' + parts.day, time, minutes: Number(parts.hour) * 60 + Number(parts.minute)};
}
/** The instant of a local date and HH:MM in a zone (the first match on a DST fold). */
export function zonedInstant(date: string, time: string, zone: string): number {
  const [y, m, d] = date.split('-').map(Number), [hh, mm] = time.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  let guess = wall;
  for (let i = 0; i < 3; i++) {
    const seen = zonedParts(guess, zone), [sy, sm, sd] = seen.date.split('-').map(Number);
    const seenWall = Date.UTC(sy, sm - 1, sd, Math.floor(seen.minutes / 60), seen.minutes % 60);
    const drift = seenWall - wall;
    if (!drift) break;
    guess -= drift;
  }
  return guess;
}
function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
const toMinutes = (time: string) => {const [h, m] = time.split(':').map(Number); return h * 60 + m;};
/** Quiet hours are [start, end) in local time and may wrap midnight; equal ends mean none. */
export function inQuietHours(ms: number, zone: string, quiet: {start: string; end: string} | undefined): boolean {
  if (!quiet) return false;
  const start = toMinutes(quiet.start), end = toMinutes(quiet.end), now = zonedParts(ms, zone).minutes;
  if (start === end) return false;
  return start < end ? now >= start && now < end : now >= start || now < end;
}

export interface ReminderInput {
  prefs: NotifyPrefs | null | undefined;
  due: number;
  blocks: CalendarBlockRecord[];
  now: number;
  zone: string;
  clock24h: boolean;
  /** N164: the server sends `due` over FCM to this phone, so it is not also scheduled here (no duplicate). */
  serverDue?: boolean;
  chosen?: readonly Pick<TaskRecord, 'id' | 'title' | 'version' | 'status' | 'remindAt'>[];
  restDays?: readonly string[];
  /** The end of a temporary, owner-chosen hold on all Lemma notices. */
  holdUntil?: number;
  morning?: {on: boolean; at: string; short: boolean; ring: boolean};
  phone?: {methods: readonly string[]; supportedActions?: readonly string[]; supportedKinds?: readonly string[]};
}

function clockLabel(ms: number, zone: string, clock24h: boolean): string {
  return new Intl.DateTimeFormat('en-GB', {timeZone: zone, hour: clock24h ? '2-digit' : 'numeric', minute: '2-digit', hour12: !clock24h}).format(new Date(ms));
}

/** Quiet hours may end inside a skipped hour, or twice on a day with a fold.
 * Start from the requested instant and choose the first non-quiet minute after it. */
function afterQuiet(at: number, zone: string, quiet: NonNullable<ReminderInput['prefs']>['quiet']) {
  if (!quiet || !inQuietHours(at, zone, quiet)) return at;
  const remaining = (toMinutes(quiet.end) - zonedParts(at, zone).minutes + 1440) % 1440;
  const minute = Math.floor(at / 60000) * 60000;
  const likely = minute + remaining * 60000;
  if (!inQuietHours(likely, zone, quiet) && inQuietHours(likely - 60000, zone, quiet)) return likely;
  // Only an offset change across the interval needs the slower wall-clock check.
  for (let next = minute + 60000; next <= minute + HORIZON_MS; next += 60000) {
    if (!inQuietHours(next, zone, quiet)) return next;
  }
  return NaN;
}

const openTask = (task: Pick<TaskRecord, 'status'>) => task.status === 'backlog' || task.status === 'in_progress';

/** Two civil mornings, even across an offset change. Neither quiet hours nor a
 * rest day moves the automatic reminder into a later part of the day. */
export function morningTimes({now,zone,morning,prefs,restDays}: Pick<ReminderInput,'now'|'zone'|'morning'|'prefs'|'restDays'>) {
  if (!prefs?.enabled || prefs.mode === 'off' || morning?.on !== true || morning.ring !== true ||
      typeof morning.at !== 'string' || !/^(?:0\d|1[01]):[0-5]\d$/.test(morning.at)) return [];
  const today = zonedParts(now,zone).date;
  const first = zonedInstant(today,morning.at,zone) > now ? today : addDays(today,1);
  const times: {date: string; at: number}[] = [];
  for (const date of [first,addDays(first,1)]) {
    const at = zonedInstant(date,morning.at,zone);
    if (at <= now || restDays?.includes(date) || inQuietHours(at,zone,prefs.quiet)) continue;
    const local = zonedParts(at,zone);
    if (local.date === date && local.time === morning.at) times.push({date,at});
  }
  return times;
}

/** Give Android the alternatives it can install if a candidate expires or a delivery fills its day. */
export function planReminderSchedule({prefs, due, blocks, now, zone, clock24h, serverDue, chosen, restDays, phone, morning, holdUntil}: ReminderInput): {
  items: NativeReminder[]; schedule: NativeReminderPlan;
} {
  const schedule = {candidates: [] as NativeReminder[], maxPerDay: Math.max(1, Math.ceil(prefs?.maxPerDay ?? 5)), zone};
  if (!prefs?.enabled || prefs.mode === 'off') return {items: [], schedule};
  const quiet = prefs.quiet;
  const {candidates, maxPerDay} = schedule;
  const rest = new Set(restDays);
  const off = (at: number) => rest.size > 0 && rest.has(zonedParts(at, zone).date);
  if (prefs.kinds?.plan === true) {
    for (const block of blocks) {
      if (block.kind !== 'study' || block.status !== 'planned') continue;
      const at = Date.parse(block.startsAt), end = Date.parse(block.endsAt);
      if (!(at > now) || at > now + HORIZON_MS || off(at) || inQuietHours(at, zone, quiet)) continue;
      const minutes = Math.max(1, Math.round((end - at) / 60_000));
      candidates.push({
        id: 'block:' + block.id, channel: 'calendar', at, endsAt: end, route: '/?startBlock=' + encodeURIComponent(block.id),
        title: block.title || 'Study block',
        body: 'Starts ' + clockLabel(at, zone, clock24h) + ' · ' + minutes + ' min',
        publicTitle: 'A study block is starting',
        actions: [{id: 'start_block', label: 'Start now', route: '/?startBlock=' + encodeURIComponent(block.id)}, {id: 'snooze10', label: 'Snooze 10 min'}],
      });
    }
  }
  if (phone && canFinishReminder(phone.methods) && Array.isArray(phone.supportedKinds) &&
      phone.supportedKinds.includes('morning')) {
    const route = '/?view=morning';
    for (const {date,at} of morningTimes({now,zone,morning,prefs,restDays})) {
      candidates.push({
        id: 'morning:' + date, kind: 'morning', channel: 'digest', at, route,
        title: 'Good morning', publicTitle: 'Good morning', body: 'Your day in a few lines.',
        actions: [{id: 'open', label: 'Open', route}],
      });
    }
  }
  if (!serverDue && prefs.kinds?.due === true && due >= (prefs.dueThreshold ?? 10)) {
    const today = zonedParts(now, zone).date, time = prefs.studyTime ?? '09:00';
    const firstDay = zonedInstant(today, time, zone) > now ? today : addDays(today, 1);
    const lastBlockDay = zonedParts(candidates.reduce((latest, item) => Math.max(latest, item.at), now), zone).date;
    // Include a fallback beyond the days that the planned blocks can fill.
    const lastDay = addDays(lastBlockDay > firstDay ? lastBlockDay : firstDay, 1);
    for (let day = firstDay; day <= lastDay; day = addDays(day, 1)) {
      const at = zonedInstant(day, time, zone);
      if (rest.has(day) || inQuietHours(at, zone, quiet)) continue;
      candidates.unshift({
        id: 'due', channel: 'review', at, route: '/review',
        title: due === 1 ? '1 card due' : due + ' cards due',
        body: 'Your review is ready when you are.',
        publicTitle: 'Review is ready',
        actions: [{id: 'open', label: 'Start review', route: '/review'}, {id: 'later', label: 'Later'}, {id: 'not_today', label: 'Not today'}],
      });
    }
  }
  const done = phone && canFinishReminder(phone.methods) &&
    Array.isArray(phone.supportedActions) && phone.supportedActions.includes('task_done');
  for (const task of chosen ?? []) {
    if (!openTask(task) || !task.remindAt) continue;
    const requested = Date.parse(task.remindAt);
    if (!Number.isFinite(requested) || off(requested)) continue;
    const at = afterQuiet(requested, zone, quiet);
    if (!(at > now) || off(at)) continue;
    const route = '/?view=thing&kind=task&id=' + encodeURIComponent(task.id);
    candidates.push({
      id: 'chosen:' + task.id, kind: 'chosen', taskId: task.id, version: task.version,
      channel: 'calendar', at, route, title: task.title,
      body: 'You asked for this.', publicTitle: 'A reminder from Lemma',
      actions: [done ? {id: 'task_done', label: 'Done'} : {id: 'open', label: 'Open', route},
        {id: 'later', label: 'In an hour'}],
    });
  }
  // Shift the native alternatives too. Re-check quiet hours and the rest day
  // at the final instant before counting against that civil day's allowance.
  if (holdUntil && Number.isFinite(holdUntil) && holdUntil > now) {
    const resume = afterQuiet(holdUntil, zone, quiet);
    for (let i=candidates.length-1; i>=0; i--) {
      const item = candidates[i];
      if (item.at >= holdUntil) continue;
      if (!Number.isFinite(resume) || off(resume) || item.endsAt && item.endsAt <= resume) {
        candidates.splice(i,1);
      } else {
        item.at = resume;
      }
    }
  }
  candidates.sort((a, b) => a.at - b.at);
  // The preselected list also works with Android builds that only accept items.
  const perDay = new Map<string, number>();
  let dueScheduled = false;
  const items = candidates.filter(item => {
    if (item.kind === 'chosen') return true;
    if (item.id === 'due' && dueScheduled) return false;
    const day = zonedParts(item.at, zone).date, count = perDay.get(day) ?? 0;
    if (count >= maxPerDay) return false;
    perDay.set(day, count + 1);
    if (item.id === 'due') dueScheduled = true;
    return true;
  });
  return {items, schedule};
}

export function planReminders(input: ReminderInput): NativeReminder[] {
  return planReminderSchedule(input).items;
}

/** Both methods must be advertised by the installed phone before offering Done. */
export function canFinishReminder(methods: readonly string[]) {
  return methods.includes('remindersPending') && methods.includes('remindersAck');
}

/** The Owner may have edited, completed or deleted this task while offline.
 * A network failure or a session change leaves the native entry for the next resume. */
export async function replayReminderActions(
  native: Pick<LemmaNativePlugin, 'remindersPending' | 'remindersAck'>,
  api: Pick<TaskApi, 'getTask' | 'updateTask'>,
  current: () => boolean,
) {
  if (!native.remindersPending || !native.remindersAck || !current()) return;
  const {actions, supportedActions, supportedKinds} = await native.remindersPending();
  if (!Array.isArray(actions) || !current()) return;
  const seen = new Set<string>();
  for (const action of actions) {
    if (!current()) return;
    if (!action || typeof action.id !== 'string' || !action.id || seen.has(action.id) ||
        typeof action.taskId !== 'string' || !action.taskId || !Number.isSafeInteger(action.version) ||
        action.version < 1 || !Number.isFinite(action.at)) continue;
    seen.add(action.id);
    const task = await api.getTask(action.taskId);
    if (!current()) return;
    if (task && (task.id !== action.taskId || task.version < action.version)) continue;
    if (task && openTask(task)) {
      const {record} = await api.updateTask(task.id, task.version, {status: 'completed'});
      if (!current()) return;
      if (record.id !== task.id || record.status !== 'completed') continue;
    }
    await native.remindersAck({ids: [action.id]});
  }
  if (current()) return {
    supportedActions: Array.isArray(supportedActions) ? supportedActions : undefined,
    supportedKinds: Array.isArray(supportedKinds) ? supportedKinds : undefined,
  };
}
