import {READER_LAYERS, type ReadingLayer} from '../shared/readingModel';
import type {ReaderPlanBlock} from '../../../data/reader';
import type {PlanBlockReplacement} from './planner';

export type ReadingFinish = {bookId: string; planId: string; blockId: string | null; sectionId: string; layer: ReadingLayer};
type ReadingVisit = Omit<ReadingFinish, 'layer'>;
export type Intent = ReadingFinish & {token: string; resolvedBlockId?: string};
export type ReadingUpdate = {
  intent: Intent; blockId: string; operationId: string; expectedVersion: number; blocks: ReaderPlanBlock[];
};
type ElapsedReading = ReadingFinish & {seconds: number; resolvedBlockId?: string};
type JournalStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type BookJournal = {pending: Intent[]; completed: Intent[]; elapsed?: ElapsedReading[]; updates?: ReadingUpdate[]};
type Backup = {raw: string | null; dirty: boolean};

const key = (account: string, bookId: string) => 'lemma.reader.plan-reading.v2.' + JSON.stringify([account, bookId]);
const invalidJournal = () => new Error('The saved crash plan reading journal is invalid.');

function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isReading(entry: Record<string, unknown>, bookId: string) {
  const resolved = Object.hasOwn(entry, 'resolvedBlockId');
  return Object.keys(entry).length === (resolved ? 7 : 6) && (!resolved || isIdentifier(entry.resolvedBlockId)) &&
    entry.bookId === bookId && isIdentifier(entry.bookId) && isIdentifier(entry.planId) &&
    (entry.blockId === null || isIdentifier(entry.blockId)) && isIdentifier(entry.sectionId) &&
    READER_LAYERS.some(layer => layer === entry.layer);
}

function isIntent(value: unknown, bookId: string): value is Intent {
  if (!value || typeof value !== 'object') return false;
  const intent = value as Record<string, unknown>;
  return isReading(intent, bookId) && isIdentifier(intent.token);
}

function isElapsed(value: unknown, bookId: string): value is ElapsedReading {
  if (!value || typeof value !== 'object') return false;
  const elapsed = value as Record<string, unknown>;
  return isReading(elapsed, bookId) && typeof elapsed.seconds === 'number' && Number.isSafeInteger(elapsed.seconds) && elapsed.seconds > 0;
}

function isIntentList(value: unknown, bookId: string): value is Intent[] {
  return Array.isArray(value) && value.every(entry => isIntent(entry, bookId));
}

function isReadingUpdate(value: unknown, bookId: string): value is ReadingUpdate {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 5) return false;
  const {intent, blockId, operationId, expectedVersion, blocks} = value as Record<string, unknown>;
  return isIntent(intent, bookId) && isIdentifier(blockId) && isIdentifier(operationId) &&
    typeof expectedVersion === 'number' && Number.isSafeInteger(expectedVersion) && expectedVersion > 0 &&
    Array.isArray(blocks) && blocks.length > 0 && blocks.length <= 40 && blocks.every(block =>
      block && typeof block.id === 'string' && block.id.length > 0 && typeof block.title === 'string' && block.title.length > 0 &&
      Number.isSafeInteger(block.minutes) && block.minutes > 0 &&
      ['todo', 'doing', 'done', 'skipped'].includes(block.state) && Array.isArray(block.section_ids) &&
      block.section_ids.length > 0 && block.section_ids.every(isIdentifier));
}

function sameVisit(first: ReadingVisit, second: ReadingVisit) {
  return first.bookId === second.bookId && first.planId === second.planId && first.blockId === second.blockId &&
    first.sectionId === second.sectionId;
}

function sameReading(first: ReadingFinish, second: ReadingFinish) {
  return sameVisit(first, second) && first.layer === second.layer;
}

function sameIntent(first: Intent, second: Intent) {
  return first.token === second.token && sameReading(first, second);
}

function boundBlock(journal: BookJournal, visit: ReadingVisit) {
  const completed = journal.completed.find(entry => sameVisit(entry, visit));
  if (completed) return completed.resolvedBlockId ?? completed.blockId;
  return journal.pending.find(entry => entry.resolvedBlockId && sameVisit(entry, visit))?.resolvedBlockId ??
    journal.elapsed?.find(entry => entry.resolvedBlockId && sameVisit(entry, visit))?.resolvedBlockId;
}

function addElapsed(journal: BookJournal, reading: ReadingFinish, seconds: number): BookJournal {
  if (!seconds) return journal;
  const elapsed = journal.elapsed ?? [];
  const previous = elapsed.find(entry => sameReading(entry, reading));
  const resolvedBlockId = boundBlock(journal, reading);
  const entry = {...reading, seconds: Math.min(Number.MAX_SAFE_INTEGER, (previous?.seconds ?? 0) + seconds),
    ...(resolvedBlockId ? {resolvedBlockId} : {})};
  if (!Number.isSafeInteger(seconds) || seconds <= 0 || !isElapsed(entry, reading.bookId)) {
    throw new Error('The crash plan reading time is invalid.');
  }
  return {...journal, elapsed: [...elapsed.filter(entry => entry !== previous), entry]};
}

function acknowledge(journal: BookJournal, intent: Intent, resolvedBlockId?: string): BookJournal {
  const confirmed = journal.pending.find(entry => sameIntent(entry, intent));
  if (!confirmed) return journal;
  const finished = resolvedBlockId === undefined ? confirmed : {...confirmed, resolvedBlockId};
  if (!isIntent(finished, intent.bookId) || finished.blockId === null && !finished.resolvedBlockId) {
    throw new Error('The crash plan reading finish is invalid.');
  }
  const pending = journal.pending.filter(entry => !sameIntent(entry, intent));
  const completed = journal.completed.filter(entry => !sameReading(entry, confirmed));
  return {...journal, pending, completed: [...completed, finished]};
}

function decode(raw: string | null, bookId: string): BookJournal {
  if (raw === null) return {pending: [], completed: []};
  let value: unknown;
  try {value = JSON.parse(raw);}
  catch {throw invalidJournal();}
  if (!value || typeof value !== 'object') throw invalidJournal();
  const {pending, completed, elapsed, updates} = value as Record<string, unknown>;
  if (Object.keys(value).some(name => !['pending', 'completed', 'elapsed', 'updates'].includes(name)) ||
    !isIntentList(pending, bookId) || !isIntentList(completed, bookId) ||
    completed.some(entry => entry.blockId === null && !entry.resolvedBlockId)) throw invalidJournal();
  if (elapsed !== undefined && (!Array.isArray(elapsed) || !elapsed.every(entry => isElapsed(entry, bookId)))) throw invalidJournal();
  if (updates !== undefined && (!Array.isArray(updates) || !updates.every(entry => isReadingUpdate(entry, bookId)) ||
    new Set(updates.map(entry => entry.intent.planId)).size !== updates.length)) throw invalidJournal();
  return {pending, completed, elapsed, updates};
}

export function createPlanReadingJournal(storage: JournalStorage, newToken: () => string = () => crypto.randomUUID()) {
  const backup = new Map<string, Backup>();

  function persist(storageKey: string, raw: string | null) {
    const entry = {raw, dirty: true};
    backup.set(storageKey, entry);
    try {
      if (raw === null) storage.removeItem(storageKey);
      else storage.setItem(storageKey, raw);
    } catch {
      return;
    }
    if (raw === null) backup.delete(storageKey);
    else entry.dirty = false;
  }

  function read(accountKey: string, bookId: string): BookJournal {
    const storageKey = key(accountKey, bookId);
    const saved = backup.get(storageKey);
    let raw: string | null;
    try {raw = storage.getItem(storageKey);}
    catch {return decode(saved?.raw ?? null, bookId);}
    const stored = decode(raw, bookId);
    if (saved?.dirty) {
      // A readable backing value can lag behind a write that could only be kept in memory.
      persist(storageKey, saved.raw);
      return decode(saved.raw, bookId);
    }
    if (raw === null) backup.delete(storageKey);
    else backup.set(storageKey, {raw, dirty: false});
    return stored;
  }

  function save(accountKey: string, bookId: string, journal: BookJournal) {
    const raw = journal.pending.length || journal.completed.length || journal.elapsed?.length || journal.updates?.length
      ? JSON.stringify(journal) : null;
    persist(key(accountKey, bookId), raw);
  }

  return {
    list(accountKey: string, bookId: string) {return read(accountKey, bookId).pending;},
    hasPending(accountKey: string, intent: Intent) {
      return read(accountKey, intent.bookId).pending.some(entry => sameIntent(entry, intent));
    },
    completed(accountKey: string, bookId: string) {return read(accountKey, bookId).completed;},
    elapsed(accountKey: string, bookId: string) {return read(accountKey, bookId).elapsed ?? [];},
    boundBlock(accountKey: string, visit: ReadingVisit) {return boundBlock(read(accountKey, visit.bookId), visit);},
    bind(accountKey: string, visit: ReadingVisit, blockId: string) {
      const journal = read(accountKey, visit.bookId);
      const resolvedBlockId = boundBlock(journal, visit) ?? blockId;
      if (!isIdentifier(resolvedBlockId)) throw new Error('The crash plan reading finish is invalid.');
      const pending = journal.pending.map(entry => sameVisit(entry, visit) && !entry.resolvedBlockId
        ? {...entry, resolvedBlockId} : entry);
      const elapsed = journal.elapsed?.map(entry => sameVisit(entry, visit) && !entry.resolvedBlockId
        ? {...entry, resolvedBlockId} : entry);
      if (pending.some((entry, index) => entry !== journal.pending[index]) ||
        elapsed?.some((entry, index) => entry !== journal.elapsed?.[index])) save(accountKey, visit.bookId, {...journal, pending, elapsed});
    },
    observe(accountKey: string, {bookId, planId, blockId, sectionId, layer}: ReadingFinish, seconds: number) {
      const journal = read(accountKey, bookId);
      const updated = addElapsed(journal, {bookId, planId, blockId, sectionId, layer}, seconds);
      if (updated !== journal) save(accountKey, bookId, updated);
    },
    remember(accountKey: string, {bookId, planId, blockId, sectionId, layer}: ReadingFinish, seconds = 0): Intent {
      const reading = {bookId, planId, blockId, sectionId, layer};
      const journal = addElapsed(read(accountKey, bookId), reading, seconds);
      const resolvedBlockId = boundBlock(journal, reading);
      const intent = {...reading, token: newToken(), ...(resolvedBlockId ? {resolvedBlockId} : {})};
      if (!isIntent(intent, bookId)) throw new Error('The crash plan reading finish is invalid.');
      const pending = journal.pending.filter(entry => !sameReading(entry, intent));
      save(accountKey, bookId, {...journal, pending: [...pending, intent]});
      return intent;
    },
    acknowledge(accountKey: string, intent: Intent, resolvedBlockId?: string) {
      const journal = read(accountKey, intent.bookId);
      const updated = acknowledge(journal, intent, resolvedBlockId);
      if (updated !== journal) save(accountKey, intent.bookId, updated);
    },
    discard(accountKey: string, intent: Intent) {
      const journal = read(accountKey, intent.bookId);
      const pending = journal.pending.filter(entry => !sameIntent(entry, intent));
      if (pending.length !== journal.pending.length) save(accountKey, intent.bookId, {...journal, pending});
    },
    readingUpdate(accountKey: string, bookId: string, planId: string) {
      return read(accountKey, bookId).updates?.find(entry => entry.intent.planId === planId);
    },
    stageReadingUpdate(accountKey: string, update: ReadingUpdate) {
      const {intent} = update;
      const journal = read(accountKey, intent.bookId);
      if (!isReadingUpdate(update, intent.bookId) || !journal.pending.some(entry => sameIntent(entry, intent))) throw invalidJournal();
      const updates = journal.updates ?? [];
      if (updates.some(entry => entry.intent.planId === intent.planId)) {
        throw new Error('Retry the previous reading save before changing it. Its response has not arrived yet.');
      }
      save(accountKey, intent.bookId, {...journal, updates: [...updates, update]});
    },
    settleReadingUpdate(accountKey: string, update: ReadingUpdate, confirmed: boolean) {
      const {intent, operationId, blockId} = update;
      const journal = read(accountKey, intent.bookId);
      if (!journal.updates) return;
      const updates = journal.updates.filter(entry => entry.operationId !== operationId || !sameIntent(entry.intent, intent));
      if (updates.length === journal.updates.length) return;
      const latest = confirmed ? acknowledge(journal, intent, blockId) : journal;
      save(accountKey, intent.bookId, {...latest, updates: updates.length ? updates : undefined});
    },
  };
}

type SharedStorage = JournalStorage & Pick<Storage, 'key' | 'length'>;
type SharedCompletion = Pick<ReadingFinish, 'planId' | 'sectionId' | 'layer'> & {blockId: string};
export type ReplacementRecord = PlanBlockReplacement & {planId: string; previousVersion: number; expected: string; confirmed?: true};

/** Tabs publish independent records instead of replacing a shared collection. */
export function createSharedPlanReading(storage: SharedStorage, newToken: () => string = () => crypto.randomUUID()) {
  const fallback = new Map<string, unknown>();
  const ownElapsed = new Map<string, ElapsedReading>();
  const removed = new Set<string>();
  let writer: string | undefined;
  const prefix = (owner: string, book: string, kind: string) => 'lemma.reader.plan-shared.v1.' + JSON.stringify([owner, book, kind]) + '.';

  function write(key: string, value: unknown) {
    storage.setItem(key, JSON.stringify(value));
  }

  function remember(key: string, value: unknown) {
    removed.delete(key);
    try {write(key, value); fallback.delete(key);}
    catch {fallback.set(key, value);}
  }

  function records(owner: string, book: string, kind: string) {
    const start = prefix(owner, book, kind);
    const values = new Map([...fallback].filter(([key]) => key.startsWith(start)));
    try {
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (!key?.startsWith(start) || removed.has(key) || fallback.has(key)) continue;
        const raw = storage.getItem(key);
        if (raw !== null) {
          try {values.set(key, JSON.parse(raw));}
          catch { /* An invalid record cannot certify progress. */ }
        }
      }
    } catch {
      // Other tabs' records are unavailable while storage is blocked.
      for (const [key, entry] of ownElapsed) if (key.startsWith(start) && !values.has(key)) values.set(key, entry);
    }
    return [...values.values()];
  }

  const replacementKey = (owner: string, book: string, record: ReplacementRecord) => prefix(owner, book, 'replacement') +
    JSON.stringify([record.planId, record.previousVersion, record.previousBlockId, record.sectionId, record.blockId]);
  const bindingKind = (visit: ReadingVisit) => 'binding.' + JSON.stringify([visit.planId, visit.blockId, visit.sectionId]);

  function storedReplacement(key: string): ReplacementRecord | null {
    const cached = fallback.get(key) as ReplacementRecord | undefined;
    if (cached) return cached;
    try {return JSON.parse(storage.getItem(key) ?? 'null') as ReplacementRecord | null;}
    catch {return null;}
  }

  return {
    observe(owner: string, reading: ReadingFinish, seconds: number) {
      writer ??= newToken();
      const {bookId, planId, blockId, sectionId, layer} = reading;
      const key = prefix(owner, bookId, 'elapsed') + JSON.stringify([writer, planId, blockId, sectionId, layer]);
      const entry = {...reading, seconds: Math.min(Number.MAX_SAFE_INTEGER, (ownElapsed.get(key)?.seconds ?? 0) + seconds)};
      if (!Number.isSafeInteger(seconds) || seconds <= 0 || !isElapsed(entry, bookId)) return false;
      try {
        storage.getItem(key);
        write(key, entry);
      } catch {return false;}
      ownElapsed.set(key, entry);
      return true;
    },
    elapsed(owner: string, book: string) {
      return records(owner, book, 'elapsed').filter((entry): entry is ElapsedReading => isElapsed(entry, book));
    },
    boundBlock(owner: string, visit: ReadingVisit) {
      const bindings = [...new Set(records(owner, visit.bookId, bindingKind(visit)).filter(isIdentifier))];
      return bindings.length > 1 ? null : bindings[0];
    },
    bind(owner: string, visit: ReadingVisit, blockId: string) {
      remember(prefix(owner, visit.bookId, bindingKind(visit)) + JSON.stringify(blockId), blockId);
    },
    finish(owner: string, book: string, {planId, blockId, sectionId, layer}: SharedCompletion) {
      remember(prefix(owner, book, 'completed') + JSON.stringify([planId, blockId, sectionId, layer]), {planId, blockId, sectionId, layer});
    },
    completed(owner: string, book: string) {
      return records(owner, book, 'completed').filter((entry): entry is SharedCompletion => {
        if (!entry || typeof entry !== 'object') return false;
        const row = entry as Record<string, unknown>;
        return isIdentifier(row.planId) && isIdentifier(row.blockId) && isIdentifier(row.sectionId) && READER_LAYERS.some(layer => layer === row.layer);
      });
    },
    stage(owner: string, book: string, record: ReplacementRecord) {
      const key = replacementKey(owner, book, record);
      // Reissuing a lost response must preserve an already confirmed relationship.
      if (!storedReplacement(key)?.confirmed) remember(key, record);
    },
    confirm(owner: string, book: string, record: ReplacementRecord) {
      remember(replacementKey(owner, book, record), {...record, confirmed: true});
    },
    discard(owner: string, book: string, record: ReplacementRecord) {
      const key = replacementKey(owner, book, record);
      if (storedReplacement(key)?.confirmed) return;
      fallback.delete(key);
      removed.add(key);
      try {storage.removeItem(key);}
      catch { /* This tab will continue to ignore the rejected replacement. */ }
    },
    replacements(owner: string, book: string) {
      return records(owner, book, 'replacement').filter((entry): entry is ReplacementRecord => {
        if (!entry || typeof entry !== 'object') return false;
        const row = entry as Record<string, unknown>;
        return isIdentifier(row.planId) && isIdentifier(row.previousBlockId) && isIdentifier(row.sectionId) && isIdentifier(row.blockId) &&
          Number.isSafeInteger(row.previousVersion) && typeof row.expected === 'string' && (row.confirmed === undefined || row.confirmed === true);
      });
    },
  };
}
