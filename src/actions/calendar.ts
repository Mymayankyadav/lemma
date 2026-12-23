import type {CalendarBlockRecord} from '../data/study/contract';
import type {DeadlineKind} from '../data/deadlines/contract';
import {defineAction, type Check, type KnownBlock, type PathValue, type RunContext} from './types';
import {checkPath, pathPlace} from './open';
import {addDays, dayWords, first, isPast, joined, lengthWords, wall} from './words';

const KEYS = ['calendar', 'home', 'study-entries'];
/** The length of a new block in the quick form of the calendar (`DEFAULT_LENGTH`). */
export const BLOCK_MINUTES = 50;
export interface BlockValues {title: string; date: string; time: string; minutes: number; kind: 'study' | 'busy'; path: PathValue | null}
export interface BlockPick {block: KnownBlock}
export interface BlockMoveValues extends BlockPick {date: string; time: string}
export interface DeadlineValues {title: string; date: string; time: string | null; kind: DeadlineKind; path: PathValue | null}

async function instant(date: string, time: string, zone: string): Promise<string | null> {
  const {instantInZone} = await import('../features/calendar/block-sheet/blockTime');
  return instantInZone(date + 'T' + time, zone);
}
/** Names the first block in the way. A clash never stops the step: the calendar keeps both and says so. */
async function clash(startsAt: string, minutes: number, except?: string): Promise<string | undefined> {
  const {getStudyApi} = await import('../data/study');
  const from = Date.parse(startsAt), until = from + minutes * 60_000;
  const blocks = await getStudyApi().listCalendarBlocks({start: startsAt, end: new Date(until).toISOString()});
  const other = blocks.find(block => block.id !== except && block.status !== 'cancelled' && Date.parse(block.startsAt) < until && Date.parse(block.endsAt) > from);
  if (!other) return undefined;
  const shared = Math.round((Math.min(until, Date.parse(other.endsAt)) - Math.max(from, Date.parse(other.startsAt))) / 60_000);
  return 'It overlaps ' + other.title + ' by ' + lengthWords(shared) + '.';
}
async function currentBlock(known: KnownBlock): Promise<{block: CalendarBlockRecord} | Extract<Check, {ok: false}>> {
  const {getStudyApi} = await import('../data/study');
  const block = (await getStudyApi().listCalendarBlocks({start: known.startsAt, end: known.endsAt})).find(row => row.id === known.id);
  if (!block || block.status === 'cancelled') return {ok: false, why: 'gone', says: '“' + known.title + '” is not at that time any more.'};
  if (block.version !== known.version || Date.parse(block.startsAt) !== Date.parse(known.startsAt) || Date.parse(block.endsAt) !== Date.parse(known.endsAt))
    return {ok: false, why: 'changed', says: '“' + known.title + '” changed since you wrote this.'};
  return {block};
}
async function readBlock(known: KnownBlock) {
  const now = await currentBlock(known);
  if (!('block' in now)) throw Error(now.says);
  return now.block;
}
const refresh = (context: RunContext) => context.invalidate?.(KEYS);
const noSuchTime = {ok: false, why: 'not-allowed', says: 'That time does not exist on this day.'} as const;

export const blockAdd = defineAction<BlockValues>({
  name: 'Put something in the calendar', area: 'calendar', says: ['dentist friday at 4', 'compactness at 7', 'gym kal shaam 6 baje', 'block 2 hours for analysis thursday 5 to 7'],
  class: 'one-yes', undo: 'tested', offline: 'needs', leaves: 'account', knows: ['paths', 'blocks'],
  reads: {
    cues: [...['^block', '^block out', '^schedule', '^add block', '^plan', '^book', '^add to calendar', '^put in calendar', 'in my calendar$', 'in the calendar$', '^keep', '^reserve'].map(words => ({words, weight: .72})),
      ...['meeting', 'class', 'lecture', 'seminar', 'appointment', 'dinner', 'lunch', 'breakfast', 'gym', 'dentist', 'doctor', 'interview', 'party', 'movie', 'train', 'flight', 'viva', 'tutorial', 'lab', 'haircut']
        .map(words => ({words, weight: .55, keep: true as const}))],
    bare: .55, bareNeeds: ['time'], slots: {date: 'takes', time: 'takes', minutes: 'takes', path: 'takes'}, tense: 'future', text: 'takes',
    make({values, text, said}, context) {
      const time = values.time, assumed: (keyof BlockValues & string)[] = [];
      let date = values.date ?? context.today;
      if (!said.has('date')) {assumed.push('date'); if (time && isPast(date, time, context)) date = addDays(date, 1);}
      if (!values.minutes) assumed.push('minutes');
      const title = text || (values.path ? pathPlace(values.path).title : '');
      return {values: {title: first(title), date, ...(time && {time}), minutes: values.minutes ?? BLOCK_MINUTES, kind: values.path ? 'study' : 'busy', path: values.path ?? null}, assumed,
        surer: (said.has('time') && said.has('date') ? .22 : said.has('time') ? .14 : 0) + (values.path && said.has('minutes') ? .06 : 0)};
    },
  },
  needs: [{field: 'title', slot: 'text', ask: 'What is it?'}, {field: 'time', slot: 'time', ask: 'At what time?'}], touches: () => null,
  button: () => 'Add it', tells: (values, {today}) => joined(values.title, dayWords(values.date, today), values.time, lengthWords(values.minutes)),
  async check(values, context) {
    const startsAt = await instant(values.date, values.time, context.zone);
    if (!startsAt) return noSuchTime;
    const stop = await checkPath(values.path);
    if (stop) return stop;
    const note = await clash(startsAt, values.minutes);
    return {ok: true, ...(note && {note})};
  },
  async run(values, context) {
    const [{getStudyApi}, {quickInput}, startsAt] = await Promise.all([import('../data/study'), import('../features/calendar/v7/quickAddModel'), instant(values.date, values.time, context.zone)]);
    context.assertCurrent();
    const api = getStudyApi(), {record,actionNo} = await api.createCalendarBlock({
      ...quickInput({title: values.title, kind: values.kind, startsAt: startsAt!, minutes: values.minutes, zone: context.zone, projectId: values.path?.id}),
      ...(values.path?.subjectId && {subjectId: values.path.subjectId})});
    refresh(context);
    return {actionNo, message: values.title + ' is in the calendar', undo: async () => {await api.deleteCalendarBlock(record.id, record.version); refresh(context);}};
  },
});

export const blockMove = defineAction<BlockMoveValues>({
  name: 'Move something in the calendar', area: 'calendar', says: ['seminar moved to 8', 'move dinner to 9', 'seminar to 9', 'push gym to tomorrow'],
  class: 'one-yes', undo: 'tested', offline: 'needs', leaves: 'account', knows: ['blocks'],
  reads: {
    cues: [...['^move', '^shift', '^push', '^postpone', '^reschedule', '^delay', '^make', 'moved to', 'moved', 'shifted to', 'pushed to', 'now at', 'is at', 'shift karo$', 'kar do$', 'shift kar do$'].map(words => ({words, weight: .52})),
      {words: 'to', weight: .3}, {words: 'ko', weight: .2}],
    slots: {block: 'needs', date: 'takes', time: 'takes'}, tense: 'future', text: 'none',
    make({values, said}, context) {
      if (!values.block || (!values.date && !values.time)) return null;
      const now = wall(values.block.startsAt, context.zone), assumed: (keyof BlockMoveValues & string)[] = [];
      if (!said.has('date')) assumed.push('date');
      if (!said.has('time')) assumed.push('time');
      return {values: {block: values.block, date: values.date ?? now.date, time: values.time ?? now.time}, surer: .36, assumed};
    },
  },
  needs: [{field: 'block', slot: 'block', ask: 'Which one?'}, {field: 'time', slot: 'time', ask: 'To what time?'}], touches: values => 'block:' + values.block.id,
  button: () => 'Move it', tells: (values, {today}) => values.block.title + ', ' + joined(dayWords(values.date, today), values.time),
  async check(values, context) {
    const startsAt = await instant(values.date, values.time, context.zone);
    if (!startsAt) return noSuchTime;
    const now = await currentBlock(values.block);
    if (!('block' in now)) return now;
    if (Date.parse(startsAt) === Date.parse(now.block.startsAt)) return {ok: false, why: 'changed', says: '“' + now.block.title + '” is already then.'};
    const note = await clash(startsAt, length(now.block), now.block.id);
    return {ok: true, ...(note && {note})};
  },
  async run(values, context) {
    const {getStudyApi} = await import('../data/study');
    const before = await readBlock(values.block), startsAt = (await instant(values.date, values.time, context.zone))!;
    context.assertCurrent();
    const api = getStudyApi(), endsAt = new Date(Date.parse(startsAt) + length(before) * 60_000).toISOString();
    const {record,actionNo} = await api.updateCalendarBlock(before.id, before.version, {startsAt, endsAt, timeZone: context.zone});
    refresh(context);
    return {actionNo, message: before.title + ' moved', undo: async () => {
      await api.updateCalendarBlock(record.id, record.version, {startsAt: before.startsAt, endsAt: before.endsAt, timeZone: before.timeZone}); refresh(context);
    }};
  },
});

export const blockRemove = defineAction<BlockPick>({
  name: 'Delete something from the calendar', area: 'calendar', says: ['delete the seminar', 'cancel dinner'],
  class: 'own-yes', undo: 'tested', offline: 'needs', leaves: 'account', knows: ['blocks'],
  reads: {
    cues: ['^delete', '^cancel', '^remove', '^drop', 'cancelled$', 'canceled$', 'is cancelled$', 'cancel karo$', 'cancel kar do$', 'hata do$', 'is off$'].map(words => ({words, weight: .6})),
    slots: {block: 'needs', date: 'takes'}, tense: 'future', text: 'none', make: ({values}) => values.block ? {values: {block: values.block}, surer: .24} : null,
  },
  needs: [{field: 'block', slot: 'block', ask: 'Which one?'}], touches: values => 'block:' + values.block.id,
  button: () => 'Delete it', tells: values => values.block.title + ', deleted',
  async check(values) {const now = await currentBlock(values.block); return 'block' in now ? {ok: true} : now;},
  async run(values, context) {
    const {getStudyApi} = await import('../data/study');
    const before = await readBlock(values.block);
    context.assertCurrent();
    const api = getStudyApi(), receipt = await api.deleteCalendarBlock(before.id, before.version);
    refresh(context);
    return {actionNo:receipt.actionNo, message: before.title + ' deleted', undo: async () => {await api.undoCalendarBlockDeletion(before.id, receipt.actionNo); refresh(context);}};
  },
});

const kinds: readonly [RegExp, DeadlineKind][] = [[/\b(exam|test|quiz|midterm|endsem|viva|paper)\b/i, 'exam'], [/\b(seminar|talk)\b/i, 'seminar'],
  [/\b(assignment|homework|problem set|sheet|submission|report)\b/i, 'assignment']];
export const deadlineAdd = defineAction<DeadlineValues>({
  name: 'Add an exam or a due date', area: 'calendar', says: ['topology exam on 12 jan', 'assignment 4 due monday', 'deadline for the report is 5 jan'],
  class: 'one-yes', undo: 'tested', offline: 'needs', leaves: 'account', knows: ['paths'],
  reads: {
    cues: [...['due', 'deadline', '^deadline', '^deadline for', 'is due', 'last date', 'due on', 'due by'].map(words => ({words, weight: .66})),
      ...['exam', 'midterm', 'endsem', 'test'].map(words => ({words, weight: .6, keep: true as const}))],
    slots: {date: 'takes', time: 'takes', path: 'takes'}, tense: 'future', text: 'takes',
    make({values, text, said}) {
      const title = text || values.path?.title || '';
      const kind = kinds.find(([words]) => words.test(title))?.[1] ?? 'other';
      return {values: {title: first(title), ...(values.date && {date: values.date}), time: values.time ?? null, kind, path: values.path ?? null}, surer: said.has('date') ? .24 : 0};
    },
  },
  needs: [{field: 'title', slot: 'text', ask: 'What is due?'}, {field: 'date', slot: 'date', ask: 'On which day?'}], touches: () => null,
  button: () => 'Add date', tells: (values, {today}) => joined(values.title, dayWords(values.date, today), values.time),
  async check(values, context) {
    if (values.time && !await instant(values.date, values.time, context.zone)) return noSuchTime;
    return await checkPath(values.path) ?? {ok: true};
  },
  async run(values, context) {
    const {getDeadlineApi} = await import('../data/deadlines');
    const at = values.time && await instant(values.date, values.time, context.zone);
    context.assertCurrent();
    const api = getDeadlineApi(), {record,actionNo} = await api.createDeadline({title: values.title, kind: values.kind, due: at ? {kind: 'instant', at} : {kind: 'date', date: values.date},
      ...(values.path && {projectId: values.path.id, subjectId: values.path.subjectId})});
    const keys = ['deadlines', 'home', 'calendar'];
    context.invalidate?.(keys);
    return {actionNo, message: 'Date added', undo: async () => {await api.deleteDeadline(record.id, record.version); context.invalidate?.(keys);}};
  },
});

const length = (block: {startsAt: string; endsAt: string}) => Math.round((Date.parse(block.endsAt) - Date.parse(block.startsAt)) / 60_000);
