import { isFlagOn } from '../../flags';
import { SURFACE_BETA_CHANGED } from '../../app/surfaceBetaPreference';
import { authGeneration, authOwner } from '../authBoundary';
import { readDeviceSession, subscribeDeviceSession } from '../deviceSession';
import { getMode } from '../mode';
import type { MoneyCommand, MoneyReceipt } from './contract';
import { getMoneyOwnerSession } from './session';
import { civilDate } from './value';

export const MONEY_OUTBOX_CHANGED = 'lemma:money-outbox-changed';
const database = 'lemma-money-outbox';
const limit = 30;
const retentionMs = 7 * 86_400_000;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const patchKeys = new Set(['accountId', 'valueOn', 'amountMinor', 'currency', 'merchantText', 'noteText', 'categoryId']);
const encode = new TextEncoder();
const decode = new TextDecoder();

type Scope = { ownerId: string; sessionId: string; key: string; generation: number };
type Item = { id: string; scope: string; operationId: string; createdAt: number; iv?: Uint8Array<ArrayBuffer>; data?: ArrayBuffer; status: 'queued' | 'review' | 'expired' };
type Key = { scope: string; key: CryptoKey };
type OwnerSession = Awaited<ReturnType<typeof getMoneyOwnerSession>>;
type ReviewState = 'queued' | 'previous-session' | 'expired' | 'review' | 'unavailable';
export type MoneyOutboxRow = {
  id: string; status: ReviewState; valueOn?: string; merchant?: string; amountMinor?: number;
  note?: string; accountId?: string; categoryId?: string;
};

function scope(): Scope | null {
  if (getMode() !== 'live' || !isFlagOn('money')) return null;
  const session = readDeviceSession();
  return session && session.ownerId === authOwner() ? { ...session, key: `${session.ownerId}:${session.sessionId}`, generation: authGeneration() } : null;
}

function current(expected: Scope) {
  const latest = scope();
  return latest?.key === expected.key && latest.generation === expected.generation;
}

export function moneyOutboxBinding() { return scope()?.key ?? null; }

function ownerRange(ownerId: string) {
  return IDBKeyRange.bound(`${ownerId}:`, `${ownerId}:\uffff`);
}

/** This outbox records a payment or receipt that the owner already observed. */
export function canQueueMoneyCommand(command: MoneyCommand): boolean {
  const p = command.patch;
  return command.resource === 'money_entries' && command.operation === 'create_manual' &&
    command.schemaVersion === 1 && command.expectedVersion === 0 && uuid.test(command.target.id) &&
    uuid.test(command.operationId) && Object.keys(p).every(key => patchKeys.has(key)) &&
    typeof p.accountId === 'string' && uuid.test(p.accountId) && typeof p.valueOn === 'string' &&
    p.currency === 'INR' && Number.isSafeInteger(p.amountMinor) && p.amountMinor !== 0 &&
    (p.categoryId == null || typeof p.categoryId === 'string' && uuid.test(p.categoryId)) &&
    (p.merchantText == null || typeof p.merchantText === 'string' && p.merchantText.length <= 120) &&
    (p.noteText == null || typeof p.noteText === 'string' && p.noteText.length <= 2000);
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(database, 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore('keys', { keyPath: 'scope' });
      open.result.createObjectStore('entries', { keyPath: 'id' }).createIndex('scope', 'scope');
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function settled(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('Outbox transaction interrupted'));
  });
}

async function getKey(db: IDBDatabase, binding: Scope, create: boolean): Promise<CryptoKey | null> {
  const saved = await result<Key | undefined>(db.transaction('keys').objectStore('keys').get(binding.key));
  if (saved || !create) return saved?.key ?? null;
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  if (!current(binding)) return null;
  const store = db.transaction('keys', 'readwrite').objectStore('keys');
  const done = settled(store.transaction);
  // Serialize key creation across tabs by reading and writing in one transaction.
  const existing = await result<Key | undefined>(store.get(binding.key));
  if (!existing && current(binding)) store.add({ scope: binding.key, key } satisfies Key);
  await done;
  return current(binding) ? existing?.key ?? key : null;
}

export async function queueMoneyCommand(command: MoneyCommand): Promise<void> {
  const binding = scope();
  if (!binding || !canQueueMoneyCommand(command)) throw new Error('This change cannot be saved offline');
  civilDate(String(command.patch.valueOn));
  const db = await openDatabase();
  try {
    const key = await getKey(db, binding, true);
    if (!key) throw new Error('The signed-in account changed');
    const id = `${binding.key}:${command.operationId}`;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const serialized = canonical(command);
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encode.encode(id) }, key, encode.encode(serialized));
    if (!current(binding)) throw new Error('The signed-in account changed');
    const store = db.transaction('entries', 'readwrite').objectStore('entries');
    const done = settled(store.transaction);
    const existing = await result<Item | undefined>(store.get(id));
    const count = await result(store.index('scope').count(binding.key));
    if (!existing && count < limit && current(binding)) store.add({ id, scope: binding.key, operationId: command.operationId, createdAt: Date.now(), iv, data, status: 'queued' } satisfies Item);
    await done;
    if (!current(binding)) throw new Error('The signed-in account changed');
    if (existing) {
      // Compare the decrypted original so a new amount cannot silently reuse an operation ID.
      if (existing.status !== 'queued' || canonical(await unpack(key, existing)) !== serialized) throw new Error('The offline operation already exists');
    } else if (count >= limit) throw new Error('The offline queue is full');
    if (!current(binding)) throw new Error('The signed-in account changed');
    window.dispatchEvent(new Event(MONEY_OUTBOX_CHANGED));
  } finally { db.close(); }
}

async function update(db: IDBDatabase, binding: Scope, item: Item, state: 'review' | 'expired' | 'remove') {
  if (!current(binding)) return;
  const store = db.transaction('entries', 'readwrite').objectStore('entries');
  const done = settled(store.transaction);
  const existing = await result<Item | undefined>(store.get(item.id));
  if (existing && current(binding)) {
    if (state === 'remove') store.delete(item.id);
    else if (state === 'review' || existing.status === 'queued') store.put({ ...existing, status: state });
  }
  await done;
}

function getItems(db: IDBDatabase, binding: Scope) {
  return result<Item[]>(db.transaction('entries').objectStore('entries').index('scope').getAll(binding.key));
}

function canonical(command: MoneyCommand) {
  return JSON.stringify({
    operationId: command.operationId, schemaVersion: command.schemaVersion, resource: command.resource,
    operation: command.operation, target: { id: command.target.id }, expectedVersion: command.expectedVersion,
    patch: Object.fromEntries(Object.entries(command.patch).sort(([a], [b]) => a.localeCompare(b))),
  });
}

async function unpack(key: CryptoKey, item: Item): Promise<MoneyCommand> {
  if (!item.iv || !item.data) throw new Error('Offline record body was removed');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: item.iv, additionalData: encode.encode(item.id) }, key, item.data);
  const command: MoneyCommand = JSON.parse(decode.decode(plain));
  if (command.operationId !== item.operationId || !canQueueMoneyCommand(command)) throw new Error('Invalid offline record');
  civilDate(String(command.patch.valueOn));
  return command;
}

function expired(item: Item) { return item.status === 'expired' || Date.now() - item.createdAt >= retentionMs; }

function reviewState(binding: Scope, item: Item): ReviewState {
  if (item.status === 'review') return 'review';
  if (expired(item)) return 'expired';
  return item.scope === binding.key ? 'queued' : 'previous-session';
}

export async function countMoneyOutbox(): Promise<number> {
  const binding = scope();
  if (!binding || !('indexedDB' in globalThis)) return 0;
  const db = await openDatabase();
  try {
    const count = await result(db.transaction('entries').objectStore('entries').index('scope').count(ownerRange(binding.ownerId)));
    return current(binding) ? count : 0;
  } finally { db.close(); }
}

export async function listMoneyOutbox(): Promise<MoneyOutboxRow[]> {
  const binding = scope();
  if (!binding || !('indexedDB' in globalThis)) return [];
  const db = await openDatabase();
  try {
    const items = await result<Item[]>(db.transaction('entries').objectStore('entries').index('scope').getAll(ownerRange(binding.ownerId)));
    if (!current(binding)) return [];
    await Promise.all(items.filter(item => item.status === 'queued' && expired(item)).map(item => update(db, binding, item, 'expired')));
    if (!current(binding)) return [];
    const keys = db.transaction('keys').objectStore('keys');
    const ownedKeys = await Promise.all([...new Set(items.map(item => item.scope))].map(key => result<Key | undefined>(keys.get(key))));
    const byScope = new Map(ownedKeys.flatMap(value => value ? [[value.scope, value.key] as const] : []));
    const rows = await Promise.all(items.sort((a, b) => a.createdAt - b.createdAt).map(async (item): Promise<MoneyOutboxRow> => {
      const key = byScope.get(item.scope);
      const command = key && current(binding) ? await unpack(key, item).catch(() => null) : null;
      if (!command) return { id: item.id, status: 'unavailable' };
      const p = command.patch;
      return { id: item.id, status: reviewState(binding, item), valueOn: String(p.valueOn), merchant: String(p.merchantText ?? ''),
        amountMinor: Number(p.amountMinor), note: String(p.noteText ?? ''), accountId: String(p.accountId), categoryId: String(p.categoryId ?? '') };
    }));
    return current(binding) ? rows : [];
  } finally { db.close(); }
}

async function ownedItem(db: IDBDatabase, binding: Scope, id: string) {
  if (!id.startsWith(`${binding.ownerId}:`) || !current(binding)) return undefined;
  const item = await result<Item | undefined>(db.transaction('entries').objectStore('entries').get(id));
  return current(binding) && item?.scope.startsWith(`${binding.ownerId}:`) ? item : undefined;
}

/** Caller confirms the discard of this one unsynced entry. */
export async function discardMoneyCommand(id: string): Promise<void> {
  const binding = scope();
  if (!binding) return;
  const db = await openDatabase();
  try {
    const item = await ownedItem(db, binding, id);
    if (item) await update(db, binding, item, 'remove');
    if (current(binding)) window.dispatchEvent(new Event(MONEY_OUTBOX_CHANGED));
  } finally { db.close(); }
}

async function sendMoneyCommand(binding: Scope, session: OwnerSession, item: Item, command: MoneyCommand) {
  session.assertCurrent();
  if (!current(binding) || session.owner !== binding.ownerId || session.sessionId !== binding.sessionId || !navigator.onLine) return 'pending';
  const { data, error } = await session.client.rpc('money_command', { p: command });
  session.assertCurrent();
  if (error || !data || !current(binding)) return 'pending';
  const receipt = data as MoneyReceipt;
  if (receipt.operationId !== item.operationId) return 'pending';
  if (receipt.status === 'applied' || receipt.status === 'replayed') return 'applied';
  if (['conflict', 'rejected', 'needs_review'].includes(receipt.status)) return 'review';
  return 'pending';
}

/** Previous sessions and expired entries require the owner to choose when to retry the original operation. */
export async function retryMoneyCommand(id: string) {
  const binding = scope();
  if (!binding || !navigator.onLine) return 'pending';
  const db = await openDatabase();
  try {
    const item = await ownedItem(db, binding, id);
    if (!item || reviewState(binding, item) === 'queued') return 'pending';
    const key = await result<Key | undefined>(db.transaction('keys').objectStore('keys').get(item.scope));
    if (!key || !current(binding)) return 'pending';
    const command = await unpack(key.key, item);
    const session = await getMoneyOwnerSession();
    const status = await sendMoneyCommand(binding, session, item, command);
    if (status !== 'pending') {
      await update(db, binding, item, status === 'applied' ? 'remove' : 'review');
      if (current(binding)) {
        window.dispatchEvent(new Event(MONEY_OUTBOX_CHANGED));
        if (status === 'applied') window.dispatchEvent(new Event('lemma:money-changed'));
      }
    }
    return status;
  } finally { db.close(); }
}

async function replay(binding: Scope) {
  const db = await openDatabase();
  try {
    const [items, key] = await Promise.all([getItems(db, binding), getKey(db, binding, false)]);
    if (!items.length || !current(binding)) return;
    let session: OwnerSession | undefined;
    let changed = false, ledgerChanged = false;
    try {
      for (const item of items.sort((a, b) => a.createdAt - b.createdAt)) {
        if (!current(binding) || !navigator.onLine) break;
        if (item.status !== 'queued') continue;
        if (expired(item)) {
          await update(db, binding, item, 'expired'); changed = true;
          continue;
        }
        let command: MoneyCommand;
        try {
          if (!key) throw new Error('Offline key missing');
          command = await unpack(key, item);
        } catch {
          await update(db, binding, item, 'review');
          changed = true;
          continue;
        }
        // An uncertain response stays queued. An exact operation ID makes retries safe.
        session ??= await getMoneyOwnerSession();
        const status = await sendMoneyCommand(binding, session, item, command);
        if (status === 'applied') {
          await update(db, binding, item, 'remove');
          ledgerChanged = true;
        } else if (status === 'review') {
          await update(db, binding, item, 'review');
        } else break;
        changed = true;
      }
    } finally {
      if (current(binding) && changed) window.dispatchEvent(new Event(MONEY_OUTBOX_CHANGED));
      if (current(binding) && ledgerChanged) window.dispatchEvent(new Event('lemma:money-changed'));
    }
  } finally { db.close(); }
}

/** Only permanent account deletion clears all local scopes for one owner. */
export async function removeDeletedOwnerMoneyOutbox(ownerId: string, generation: number): Promise<boolean> {
  const sameOwner = () => authOwner() === ownerId && authGeneration() === generation;
  if (!('indexedDB' in globalThis) || !uuid.test(ownerId)) return true;
  if (!sameOwner()) return false;
  const db = await openDatabase();
  try {
    const transaction = db.transaction(['keys', 'entries'], 'readwrite');
    const done = settled(transaction);
    const keys = transaction.objectStore('keys'), entries = transaction.objectStore('entries');
    const range = ownerRange(ownerId);
    const [keyIds, itemIds] = await Promise.all([result(keys.getAllKeys(range)), result(entries.index('scope').getAllKeys(range))]);
    const confirmed = sameOwner();
    if (confirmed) {
      for (const key of keyIds) keys.delete(key);
      for (const id of itemIds) entries.delete(id);
    }
    await done;
    return confirmed;
  } finally { db.close(); }
}

let active = false;
export function activateMoneyOutbox(): void {
  if (active || typeof window === 'undefined' || !('indexedDB' in globalThis)) return;
  active = true;
  let sending = false;
  let retry = false;
  function pump() {
    const binding = scope();
    if (!navigator.onLine || document.visibilityState === 'hidden' || !binding) return;
    if (sending) { retry = true; return; }
    sending = true;
    void replay(binding).catch(() => {}).finally(() => {
      sending = false;
      if (retry) { retry = false; pump(); }
    });
  }
  subscribeDeviceSession(pump);
  window.addEventListener('online', pump);
  window.addEventListener(MONEY_OUTBOX_CHANGED, pump);
  window.addEventListener(SURFACE_BETA_CHANGED, pump);
  document.addEventListener('visibilitychange', pump);
  pump();
}
