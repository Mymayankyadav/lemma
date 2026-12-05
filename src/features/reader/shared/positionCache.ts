import {READER_LAYERS, type ReadingPosition} from './readingModel';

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
