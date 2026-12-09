import {readDeviceSession, subscribeDeviceSession} from '../../data/deviceSession';

export type RevocationSession = NonNullable<ReturnType<typeof readDeviceSession>>;

const databaseName = 'lemma-security-revocation';
const storeName = 'session';
const currentKey = 'current';
const trackingKey = 'lemma.security-revocation-session';
let database: Promise<IDBDatabase> | undefined;
let observing = false;

function openSessionDatabase() {
  if (database) return database;
  database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {request.result.createObjectStore(storeName);};
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  void database.catch(() => {database = undefined;});
  return database;
}

export function sameRevocationSession(left: RevocationSession | null, right: RevocationSession | null) {
  return !!left && !!right && left.ownerId === right.ownerId && left.sessionId === right.sessionId;
}

export async function isRevocationSessionCurrent(expected: RevocationSession) {
  const db = await openSessionDatabase();
  return new Promise<boolean>((resolve, reject) => {
    const request = db.transaction(storeName).objectStore(storeName).get(currentKey);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(sameRevocationSession(request.result, expected));
  });
}

async function publishRevocationSession() {
  const db = await openSessionDatabase();
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    // The worker can check the same account marker after the initiating page is gone.
    // The SDK continues to own the session and its bearer. This store holds IDs only.
    transaction.objectStore(storeName).put(readDeviceSession(), currentKey);
  });
}

export function observeRevocationSession() {
  if (observing || typeof window === 'undefined' || !window.isSecureContext || !('indexedDB' in window)) return;
  observing = true;
  const sync = () => {
    try {
      if (localStorage.getItem(trackingKey)) void publishRevocationSession().catch(() => {});
    } catch { /* The worker path is unavailable if browser storage is blocked. */ }
  };
  subscribeDeviceSession(sync);
  sync();
}

export async function startRevocationSessionTracking() {
  observeRevocationSession();
  localStorage.setItem(trackingKey, '1');
  await publishRevocationSession();
}
