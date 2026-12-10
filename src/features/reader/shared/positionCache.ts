import {READER_LAYERS, type ProgressChange, type ProgressState, type ReadingPosition} from './readingModel';

const storageKey = (owner: string, book: string) => 'lemma.reader.position.' + owner + '.' + book;
const validPositionTime = (value: number) => Number.isSafeInteger(value) && value >= 0 && value < 2 ** 48;

const validPdfOffset = (value: number) => Number.isFinite(value) && value >= 0 && value <= 1;
const pdfPositionId = /^([0-9a-f]{8})-([0-9a-f]{4})-8([0-9a-f]{3})-[89ab][0-9a-f]{3}-[0-9a-f]{9}a33$/i;
const originalTextPositionId = /^([0-9a-f]{8})-([0-9a-f]{4})-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{9}b33$/i;

/**
 * The closed position command already keeps its trusted receipt. UUIDv7 carries
 * observation time; marked UUIDv8 receipts distinguish a PDF page offset (a33)
 * from a quote in the secondary Original text pane (b33).
 * Neither format changes the quote anchor's Unicode offsets or the SQL contract.
 */
export function positionOperationId(observedAt: number, pdfOffset?: number, originalText = false) {
  if (!validPositionTime(observedAt)) throw new RangeError('Invalid reading observation time.');
  const timestamp = observedAt.toString(16).padStart(12, '0');
  const prefix = timestamp.slice(0, 8) + '-' + timestamp.slice(8);
  const random = crypto.randomUUID();
  if (originalText) {
    if (pdfOffset !== undefined) throw new RangeError('A reading anchor cannot be both text and PDF.');
    return prefix + '-8' + random.slice(15, -3) + 'b33';
  }
  if (pdfOffset === undefined) return prefix + '-7' + random.slice(15);
  if (!validPdfOffset(pdfOffset)) throw new RangeError('Invalid PDF reading offset.');
  return prefix + '-8' + Math.round(pdfOffset * 4095).toString(16).padStart(3, '0') + random.slice(18, -3) + 'a33';
}

export function positionObservationTime(operationId: string) {
  const match = /^([0-9a-f]{8})-([0-9a-f]{4})-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.exec(operationId) ??
    pdfPositionId.exec(operationId) ?? originalTextPositionId.exec(operationId);
  return match ? Number.parseInt(match[1] + match[2], 16) : null;
}

export function positionPdfOffset(operationId: string) {
  const match = pdfPositionId.exec(operationId);
  return match ? Number.parseInt(match[3], 16) / 4095 : null;
}

export const positionOriginalText = (operationId: string) => originalTextPositionId.test(operationId);

export function pendingReadingPosition(owner: string, book: string, server: ReadingPosition | null): ReadingPosition | null {
  try {
    const local = JSON.parse(localStorage.getItem(storageKey(owner, book)) ?? 'null') as ReadingPosition | null;
    if (local && typeof local.sectionId === 'string' && READER_LAYERS.includes(local.layer) &&
      Number.isFinite(local.anchor?.fraction) &&
      (local.anchor.pdfOffset === undefined || (validPdfOffset(local.anchor.pdfOffset) && Number.isInteger(local.anchor.page) && local.anchor.page! > 0)) &&
      (local.anchor.originalText === undefined || typeof local.anchor.originalText === 'boolean' && (!local.anchor.originalText || local.anchor.pdfOffset === undefined)) &&
      validPositionTime(local.updatedAt) && local.updatedAt > (server?.updatedAt ?? 0)) return local;
  } catch { /* Read access can be unavailable on this device. */ }
  return server;
}

export function cachePendingPosition(owner: string, book: string, position: ReadingPosition) {
  try {
    const pending = pendingReadingPosition(owner, book, null);
    if (!pending || pending.updatedAt <= position.updatedAt) {
      localStorage.setItem(storageKey(owner, book), JSON.stringify(position));
    }
  }
  catch { /* Account persistence is still available. */ }
}

export function acknowledgePosition(owner: string, book: string, position: ReadingPosition) {
  try {
    const key = storageKey(owner, book);
    const pending = localStorage.getItem(key);
    if (pending === JSON.stringify(position)) localStorage.removeItem(key);
  } catch { /* Account persistence is still available. */ }
}

export type PendingProgressWrite = {
  change: ProgressChange;
  /** Stable across the deterministic operation IDs used after conflicts. */
  intentId?: string;
  operationId: string;
  issued?: {operationId: string; expectedVersion: number; state: ProgressState; seconds: number};
};

const progressStorageKey = (owner: string, book: string) => 'lemma.reader.progress.' + owner + '.' + book;
const progressStates = new Set(['unread', 'reading', 'skimmed', 'done', 'skipped']);
const nonnegativeInteger = (value: number) => Number.isSafeInteger(value) && value >= 0;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function validProgressWrite(value: unknown): value is PendingProgressWrite {
  if (!value || typeof value !== 'object') return false;
  const {change, intentId, operationId, issued} = value as PendingProgressWrite;
  return typeof operationId === 'string' && uuid.test(operationId) &&
    (intentId === undefined || (typeof intentId === 'string' && uuid.test(intentId))) &&
    !!change && typeof change.sectionId === 'string' && READER_LAYERS.includes(change.layer) &&
    typeof change.finished === 'boolean' && nonnegativeInteger(change.seconds) &&
    (issued === undefined || (!!issued && issued.operationId === operationId &&
      nonnegativeInteger(issued.expectedVersion) && progressStates.has(issued.state) && nonnegativeInteger(issued.seconds)));
}

/** Copies of one intent must also share every retry after a stored conflict. */
export async function progressRetryId(previous: string) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode('lemma.reader.progress.retry:' + previous)));
  digest[6] = (digest[6] & 15) | 128; // A UUIDv8 containing our namespaced hash.
  digest[8] = (digest[8] & 63) | 128;
  const hex = Array.from(digest.slice(0, 16), byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function readPendingProgress(owner: string, book: string): PendingProgressWrite[] {
  const key = progressStorageKey(owner, book);
  let legacy: PendingProgressWrite[] = [];
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (Array.isArray(saved)) legacy = saved.filter(validProgressWrite).map(write => ({...write, intentId: progressIntentId(write)}));
  } catch { /* An older tab may not have any session storage. */ }
  try {
    // Upgrade old tab-local queues without replacing a newer durable envelope.
    for (const write of legacy) {
      const intentKey = key + '.' + progressIntentId(write);
      if (localStorage.getItem(intentKey) === null) localStorage.setItem(intentKey, JSON.stringify(write));
    }
    if (legacy.length) sessionStorage.removeItem(key);
    const writes: PendingProgressWrite[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const intentKey = localStorage.key(i);
      if (!intentKey?.startsWith(key + '.')) continue;
      try {
        const write: unknown = JSON.parse(localStorage.getItem(intentKey) ?? 'null');
        if (validProgressWrite(write) && intentKey === key + '.' + progressIntentId(write)) {
          writes.push({...write, intentId: progressIntentId(write)});
        }
      } catch { /* One damaged local entry must not hide the other intents. */ }
    }
    // An issued write may already be committed. Replay it before newer deltas.
    return writes.sort((a, b) => Number(!!b.issued) - Number(!!a.issued));
  } catch { /* The reading view can still sync while this tab is open. */ }
  return legacy;
}

export const progressIntentId = (write: PendingProgressWrite) => write.intentId ?? write.operationId;

/** Separate keys prevent one tab's queue from overwriting another tab's work. */
export function cachePendingProgress(owner: string, book: string, write: PendingProgressWrite) {
  try {
    localStorage.setItem(progressStorageKey(owner, book) + '.' + progressIntentId(write), JSON.stringify(write));
  } catch { /* The reading view can still sync while this tab is open. */ }
}

export function acknowledgeProgress(owner: string, book: string, write: PendingProgressWrite) {
  try { localStorage.removeItem(progressStorageKey(owner, book) + '.' + progressIntentId(write)); }
  catch { /* Its immutable receipt makes a later replay safe. */ }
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
