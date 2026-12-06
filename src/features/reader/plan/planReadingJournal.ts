import {READER_LAYERS, type ReadingLayer} from '../shared/readingModel';

type ReadingFinish = {bookId: string; planId: string; blockId: string | null; sectionId: string; layer: ReadingLayer};
type ReadingVisit = Omit<ReadingFinish, 'layer'>;
export type Intent = ReadingFinish & {token: string; resolvedBlockId?: string};
type ElapsedReading = ReadingFinish & {seconds: number; resolvedBlockId?: string};
type JournalStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type BookJournal = {pending: Intent[]; completed: Intent[]; elapsed?: ElapsedReading[]};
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

function decode(raw: string | null, bookId: string): BookJournal {
  if (raw === null) return {pending: [], completed: []};
  let value: unknown;
  try {value = JSON.parse(raw);}
  catch {throw invalidJournal();}
  if (!value || typeof value !== 'object') throw invalidJournal();
  const {pending, completed, elapsed} = value as Record<string, unknown>;
  if (Object.keys(value).length !== (Object.hasOwn(value, 'elapsed') ? 3 : 2) ||
    !isIntentList(pending, bookId) || !isIntentList(completed, bookId) ||
    completed.some(entry => entry.blockId === null && !entry.resolvedBlockId)) throw invalidJournal();
  if (elapsed === undefined) return {pending, completed};
  if (!Array.isArray(elapsed) || !elapsed.every(entry => isElapsed(entry, bookId))) throw invalidJournal();
  return {pending, completed, elapsed};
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
    const raw = journal.pending.length || journal.completed.length || journal.elapsed?.length ? JSON.stringify(journal) : null;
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
      const confirmed = journal.pending.find(entry => sameIntent(entry, intent));
      if (!confirmed) return;
      const finished = resolvedBlockId === undefined ? confirmed : {...confirmed, resolvedBlockId};
      if (!isIntent(finished, intent.bookId) || finished.blockId === null && !finished.resolvedBlockId) {
        throw new Error('The crash plan reading finish is invalid.');
      }
      const pending = journal.pending.filter(entry => !sameIntent(entry, intent));
      const completed = journal.completed.filter(entry => !sameReading(entry, confirmed));
      save(accountKey, intent.bookId, {...journal, pending, completed: [...completed, finished]});
    },
    discard(accountKey: string, intent: Intent) {
      const journal = read(accountKey, intent.bookId);
      const pending = journal.pending.filter(entry => !sameIntent(entry, intent));
      if (pending.length !== journal.pending.length) save(accountKey, intent.bookId, {...journal, pending});
    },
  };
}
