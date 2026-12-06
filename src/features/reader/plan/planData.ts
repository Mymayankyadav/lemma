import {authGeneration, authOwner, authSignedOut, onAccountChange} from '../../../data/authBoundary';
import {LemmaError} from '../../../data/api';
import {readDeviceSession} from '../../../data/deviceSession';
import {getExamApi} from '../../../data/exam/queries';
import {
  reader, type ReaderCheckAnswer, type ReaderPage, type ReaderPageRequest, type ReaderPlan, type ReaderPlanBlock, type ReaderProgress,
} from '../../../data/reader';
import {liveReader, type LiveReadingBook} from '../shared/liveReader';
import {readingProgressKey, type ProgressChange, type ReadingLayer, type ReadingProgress} from '../shared/readingModel';
import {countSectionTheorems, finishPlanReading, planLayerSections, planReadingBlock, replanBlockReplacements, type PlanBlockReplacement, type PlanSection} from './planner';
import {createPlanCommands, isUncertainPlanSave, PlanSaveConflictError, type CrashPlanPatch, type PlanIdentity} from './planCommands';
import {examSectionIds} from './examSections';
import {planChecksMissing} from './quickCheckModel';
import {createPlanReadingJournal, createSharedPlanReading, type Intent, type ReplacementRecord} from './planReadingJournal';

export type CrashPlanExam = {id: string; title: string; startsAt: string | null; sectionIds: string[]};
export type CrashPlanProgress = ReadingProgress & {planId: string; blockId: string; state: 'reading' | 'done'};
export type CrashPlanReplacement = PlanBlockReplacement & {planId: string};
type ReadingIdentity = PlanIdentity & {owner: string};
type ReadSection = NonNullable<ReaderPlanBlock['read_sections']>[number];

function readSections(block: ReaderPlanBlock): readonly ReadSection[] {
  return block.read_sections ?? [];
}

function account(expectedOwner?: string): ReadingIdentity {
  const session = readDeviceSession();
  const owner = authOwner() ?? session?.ownerId;
  const generation = authGeneration();
  if (!owner || authSignedOut()) throw new Error('Sign in to open a crash plan.');
  if (expectedOwner && expectedOwner !== owner) throw new Error('The signed-in account changed. Reopen the book to continue.');
  return {
    owner,
    key: JSON.stringify([owner, session?.sessionId ?? null]),
    verify() {
      const currentOwner = authOwner();
      const currentSession = readDeviceSession();
      const restored = generation === 0 && authGeneration() === 1 && currentOwner === owner;
      if (authSignedOut() || (currentOwner !== null && currentOwner !== owner) ||
        (authGeneration() !== generation && !restored) || (session &&
        (currentSession?.ownerId !== owner || currentSession.sessionId !== session.sessionId))) {
        throw new Error('The signed-in account changed. Reopen the book to continue.');
      }
    },
  };
}

async function all<T>(identity: PlanIdentity, read: (request: ReaderPageRequest) => Promise<ReaderPage<T>>) {
  const rows: T[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    identity.verify();
    const page: ReaderPage<T> = await read({offset, limit: 500});
    identity.verify();
    rows.push(...page.rows);
    if (page.nextOffset !== null && page.nextOffset <= offset) throw new Error('The book could not be loaded. Try again.');
    offset = page.nextOffset;
  }
  return rows;
}

async function loadPlans(identity: PlanIdentity, bookId: string) {
  const plans = await all(identity, request => reader.listPlans(bookId, request));
  // Section references are UUIDs stored in JSON. Match the casing returned by the section rows.
  return plans.map(plan => ({...plan, blocks: plan.blocks.map(block => ({
    ...block,
    section_ids: block.section_ids.map(id => id.toLowerCase()),
    ...(block.read_sections && {read_sections: block.read_sections.map(entry => ({
      ...entry, section_id: entry.section_id.toLowerCase(),
    }))}),
  }))}));
}

export async function loadCrashPlanData(book: LiveReadingBook) {
  const identity = account(book.ownerId);
  await resumeCrashPlanReading(book.id);
  identity.verify();
  const metadata = await reader.readBook(book.id);
  identity.verify();
  if (!metadata) throw new Error('This book is no longer available.');
  const openedBook = metadata.structure_version === book.structureVersion ? book : await liveReader.book(book.id);
  identity.verify();
  if (!openedBook) throw new Error('This book is no longer available.');
  const [rows, plans, initialChecks, progress, exams] = await Promise.all([
    all(identity, request => reader.listSections(book.id, request)),
    loadPlans(identity, book.id),
    all(identity, request => reader.listChecks(book.id, request)),
    all(identity, request => reader.listProgress(book.id, request)),
    getExamApi().read(metadata.project_id, openedBook.source.projects?.slug ?? ''),
  ]);
  identity.verify();
  // A check can be attached between the independent plan and check reads.
  const checks = planChecksMissing(plans, initialChecks)
    ? await all(identity, request => reader.listChecks(book.id, request)) : initialChecks;
  if (rows.some(row => row.structure_version !== metadata.structure_version)) {
    throw new Error('The book contents changed while opening the plan. Try again.');
  }
  const sections: PlanSection[] = rows.map(row => ({
    id: row.id, parentId: row.parent_id, ord: row.ord, kind: row.kind, title: row.title, label: row.label,
    anchor: row.anchor, pageFrom: row.page_from, pageTo: row.page_to, minutes: row.minutes,
    theoremCount: countSectionTheorems(row.body),
  }));
  const readable = planLayerSections(sections, plans);
  // Bound parallel reads even for a large textbook. Layer estimates remain the imported contents' estimates.
  for (let start = 0; start < readable.length; start += 8) {
    await Promise.all(readable.slice(start, start + 8).map(async section => {
      const layers = await all(identity, request => reader.listLayers(book.id, section.id, request));
      const model = sections.find(row => row.id === section.id)!;
      model.availableLayers = ['original', ...layers.filter(row => !row.cleared && row.body.trim()).map(row => row.layer)];
    }));
  }
  identity.verify();
  const replacements = plans.flatMap(plan => savedReplacements(identity, plan));
  return {
    sections, plans, checks, replacements,
    book: {...openedBook, title: metadata.title, pageCount: metadata.page_count,
      structureVersion: metadata.structure_version, sections} satisfies LiveReadingBook,
    progress: progress.map(row => ({sectionId: row.section_id, layer: row.layer, state: row.status, seconds: row.seconds_read})) as ReadingProgress[],
    planProgress: scopedPlanProgress(identity, book.id, plans, replacements, progress),
    exams: exams.sittings.filter(exam => ['planned', 'active', 'paused'].includes(exam.status)).map(exam => ({
      id: exam.id, title: exam.title, startsAt: exam.starts_at,
      sectionIds: examSectionIds(sections, exam.blueprint, book.id),
    })) satisfies CrashPlanExam[],
  };
}

export function loadCrashPlanAnswers(bookId: string, checkId: string): Promise<ReaderCheckAnswer[]> {
  return all(account(), request => reader.listCheckAnswers(bookId, checkId, request));
}

export async function loadCrashPlanQuoteSources(bookId: string, sectionId: string) {
  const identity = account();
  const [section, layers] = await Promise.all([
    reader.readSection(bookId, sectionId), all(identity, request => reader.listLayers(bookId, sectionId, request)),
  ]);
  identity.verify();
  const sources: Partial<Record<ReadingLayer, string>> = {original: section?.body};
  for (const layer of layers) if (!layer.cleared) sources[layer.layer] = layer.body;
  return sources;
}

const readingJournal = createPlanReadingJournal({
  getItem: key => sessionStorage.getItem(key),
  setItem: (key, value) => sessionStorage.setItem(key, value),
  removeItem: key => sessionStorage.removeItem(key),
});
const commands = createPlanCommands({
  command: command => reader.command(command), identity: account, newId: () => crypto.randomUUID(), readingJournal,
});
let commandOwner = authOwner() ?? readDeviceSession()?.ownerId;
onAccountChange(user => {
  if (user?.id !== commandOwner) commands.clear();
  commandOwner = user?.id;
});
export const createCrashPlan = commands.create;
export const saveCrashPlanAnswer = commands.answer;
export const pendingCrashPlanAnswer = commands.pendingAnswer;

const sharedReading = createSharedPlanReading({
  getItem: key => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: key => localStorage.removeItem(key),
  key: index => localStorage.key(index),
  get length() {return localStorage.length;},
});
const readingRestores = new Map<string, Promise<void>>();

type ReadingRecovery = NonNullable<ReturnType<typeof commands.pendingReading>>;

async function recoverReadingUpdate(pending: ReadingRecovery) {
  try {await pending.retry();}
  catch (error) {
    if (!(error instanceof PlanSaveConflictError)) throw error;
  }
}

export async function updateCrashPlan(plan: ReaderPlan, patch: CrashPlanPatch) {
  const identity = account();
  for (;;) {
    identity.verify();
    const pending = commands.pendingReading(plan.source_id, plan.id);
    if (pending) {await recoverReadingUpdate(pending); continue;}
    break;
  }
  const replacements: ReplacementRecord[] = patch.blocks ? replanBlockReplacements(plan.blocks, patch.blocks).map(replacement => ({
    ...replacement, planId: plan.id, previousVersion: plan.version, expected: planSchedule(patch.blocks!),
  })) : [];
  for (const replacement of replacements) sharedReading.stage(identity.owner, plan.source_id, replacement);
  try {
    const saved = await commands.update(plan, patch);
    identity.verify();
    for (const replacement of replacements) sharedReading.confirm(identity.owner, plan.source_id, replacement);
    return saved;
  } catch (error) {
    if (!isUncertainPlanSave(error)) {
      identity.verify();
      for (const replacement of replacements) sharedReading.discard(identity.owner, plan.source_id, replacement);
    }
    throw error;
  }
}

function planSchedule(blocks: readonly ReaderPlanBlock[]) {
  return JSON.stringify(blocks.map(block => [block.id, block.section_ids, block.minutes, block.state, block.check_id ?? null]));
}

function savedReplacements(identity: ReadingIdentity, plan: ReaderPlan): CrashPlanReplacement[] {
  const expected = planSchedule(plan.blocks);
  return sharedReading.replacements(identity.owner, plan.source_id).flatMap(record => {
    const {planId, previousBlockId, blockId, sectionId} = record;
    if (planId !== plan.id || plan.blocks.some(block => block.id === previousBlockId) ||
      !plan.blocks.some(block => block.id === blockId && block.section_ids.length === 1 && block.section_ids[0] === sectionId)) return [];
    if (!record.confirmed) {
      // The precise new schedule can also prove a committed update after its reply was lost.
      if (plan.version === record.previousVersion || expected !== record.expected) return [];
      sharedReading.confirm(identity.owner, plan.source_id, record);
    }
    return [{planId, previousBlockId, blockId, sectionId}];
  });
}

export function crashPlanReplacements(plan: ReaderPlan) {
  const identity = account();
  identity.verify();
  return savedReplacements(identity, plan);
}

function replacementId(replacements: readonly CrashPlanReplacement[], planId: string, blockId: string, sectionId: string) {
  const matches = new Set(replacements.filter(row => row.planId === planId && row.previousBlockId === blockId && row.sectionId === sectionId)
    .map(row => row.blockId));
  return matches.size === 1 ? matches.values().next().value : undefined;
}

type ReadingVisit = Parameters<typeof readingJournal.boundBlock>[1];

function targetForReading(identity: ReadingIdentity, plan: ReaderPlan, visit: ReadingVisit, replacements = savedReplacements(identity, plan)) {
  const binding = readingJournal.boundBlock(identity.key, visit) ?? sharedReading.boundBlock(identity.owner, visit);
  if (binding === null) return {};
  const original = binding ?? visit.blockId;
  const replacement = original && replacementId(replacements, plan.id, original, visit.sectionId);
  const block = replacement ? plan.blocks.find(row => row.id === replacement) : binding
    ? plan.blocks.find(row => row.id === binding && row.section_ids.includes(visit.sectionId))
    : planReadingBlock(plan.blocks, visit.sectionId, visit.blockId);
  return {binding, block, original: replacement ? original! : block?.id};
}

function bindReading(identity: ReadingIdentity, visit: ReadingVisit, blockId: string) {
  readingJournal.bind(identity.key, visit, blockId);
  sharedReading.bind(identity.owner, visit, blockId);
}

function pendingBlock(block: ReaderPlanBlock) {
  return block.state === 'todo' || block.state === 'doing';
}

function finishedRows(progress: readonly ReaderProgress[]) {
  return new Set(progress.filter(row => row.status === 'done').map(row => readingProgressKey(row.section_id, row.layer)));
}

function completionEvidence(identity: ReadingIdentity, bookId: string) {
  const local = readingJournal.completed(identity.key, bookId).flatMap(entry => {
    const blockId = entry.resolvedBlockId ?? entry.blockId;
    return blockId ? [{...entry, blockId}] : [];
  });
  return [...local, ...sharedReading.completed(identity.owner, bookId)];
}

function scopedPlanProgress(identity: ReadingIdentity, bookId: string, plans: ReaderPlan[], replacements: CrashPlanReplacement[], progress: ReaderProgress[]) {
  const plansById = new Map(plans.map(plan => [plan.id, plan]));
  const done = finishedRows(progress);
  const scoped = new Map<string, CrashPlanProgress>();

  function put(entry: {planId: string; sectionId: string; layer: ReadingLayer}, blockId: string, seconds: number, state: 'reading' | 'done') {
    const {planId, sectionId, layer} = entry;
    const key = JSON.stringify([planId, blockId, sectionId, layer]);
    const previous = scoped.get(key);
    scoped.set(key, {planId, blockId, sectionId, layer, state, seconds: Math.min(Number.MAX_SAFE_INTEGER, (previous?.seconds ?? 0) + seconds)});
  }

  for (const entry of [...readingJournal.elapsed(identity.key, bookId), ...sharedReading.elapsed(identity.owner, bookId)]) {
    const plan = plansById.get(entry.planId);
    if (!plan) continue;
    const resolved = targetForReading(identity, plan, entry, replacements);
    if (!resolved.block || !resolved.original) continue;
    if (!resolved.binding) bindReading(identity, entry, resolved.original);
    put(entry, resolved.block.id, entry.seconds, 'reading');
  }
  for (const plan of plans) for (const block of plan.blocks) for (const {section_id, layer} of readSections(block)) {
    if (done.has(readingProgressKey(section_id, layer))) put({planId: plan.id, sectionId: section_id, layer}, block.id, 0, 'done');
  }
  // Keep the local history of removed reading work for Replan. Live blocks use the
  // server's evidence so an Undo cannot revive a completion from browser storage.
  for (const entry of completionEvidence(identity, bookId)) {
    const plan = plansById.get(entry.planId);
    const blockId = replacementId(replacements, entry.planId, entry.blockId, entry.sectionId) ?? entry.blockId;
    if (plan && !plan.blocks.some(block => block.id === blockId) && done.has(readingProgressKey(entry.sectionId, entry.layer))) {
      put(entry, blockId, 0, 'done');
    }
  }
  return [...scoped.values()];
}

export async function canFinishCrashPlanSection(bookId: string, planId: string, blockId: string | null, sectionId: string, owner?: string) {
  const identity = account(owner);
  const plans = await loadPlans(identity, bookId);
  identity.verify();
  const plan = plans.find(row => row.id === planId);
  const replacements = plan ? savedReplacements(identity, plan) : [];
  const target = plan && targetForReading(identity, plan, {bookId, planId, blockId: blockId || null, sectionId}, replacements).block;
  if (!plan || !target || !pendingBlock(target)) return false;
  const readLayers = new Set(readSections(target).filter(entry => entry.section_id === sectionId).map(entry => entry.layer));
  if (!readLayers.size) return true;
  const progress = await all(identity, request => reader.listProgress(bookId, request));
  return !progress.some(row => row.section_id === sectionId && readLayers.has(row.layer) && row.status === 'done');
}

export function rememberCrashPlanReading(bookId: string, planId: string | null, blockId: string | null, change: ProgressChange, owner?: string) {
  if (!planId || (!change.finished && !change.seconds)) return undefined;
  // An outgoing reader can still queue ordinary book progress for its original owner.
  if (owner && (authSignedOut() || owner !== (authOwner() ?? readDeviceSession()?.ownerId))) return undefined;
  const identity = account(owner);
  const reading = {bookId, planId, blockId: blockId || null, sectionId: change.sectionId, layer: change.layer};
  const localSeconds = change.seconds && !sharedReading.observe(identity.owner, reading, change.seconds) ? change.seconds : 0;
  if (change.finished) return readingJournal.remember(identity.key, reading, localSeconds);
  if (localSeconds) readingJournal.observe(identity.key, reading, localSeconds);
  return undefined;
}

export async function saveCrashPlanReading(bookId: string, planId: string | null, change: ProgressChange, intent?: Intent) {
  if (!planId || !change.finished || !intent) return;
  if (intent.bookId !== bookId || intent.planId !== planId || intent.sectionId !== change.sectionId || intent.layer !== change.layer) {
    throw new Error('The reading finish belongs to a different plan block.');
  }
  const identity = account();
  const reading = intent;
  function acknowledged(blockId?: string) {
    identity.verify();
    if (blockId) readingJournal.acknowledge(identity.key, reading, blockId);
    else readingJournal.discard(identity.key, reading);
  }
  let conflicts = 0;
  for (;;) {
    identity.verify();
    if (!readingJournal.hasPending(identity.key, reading)) return;
    const issued = commands.pendingReading(bookId, planId);
    if (issued) {
      await recoverReadingUpdate(issued);
      continue;
    }
    const plans = await loadPlans(identity, bookId);
    identity.verify();
    const plan = plans.find(row => row.id === planId);
    const replacements = plan ? savedReplacements(identity, plan) : [];
    const resolution = plan && targetForReading(identity, plan, reading, replacements);
    const target = resolution?.block;
    const original = resolution?.original;
    if (target && original && readingJournal.hasPending(identity.key, reading)) {
      bindReading(identity, reading, original);
      sharedReading.finish(identity.owner, bookId, {planId, blockId: original, sectionId: reading.sectionId, layer: reading.layer});
    }
    let completed: Set<string> | undefined;
    let evidence: ReadSection[] | undefined;
    if (target && pendingBlock(target)) {
      const before = readSections(target);
      if (!before.some(section => section.section_id === reading.sectionId && section.layer === reading.layer)) {
        evidence = [...before, {section_id: reading.sectionId, layer: reading.layer}];
      }
      const observed = evidence ?? before;
      if (!target.check_id && target.section_ids.length > 1 && target.section_ids.every(id => observed.some(section => section.section_id === id))) {
        const done = finishedRows(await all(identity, request => reader.listProgress(bookId, request)));
        identity.verify();
        if (done.has(readingProgressKey(reading.sectionId, reading.layer))) completed = new Set(observed
          .filter(entry => done.has(readingProgressKey(entry.section_id, entry.layer))).map(entry => entry.section_id));
      }
    }
    // The read can already see a committed completion whose reply never arrived. Replay its
    // envelope before acknowledging the intent or treating the plan as ready for another edit.
    const pending = commands.pendingReading(bookId, planId);
    if (pending) {
      await recoverReadingUpdate(pending);
      continue;
    }
    if (!plan) return acknowledged();
    if (!target || !original) {
      const originExists = reading.blockId === null || plan.blocks.some(block => block.id === reading.blockId);
      if (originExists && !resolution?.binding && plan.blocks.some(block => pendingBlock(block) && block.section_ids.includes(reading.sectionId))) return;
      return acknowledged();
    }
    const finished = finishPlanReading(plan.blocks, change.sectionId, target.id, completed);
    const blocks = evidence ? finished.map(block => block.id === target.id ? {...block, read_sections: evidence} : block) : finished;
    if (blocks.every((block, index) => block === plan.blocks[index])) return acknowledged(original);
    try {
      await commands.update(plan, {blocks}, {intent: reading, blockId: original});
      return;
    } catch (error) {
      // A newly attached check or a skipped block must be respected before repeating the state change.
      if (!(error instanceof PlanSaveConflictError) || ++conflicts === 2) throw error;
    }
  }
}

export async function resumeCrashPlanReading(bookId: string, owner?: string) {
  const identity = account(owner);
  const key = JSON.stringify([identity.key, bookId]);
  const existing = readingRestores.get(key);
  if (existing) return existing;
  const intents = readingJournal.list(identity.key, bookId);
  if (!intents.length) return;
  const restore = (async () => {
    const progress = await all(identity, request => reader.listProgress(bookId, request));
    for (const intent of intents) {
      identity.verify();
      if (progress.some(row => row.section_id === intent.sectionId && row.layer === intent.layer && row.status === 'done')) {
        await saveCrashPlanReading(bookId, intent.planId, {
          sectionId: intent.sectionId, layer: intent.layer, seconds: 0, finished: true,
        }, intent);
      }
    }
  })();
  readingRestores.set(key, restore);
  try { await restore; }
  finally { if (readingRestores.get(key) === restore) readingRestores.delete(key); }
}

export function pendingCrashPlanSave(bookId: string) {
  const identity = account();
  const pending = commands.pendingPlan(bookId);
  if (!pending) return null;
  return async () => {
    identity.verify();
    const update = pending.update;
    const expected = update && planSchedule(update.blocks);
    const replacements = update ? sharedReading.replacements(identity.owner, bookId).filter(record =>
      record.planId === update.planId && record.previousVersion === update.expectedVersion && record.expected === expected) : [];
    const saved = await pending.retry().catch(error => {
      if (!isUncertainPlanSave(error)) {
        identity.verify();
        for (const replacement of replacements) sharedReading.discard(identity.owner, bookId, replacement);
      }
      throw error;
    });
    identity.verify();
    if (saved.id === update?.planId) {
      // The exact replay receipt confirms the replacement even if other blocks have since changed.
      for (const replacement of replacements) sharedReading.confirm(identity.owner, bookId, replacement);
    }
    const plans = await loadPlans(identity, bookId);
    const plan = plans.find(row => row.id === saved.id);
    if (!plan) throw new LemmaError('not_found', 'This plan is no longer available. Build a new plan.');
    return plan;
  };
}

export async function completeCrashPlanBlock(
  bookId: string, sections: readonly {sectionId: string; layer: ReadingLayer}[],
): Promise<ReadingProgress[]> {
  const identity = account();
  async function currentSection(sectionId: string) {
    identity.verify();
    const section = await reader.readSection(bookId, sectionId);
    identity.verify();
    return section;
  }

  const progress: ReadingProgress[] = [];
  for (const section of sections) {
    if (!(await currentSection(section.sectionId))?.active) continue;
    try {
      const saved = await liveReader.saveProgress(bookId, {...section, seconds: 0, finished: true});
      identity.verify();
      progress.push(saved);
    } catch (error) {
      // A retained block may reference a section retired since its progress was checked.
      if (!(error instanceof LemmaError) || error.code !== 'not_found' || (await currentSection(section.sectionId))?.active !== false) {
        throw error;
      }
    }
  }
  return progress;
}
