import {READER_LAYERS, type ProgressChange, type ProgressState, type ReadingPosition} from './readingModel';

const storageKey = (owner: string, book: string) => 'lemma.reader.position.' + owner + '.' + book;

export function pendingReadingPosition(owner: string, book: string, server: ReadingPosition | null): ReadingPosition | null {
  try {
    const local = JSON.parse(localStorage.getItem(storageKey(owner, book)) ?? 'null') as ReadingPosition | null;
    if (local && typeof local.sectionId === 'string' && READER_LAYERS.includes(local.layer) &&
      Number.isFinite(local.anchor?.fraction) && Number.isFinite(local.updatedAt) && local.updatedAt > (server?.updatedAt ?? 0)) return local;
  } catch { /* Read access can be unavailable on this device. */ }
  return server;
}

export function cachePendingPosition(owner: string, book: string, position: ReadingPosition) {
  try {localStorage.setItem(storageKey(owner, book), JSON.stringify(position));}
  catch { /* Account persistence is still available. */ }
}

export function acknowledgePosition(owner: string, book: string, position: ReadingPosition) {
  try {
    const key = storageKey(owner, book);
    const pending = localStorage.getItem(key);
    if (pending && (JSON.parse(pending) as ReadingPosition).updatedAt === position.updatedAt) localStorage.removeItem(key);
  } catch { /* Account persistence is still available. */ }
}

export type PendingProgressWrite = {
  change: ProgressChange;
  issued?: {operationId: string; expectedVersion: number; state: ProgressState; seconds: number};
};

const progressStorageKey = (owner: string, book: string) => 'lemma.reader.progress.' + owner + '.' + book;
const progressStates = new Set(['unread', 'reading', 'skimmed', 'done', 'skipped']);
const nonnegativeInteger = (value: number) => Number.isSafeInteger(value) && value >= 0;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function validProgressWrite(value: unknown): value is PendingProgressWrite {
  if (!value || typeof value !== 'object') return false;
  const {change, issued} = value as PendingProgressWrite;
  return !!change && typeof change.sectionId === 'string' && READER_LAYERS.includes(change.layer) &&
    typeof change.finished === 'boolean' && nonnegativeInteger(change.seconds) &&
    (issued === undefined || (!!issued && typeof issued.operationId === 'string' && uuid.test(issued.operationId) &&
      nonnegativeInteger(issued.expectedVersion) && progressStates.has(issued.state) && nonnegativeInteger(issued.seconds)));
}

export function readPendingProgress(owner: string, book: string): PendingProgressWrite[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(progressStorageKey(owner, book)) ?? 'null');
    if (Array.isArray(saved)) return saved.filter(validProgressWrite);
  } catch { /* The reading view can still sync while this tab is open. */ }
  return [];
}

export function cachePendingProgress(owner: string, book: string, writes: PendingProgressWrite[]) {
  try {
    const key = progressStorageKey(owner, book);
    if (writes.length) sessionStorage.setItem(key, JSON.stringify(writes));
    else sessionStorage.removeItem(key);
  } catch { /* The reading view can still sync while this tab is open. */ }
}

/** Preserve invocation order even when writes from the previous section are still in flight. */
export function readingWriteQueue() {
  const queues = new Map<string, Promise<unknown>>();
  return function enqueue<T>(key: string, write: () => Promise<T>): Promise<T> {
    const previous = queues.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(write);
    queues.set(key, next);
    const cleanup = () => { if (queues.get(key) === next) queues.delete(key); };
    void next.then(cleanup, cleanup);
    return next;
  };
}
