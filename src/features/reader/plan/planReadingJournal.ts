import {READER_LAYERS, type ReadingLayer} from '../shared/readingModel';

type ReadingFinish = {bookId: string; planId: string; blockId: string; sectionId: string; layer: ReadingLayer};
type ReadingVisit = Omit<ReadingFinish, 'layer'>;
export type Intent = ReadingFinish & {token: string; resolvedBlockId?: string};
type JournalStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type BookJournal = {pending: Intent[]; completed: Intent[]};
type Backup = {raw: string | null; dirty: boolean};

const key = (account: string, bookId: string) => 'lemma.reader.plan-reading.v2.' + JSON.stringify([account, bookId]);
const invalidJournal = () => new Error('The saved crash plan reading journal is invalid.');

function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isIntent(value: unknown, bookId: string): value is Intent {
  if (!value || typeof value !== 'object') return false;
  const intent = value as Record<string, unknown>;
  const resolved = Object.hasOwn(intent, 'resolvedBlockId');
  return Object.keys(intent).length === (resolved ? 7 : 6) && (!resolved || isIdentifier(intent.resolvedBlockId)) &&
    intent.bookId === bookId && isIdentifier(intent.bookId) && isIdentifier(intent.planId) && isIdentifier(intent.blockId) &&
    isIdentifier(intent.sectionId) && READER_LAYERS.some(layer => layer === intent.layer) && isIdentifier(intent.token);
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
  return journal.pending.find(entry => entry.resolvedBlockId && sameVisit(entry, visit))?.resolvedBlockId;
}

function decode(raw: string | null, bookId: string): BookJournal {
  if (raw === null) return {pending: [], completed: []};
  let value: unknown;
  try {value = JSON.parse(raw);}
  catch {throw invalidJournal();}
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2) throw invalidJournal();
  const {pending, completed} = value as Record<string, unknown>;
  if (!isIntentList(pending, bookId) || !isIntentList(completed, bookId)) throw invalidJournal();
  return {pending, completed};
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
    const raw = journal.pending.length || journal.completed.length ? JSON.stringify(journal) : null;
    persist(key(accountKey, bookId), raw);
  }

  return {
    list(accountKey: string, bookId: string) {return read(accountKey, bookId).pending;},
    completed(accountKey: string, bookId: string) {return read(accountKey, bookId).completed;},
    boundBlock(accountKey: string, visit: ReadingVisit) {return boundBlock(read(accountKey, visit.bookId), visit);},
    bind(accountKey: string, visit: ReadingVisit, blockId: string) {
      const journal = read(accountKey, visit.bookId);
      const resolvedBlockId = boundBlock(journal, visit) ?? blockId;
      if (!isIdentifier(resolvedBlockId)) throw new Error('The crash plan reading finish is invalid.');
      const pending = journal.pending.map(entry => sameVisit(entry, visit) && !entry.resolvedBlockId
        ? {...entry, resolvedBlockId} : entry);
      if (pending.some((entry, index) => entry !== journal.pending[index])) save(accountKey, visit.bookId, {...journal, pending});
    },
    remember(accountKey: string, {bookId, planId, blockId, sectionId, layer}: ReadingFinish): Intent {
      const visit = {bookId, planId, blockId, sectionId};
      const journal = read(accountKey, bookId);
      const resolvedBlockId = boundBlock(journal, visit);
      const intent = {...visit, layer, token: newToken(), ...(resolvedBlockId ? {resolvedBlockId} : {})};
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
      if (!isIntent(finished, intent.bookId)) throw new Error('The crash plan reading finish is invalid.');
      const pending = journal.pending.filter(entry => !sameIntent(entry, intent));
      const completed = journal.completed.filter(entry => !sameReading(entry, confirmed));
      save(accountKey, intent.bookId, {pending, completed: [...completed, finished]});
    },
    discard(accountKey: string, intent: Intent) {
      const journal = read(accountKey, intent.bookId);
      const pending = journal.pending.filter(entry => !sameIntent(entry, intent));
      if (pending.length !== journal.pending.length) save(accountKey, intent.bookId, {...journal, pending});
    },
  };
}
