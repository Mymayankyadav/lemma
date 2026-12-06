import {READER_LAYERS, type ReadingLayer} from '../shared/readingModel';

type ReadingFinish = {bookId: string; planId: string; sectionId: string; layer: ReadingLayer};
export type Intent = ReadingFinish & {token: string};
type JournalStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const key = (account: string, bookId: string) => 'lemma.reader.plan-reading.v1.' + JSON.stringify([account, bookId]);
const invalidJournal = () => new Error('The saved crash plan reading journal is invalid.');

function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isIntent(value: unknown, bookId: string): value is Intent {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 5) return false;
  const intent = value as Record<string, unknown>;
  return intent.bookId === bookId && isIdentifier(intent.bookId) && isIdentifier(intent.planId) &&
    isIdentifier(intent.sectionId) && READER_LAYERS.some(layer => layer === intent.layer) && isIdentifier(intent.token);
}

function sameReading(first: ReadingFinish, second: ReadingFinish) {
  return first.bookId === second.bookId && first.planId === second.planId &&
    first.sectionId === second.sectionId && first.layer === second.layer;
}

export function createPlanReadingJournal(storage: JournalStorage, newToken: () => string = () => crypto.randomUUID()) {
  function list(accountKey: string, bookId: string): Intent[] {
    const raw = storage.getItem(key(accountKey, bookId));
    if (raw === null) return [];
    let entries: unknown;
    try {entries = JSON.parse(raw);}
    catch {throw invalidJournal();}
    if (!Array.isArray(entries) || !entries.every(entry => isIntent(entry, bookId))) throw invalidJournal();
    return entries;
  }

  return {
    list,
    remember(accountKey: string, {bookId, planId, sectionId, layer}: ReadingFinish): Intent {
      const intent = {bookId, planId, sectionId, layer, token: newToken()};
      if (!isIntent(intent, bookId)) throw new Error('The crash plan reading finish is invalid.');
      const pending = list(accountKey, bookId).filter(entry => !sameReading(entry, intent));
      storage.setItem(key(accountKey, bookId), JSON.stringify([...pending, intent]));
      return intent;
    },
    acknowledge(accountKey: string, intent: Intent) {
      const entries = list(accountKey, intent.bookId);
      const remaining = entries.filter(entry => !sameReading(entry, intent) || entry.token !== intent.token);
      if (remaining.length === entries.length) return;
      const storageKey = key(accountKey, intent.bookId);
      if (remaining.length) storage.setItem(storageKey, JSON.stringify(remaining));
      else storage.removeItem(storageKey);
    },
  };
}
