import {authGeneration, authOwner, authSignedOut, onAccountChange} from '../../../data/authBoundary';
import {LemmaError} from '../../../data/api';
import {readDeviceSession} from '../../../data/deviceSession';
import {getExamApi} from '../../../data/exam/queries';
import {
  reader, type ReaderCheckAnswer, type ReaderPage, type ReaderPageRequest,
} from '../../../data/reader';
import {liveReader, type LiveReadingBook} from '../shared/liveReader';
import {type ProgressChange, type ReadingLayer, type ReadingProgress} from '../shared/readingModel';
import {countSectionTheorems, finishPlanReading, planLayerSections, planReadingBlock, type PlanSection} from './planner';
import {createPlanCommands, PlanSaveConflictError, type PlanIdentity} from './planCommands';
import {examSectionIds} from './examSections';
import {planChecksMissing} from './quickCheckModel';
import {createPlanReadingJournal, type Intent} from './planReadingJournal';

export type CrashPlanExam = {id: string; title: string; startsAt: string | null; sectionIds: string[]};

function account(): PlanIdentity {
  const session = readDeviceSession();
  const owner = authOwner() ?? session?.ownerId;
  const generation = authGeneration();
  if (!owner || authSignedOut()) throw new Error('Sign in to open a crash plan.');
  return {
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

export async function loadCrashPlanData(book: LiveReadingBook) {
  const identity = account();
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
    all(identity, request => reader.listPlans(book.id, request)),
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
  return {
    sections, plans, checks,
    book: {...openedBook, title: metadata.title, pageCount: metadata.page_count,
      structureVersion: metadata.structure_version, sections} satisfies LiveReadingBook,
    progress: progress.map(row => ({sectionId: row.section_id, layer: row.layer, state: row.status, seconds: row.seconds_read})) as ReadingProgress[],
    planProgress: readingJournal.completed(identity.key, book.id).filter(entry => progress.some(row =>
      row.section_id === entry.sectionId && row.layer === entry.layer && row.status === 'done'))
      .map(entry => ({...entry, blockId: entry.resolvedBlockId ?? entry.blockId})),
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

const commands = createPlanCommands({command: command => reader.command(command), identity: account, newId: () => crypto.randomUUID()});
let commandOwner = authOwner() ?? readDeviceSession()?.ownerId;
onAccountChange(user => {
  if (user?.id !== commandOwner) commands.clear();
  commandOwner = user?.id;
});
export const createCrashPlan = commands.create;
export const updateCrashPlan = commands.update;
export const saveCrashPlanAnswer = commands.answer;
export const pendingCrashPlanAnswer = commands.pendingAnswer;

const readingJournal = createPlanReadingJournal({
  getItem: key => sessionStorage.getItem(key),
  setItem: (key, value) => sessionStorage.setItem(key, value),
  removeItem: key => sessionStorage.removeItem(key),
});
const readingRestores = new Map<string, Promise<void>>();

export function rememberCrashPlanReading(bookId: string, planId: string | null, blockId: string | null, change: ProgressChange) {
  if (!planId || !blockId || !change.finished) return undefined;
  return readingJournal.remember(account().key, {bookId, planId, blockId, sectionId: change.sectionId, layer: change.layer});
}

export async function saveCrashPlanReading(bookId: string, planId: string | null, change: ProgressChange, intent?: Intent) {
  if (!planId || !change.finished || !intent) return;
  if (intent.bookId !== bookId || intent.planId !== planId || intent.sectionId !== change.sectionId || intent.layer !== change.layer) {
    throw new Error('The reading finish belongs to a different plan block.');
  }
  const identity = account();
  function acknowledged(blockId?: string) {
    identity.verify();
    if (intent) {
      if (blockId) readingJournal.acknowledge(identity.key, intent, blockId);
      else readingJournal.discard(identity.key, intent);
    }
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const plans = await all(identity, request => reader.listPlans(bookId, request));
    const plan = plans.find(row => row.id === planId);
    if (!plan) return acknowledged();
    // Next may carry the previous block's URL context into a new section. Once resolved,
    // retain that binding so leaving the same section again cannot finish a later review.
    const binding = readingJournal.completed(identity.key, bookId).find(entry =>
      entry.planId === planId && entry.blockId === intent.blockId && entry.sectionId === change.sectionId && entry.layer === change.layer);
    const target = binding ? plan.blocks.find(block => block.id === (binding.resolvedBlockId ?? binding.blockId)) :
      planReadingBlock(plan.blocks, change.sectionId, intent.blockId);
    if (!target || !target.section_ids.includes(change.sectionId)) return acknowledged();
    const blocks = finishPlanReading(plan.blocks, change.sectionId, target.id);
    if (blocks.every((block, index) => block === plan.blocks[index])) return acknowledged(target.id);
    try {
      await commands.update(plan, {blocks});
      return acknowledged(target.id);
    } catch (error) {
      // A newly attached check or a skipped block must be respected before repeating the state change.
      if (!(error instanceof PlanSaveConflictError) || attempt === 1) throw error;
    }
  }
}

export async function resumeCrashPlanReading(bookId: string) {
  const identity = account();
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
    const saved = await pending.retry();
    const plans = await all(identity, request => reader.listPlans(bookId, request));
    const plan = plans.find(row => row.id === saved.id);
    if (!plan) throw new LemmaError('not_found', 'This plan is no longer available. Build a new plan.');
    return plan;
  };
}

export async function completeCrashPlanBlock(
  bookId: string, sections: readonly {sectionId: string; layer: ReadingLayer}[],
): Promise<ReadingProgress[]> {
  const identity = account();
  const progress: ReadingProgress[] = [];
  for (const section of sections) {
    identity.verify();
    progress.push(await liveReader.saveProgress(bookId, {...section, seconds: 0, finished: true}));
    identity.verify();
  }
  return progress;
}
