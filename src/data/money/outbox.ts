import { isFlagOn } from '../../flags';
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
type Item = { id: string; scope: string; operationId: string; createdAt: number; iv?: Uint8Array<ArrayBuffer>; data?: ArrayBuffer; status: 'queued' | 'review' };
type Key = { scope: string; key: CryptoKey };

function scope(): Scope | null {
  if (getMode() !== 'live' || !isFlagOn('money')) return null;
  const session = readDeviceSession();
  return session && session.ownerId === authOwner() ? { ...session, key: `${session.ownerId}:${session.sessionId}`, generation: authGeneration() } : null;
}

function current(expected: Scope) {
  const latest = scope();
  return latest?.key === expected.key && latest.generation === expected.generation;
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
    if (state === 'review') store.put({ ...existing, status: 'review' });
    else if (state === 'expired') store.put({ ...existing, iv: undefined, data: undefined, status: 'review' });
    else store.delete(item.id);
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

export async function listMoneyOutbox(): Promise<{
  id: string; status: Item['status']; valueOn?: string; merchant?: string; amountMinor?: number;
}[]> {
  const binding = scope();
  if (!binding || !('indexedDB' in globalThis)) return [];
  const db = await openDatabase();
  try {
    const [items, key] = await Promise.all([getItems(db, binding), getKey(db, binding, false)]);
    const rows = await Promise.all(items.map(async item => {
      const row = { id: item.operationId, status: item.status };
      if (!key) return row;
      const cmd = await unpack(key, item).catch(() => null);
      return cmd ? { ...row, valueOn: String(cmd.patch.valueOn), merchant: String(cmd.patch.merchantText ?? ''), amountMinor: Number(cmd.patch.amountMinor) } : row;
    }));
    return current(binding) ? rows : [];
  } finally { db.close(); }
}

/** A server-declined or expired record is retained for explicit removal. */
export async function discardDeclinedMoneyCommand(id: string): Promise<void> {
  const binding = scope();
  if (!binding || !uuid.test(id)) return;
  const db = await openDatabase();
  try {
    const store = db.transaction('entries', 'readwrite').objectStore('entries');
    const done = settled(store.transaction);
    const item = await result<Item | undefined>(store.get(`${binding.key}:${id}`));
    if (item?.status === 'review' && current(binding)) store.delete(item.id);
    await done;
    if (current(binding)) window.dispatchEvent(new Event(MONEY_OUTBOX_CHANGED));
  } finally { db.close(); }
}

async function replay(binding: Scope) {
  const db = await openDatabase();
  try {
    const [items, key] = await Promise.all([getItems(db, binding), getKey(db, binding, false)]);
    if (!items.length || !current(binding)) return;
    const session = await getMoneyOwnerSession();
    if (session.owner !== binding.ownerId || session.sessionId !== binding.sessionId || !current(binding)) return;
    let changed = false, ledgerChanged = false;
    try {
      for (const item of items.sort((a, b) => a.createdAt - b.createdAt)) {
        if (!current(binding) || !navigator.onLine) break;
        if (Date.now() - item.createdAt > retentionMs) {
          if (item.data) { await update(db, binding, item, 'expired'); changed = true; }
          continue;
        }
        if (item.status !== 'queued') continue;
        let command: MoneyCommand;
        try {
          if (!key) throw new Error('Offline key missing');
          command = await unpack(key, item);
        } catch {
          await update(db, binding, item, 'review');
          changed = true;
          continue;
        }
        session.assertCurrent();
        if (!current(binding)) break;
        const { data, error } = await session.client.rpc('money_command', { p: command });
        session.assertCurrent();
        if (!current(binding)) break;
        // An uncertain response stays queued. An exact operation ID makes retries safe.
        if (error || !data) break;
        const receipt = data as MoneyReceipt;
        if (receipt.operationId !== item.operationId) break;
        if (receipt.status === 'applied' || receipt.status === 'replayed') {
          await update(db, binding, item, 'remove');
          ledgerChanged = true;
        } else if (['conflict', 'rejected', 'needs_review'].includes(receipt.status)) {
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

async function eraseScope(key: string) {
  const db = await openDatabase();
  try {
    const transaction = db.transaction(['keys', 'entries'], 'readwrite');
    const done = settled(transaction);
    const entries = transaction.objectStore('entries');
    const ids = await result(entries.index('scope').getAllKeys(key));
    for (const id of ids) entries.delete(id);
    transaction.objectStore('keys').delete(key);
    await done;
  } finally { db.close(); }
}

async function eraseOrphanScopes(binding: Scope) {
  const db = await openDatabase();
  try {
    const transaction = db.transaction(['keys', 'entries'], 'readwrite');
    const done = settled(transaction);
    const keys = transaction.objectStore('keys'), entries = transaction.objectStore('entries');
    const [saved, items] = await Promise.all([result(keys.getAllKeys()), result<Item[]>(entries.getAll())]);
    if (current(binding)) {
      for (const key of saved) if (key !== binding.key) keys.delete(key);
      for (const item of items) {
        if (item.scope !== binding.key) entries.delete(item.id);
        else if (item.data && Date.now() - item.createdAt > retentionMs) entries.put({ ...item, iv: undefined, data: undefined, status: 'review' });
      }
    }
    await done;
  } finally { db.close(); }
}

let active = false;
export function activateMoneyOutbox(): void {
  if (active || typeof window === 'undefined' || !('indexedDB' in globalThis)) return;
  active = true;
  let binding = scope();
  let sending = false;
  let retry = false;
  function pump() {
    if (!navigator.onLine || document.visibilityState === 'hidden' || !binding || !current(binding)) return;
    if (sending) { retry = true; return; }
    sending = true;
    void replay(binding).catch(() => {}).finally(() => {
      sending = false;
      if (retry) { retry = false; pump(); }
    });
  }
  subscribeDeviceSession(() => {
    const next = scope();
    if (binding && binding.key !== next?.key) void eraseScope(binding.key).catch(() => {});
    if (next && binding?.key !== next.key) void eraseOrphanScopes(next).catch(() => {});
    binding = next;
    pump();
  });
  window.addEventListener('online', pump);
  window.addEventListener(MONEY_OUTBOX_CHANGED, pump);
  document.addEventListener('visibilitychange', pump);
  if (binding) void eraseOrphanScopes(binding).catch(() => {});
  pump();
}
