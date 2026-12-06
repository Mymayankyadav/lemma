import {READER_LAYERS, type ReadingLayer} from '../shared/readingModel';

type ReadingFinish = {bookId: string; planId: string; blockId: string; sectionId: string; layer: ReadingLayer};
export type Intent = ReadingFinish & {token: string};
type JournalStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type BookJournal = {pending: Intent[]; completed: Intent[]};

const key = (account: string, bookId: string) => 'lemma.reader.plan-reading.v2.' + JSON.stringify([account, bookId]);
const invalidJournal = () => new Error('The saved crash plan reading journal is invalid.');

function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isIntent(value: unknown, bookId: string): value is Intent {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 6) return false;
  const intent = value as Record<string, unknown>;
  return intent.bookId === bookId && isIdentifier(intent.bookId) && isIdentifier(intent.planId) && isIdentifier(intent.blockId) &&
    isIdentifier(intent.sectionId) && READER_LAYERS.some(layer => layer === intent.layer) && isIdentifier(intent.token);
}

function isIntentList(value: unknown, bookId: string): value is Intent[] {
  return Array.isArray(value) && value.every(entry => isIntent(entry, bookId));
}

function sameReading(first: ReadingFinish, second: ReadingFinish) {
  return first.bookId === second.bookId && first.planId === second.planId && first.blockId === second.blockId &&
    first.sectionId === second.sectionId && first.layer === second.layer;
}

export function createPlanReadingJournal(storage: JournalStorage, newToken: () => string = () => crypto.randomUUID()) {
  function read(accountKey: string, bookId: string): BookJournal {
    const raw = storage.getItem(key(accountKey, bookId));
    if (raw === null) return {pending: [], completed: []};
    let value: unknown;
    try {value = JSON.parse(raw);}
    catch {throw invalidJournal();}
    if (!value || typeof value !== 'object' || Object.keys(value).length !== 2) throw invalidJournal();
    const {pending, completed} = value as Record<string, unknown>;
    if (!isIntentList(pending, bookId) || !isIntentList(completed, bookId)) throw invalidJournal();
    return {pending, completed};
  }

  function save(accountKey: string, bookId: string, journal: BookJournal) {
    storage.setItem(key(accountKey, bookId), JSON.stringify(journal));
  }

  return {
    list(accountKey: string, bookId: string) {return read(accountKey, bookId).pending;},
    completed(accountKey: string, bookId: string) {return read(accountKey, bookId).completed;},
    remember(accountKey: string, {bookId, planId, blockId, sectionId, layer}: ReadingFinish): Intent {
      const intent = {bookId, planId, blockId, sectionId, layer, token: newToken()};
      if (!isIntent(intent, bookId)) throw new Error('The crash plan reading finish is invalid.');
      const journal = read(accountKey, bookId);
      const pending = journal.pending.filter(entry => !sameReading(entry, intent));
      save(accountKey, bookId, {...journal, pending: [...pending, intent]});
      return intent;
    },
    acknowledge(accountKey: string, intent: Intent) {
      const journal = read(accountKey, intent.bookId);
      const confirmed = journal.pending.find(entry => sameReading(entry, intent) && entry.token === intent.token);
      if (!confirmed) return;
      const pending = journal.pending.filter(entry => entry !== confirmed);
      const completed = journal.completed.filter(entry => !sameReading(entry, confirmed));
      save(accountKey, intent.bookId, {pending, completed: [...completed, confirmed]});
    },
  };
}
