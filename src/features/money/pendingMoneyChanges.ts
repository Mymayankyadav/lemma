import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { authGeneration, onAccountChange } from '../../data/authBoundary';
import { getDemoProfile, getMode } from '../../data/mode';
import { getMoneyApi } from '../../data/money';
import type { MoneyCommand } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { canQueueMoneyCommand, moneyOutboxBinding, queueMoneyCommand } from '../../data/money/outbox';
import { isFlagOn } from '../../flags';
import type { SnackbarMessage } from '../../ui/v8/Snackbar';

const prefix = 'lemma.money.pending-change.';
export const moneyUndoMs = 5_000;
// Keep live intents inside the existing owner-deletion boundary. The outbox's
// keys store is cleared, including every session, by permanent account deletion.
// Its entries store stays exclusive to the existing manual-entry replay path.
const database = 'lemma-money-outbox';
export type PendingMoneyChange = {
  id: string; scope: string; kind: 'review' | 'bill' | 'entry' | 'capture'; refs: string[];
  commands: MoneyCommand[]; deadline: number; message: string;
  delivery?: 'outbox';
  proposalSourceHash?: string;
  completedCommands?: number;
  status: 'waiting' | 'sending' | 'retry' | 'conflict';
};
type Key = { scope: string; key: CryptoKey };
type Sealed = { id: string; scope: string; iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer };
const journalVersion = Symbol('journalVersion');
const claimSeenAt = Symbol('claimSeenAt');
const stalledClaimMs = 30_000;
type JournalChange = PendingMoneyChange & { [journalVersion]?: string; [claimSeenAt]?: number };
class JournalChanged extends Error {
  constructor() { super('This Money change was updated in another tab.'); }
}
const changes = new Map<string, JournalChange>();
const appliedEntryDeletions = new Map<string, Set<string>>();
const completedReviewRefs = new Map<string, Set<string>>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
const loaded = new Map<string, Promise<void>>();
let moneyCache: QueryClient | undefined;
let revision = 0;
const emit = () => { revision++; listeners.forEach(listener => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => revision;

function publishMoneyChange() {
  // A journal send can settle after the Money page and its listener unmount.
  void moneyCache?.invalidateQueries({queryKey: ['money'], type: 'inactive', refetchType: 'none'});
  window.dispatchEvent(new Event('lemma:money-changed'));
}

onAccountChange(() => {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear(); changes.clear(); appliedEntryDeletions.clear(); completedReviewRefs.clear(); loaded.clear(); emit();
});

export function pendingMoneyScope() {
  if (!isFlagOn('v8Look')) return null;
  return getMode() === 'demo' ? `demo:${getDemoProfile()}` : moneyOutboxBinding();
}

function request<T>(value: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { value.onsuccess = () => resolve(value.result); value.onerror = () => reject(value.error); });
}
function completed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('Pending change was not saved'));
    transaction.onerror = () => reject(transaction.error);
  });
}
async function openDatabase() {
  const opening = indexedDB.open(database, 1);
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore('keys', { keyPath: 'scope' });
    opening.result.createObjectStore('entries', { keyPath: 'id' }).createIndex('scope', 'scope');
  };
  return request(opening);
}
const storageKey = (row: Pick<PendingMoneyChange, 'scope' | 'id'>) => `${row.scope}:pending:${row.id}`;

async function save(row: JournalChange, create = false) {
  const expected = row[journalVersion];
  if (row.scope.startsWith('demo:')) {
    const key = prefix + row.id;
    const existing = localStorage.getItem(key);
    if (existing !== (create ? null : expected)) throw new JournalChanged();
    const value = JSON.stringify(row);
    localStorage.setItem(key, value);
    row[journalVersion] = value;
    return;
  }
  const generation = authGeneration();
  const current = () => row.scope === pendingMoneyScope() && generation === authGeneration();
  const db = await openDatabase();
  try {
    if (!current()) throw new Error('Money account changed');
    let saved = await request<Key | undefined>(db.transaction('keys').objectStore('keys').get(row.scope));
    if (!saved && create) {
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      if (!current()) throw new Error('Money account changed');
      const store = db.transaction('keys', 'readwrite').objectStore('keys');
      const done = completed(store.transaction);
      // Match the outbox's serialized key creation, so neither path can replace
      // the other path's non-extractable encryption key in another tab.
      saved = await request<Key | undefined>(store.get(row.scope));
      if (!saved && current()) {
        saved = { scope: row.scope, key };
        store.add(saved);
      }
      await done;
    }
    if (!saved || !current()) throw new Error('Money account changed');
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const scope = storageKey(row);
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(scope) }, saved.key,
      new TextEncoder().encode(JSON.stringify(row)));
    if (!current()) throw new Error('Money account changed');
    const transaction = db.transaction('keys', 'readwrite');
    const done = completed(transaction);
    const store = transaction.objectStore('keys');
    const [keyStillPresent, existing] = await Promise.all([
      request<Key | undefined>(store.get(row.scope)), request<Sealed | undefined>(store.get(scope)),
    ]);
    const canSave = Boolean(keyStillPresent?.key) && current();
    // The encrypted record's IV serves as its version. A sender cannot overwrite
    // another tab's claim or recreate a record that Undo or owner deletion removed.
    const matches = create ? !existing : Boolean(existing && existing.iv.join(',') === expected);
    if (canSave && matches) store.put({ id: row.id, scope, iv, data } satisfies Sealed);
    await done;
    if (!canSave || !current()) throw new Error('Money account changed');
    if (!matches) throw new JournalChanged();
    row[journalVersion] = iv.join(',');
  } finally { db.close(); }
}
async function read(scope: string, id?: string): Promise<JournalChange[]> {
  if (scope.startsWith('demo:')) {
    const keys = id === undefined ? Object.keys(localStorage).filter(key => key.startsWith(prefix)) : [prefix + id];
    return keys.flatMap(key => {
      try {
        const value = localStorage.getItem(key);
        if (value === null) return [];
        const row = JSON.parse(value);
        return row.scope === scope ? [{...row, [journalVersion]: value}] : [];
      } catch { return []; }
    });
  }
  const db = await openDatabase();
  try {
    const store = db.transaction('keys').objectStore('keys');
    const range = id === undefined ? IDBKeyRange.bound(`${scope}:pending:`, `${scope}:pending:\uffff`) :
      IDBKeyRange.only(storageKey({scope, id}));
    const [key, rows] = await Promise.all([
      request<Key | undefined>(store.get(scope)),
      request<Sealed[]>(store.getAll(range)),
    ]);
    if (!key) return [];
    return await Promise.all(rows.map(async row => {
      const decoded = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({
        name: 'AES-GCM', iv: row.iv, additionalData: new TextEncoder().encode(row.scope),
      }, key.key, row.data))) as PendingMoneyChange;
      return {...decoded, [journalVersion]: row.iv.join(',')};
    }));
  } finally { db.close(); }
}
async function erase(row: JournalChange) {
  const expected = row[journalVersion];
  if (row.scope.startsWith('demo:')) {
    const key = prefix + row.id;
    if (localStorage.getItem(key) !== expected) return false;
    localStorage.removeItem(key);
    return true;
  }
  const generation = authGeneration();
  const db = await openDatabase();
  try {
    const transaction = db.transaction('keys', 'readwrite');
    const done = completed(transaction);
    const store = transaction.objectStore('keys');
    const key = storageKey(row);
    const existing = await request<Sealed | undefined>(store.get(key));
    const matches = existing && existing.iv.join(',') === expected &&
      row.scope === pendingMoneyScope() && generation === authGeneration();
    if (matches) store.delete(key);
    await done;
    return Boolean(matches);
  } finally { db.close(); }
}

function schedule(row: PendingMoneyChange, replayInterrupted = false) {
  if (timers.has(row.id) || row.status === 'conflict' || row.status === 'retry') return;
  const timer = setTimeout(() => { timers.delete(row.id); void sendPendingMoneyChange(row.id, replayInterrupted); }, Math.max(0, row.deadline - Date.now()));
  timers.set(row.id, timer);
}

function watchClaim(row: JournalChange) {
  if (timers.has(row.id)) return;
  const generation = authGeneration();
  const current = () => row.scope === pendingMoneyScope() && generation === authGeneration();
  // Another tab claimed this send. Read only its journal record until it settles.
  timers.set(row.id, setTimeout(() => {
    timers.delete(row.id);
    if (!current()) return;
    void observeLatest(row, generation).catch(() => {
      if (current() && changes.get(row.id) === row) watchClaim(row);
    });
  }, row.status === 'retry' ? 5_000 : 1_000));
}

function observeChange(id: string, saved: JournalChange | undefined) {
  const previous = changes.get(id);
  if (saved?.status === 'sending') {
    const now = Date.now();
    const seenAt = previous?.[journalVersion] === saved[journalVersion] ? previous?.[claimSeenAt] : undefined;
    saved[claimSeenAt] = seenAt ?? now;
    // The other tab may have closed after issuing its command. Offer a local
    // retry of the same operation after a stalled claim without modifying it.
    if (now - saved[claimSeenAt] >= stalledClaimMs) saved.status = 'retry';
  }
  if (saved) {
    changes.set(id, saved);
    if (saved.status === 'waiting') schedule(saved);
    if (saved[claimSeenAt] !== undefined) watchClaim(saved);
  } else changes.delete(id);
  if (previous?.[journalVersion] === saved?.[journalVersion] && previous?.status === saved?.status) return;
  emit();
  if (previous && (!saved || saved.status === 'conflict')) publishMoneyChange();
}

async function observeLatest(row: JournalChange, generation: number) {
  const version = changes.get(row.id)?.[journalVersion];
  const [saved] = await read(row.scope, row.id);
  if (row.scope === pendingMoneyScope() && generation === authGeneration() && changes.get(row.id)?.[journalVersion] === version)
    observeChange(row.id, saved);
}

export function recoverPendingMoneyChanges() {
  const scope = pendingMoneyScope();
  if (!scope) return Promise.resolve();
  const generation = authGeneration();
  const loadingKey = `${generation}:${scope}`;
  if (loaded.has(loadingKey)) return loaded.get(loadingKey)!;
  const loading = read(scope).then(rows => {
    if (scope !== pendingMoneyScope() || generation !== authGeneration()) return;
    for (const row of rows) {
      changes.set(row.id, row);
      // Replay the same operation after an interrupted response without reopening Undo.
      schedule(row, row.status === 'sending');
    }
    emit();
  }).catch(() => { loaded.delete(loadingKey); });
  loaded.set(loadingKey, loading);
  return loading;
}

export function usePendingMoneyChanges() {
  const client = useQueryClient();
  useSyncExternalStore(subscribe, snapshot, snapshot);
  const scope = pendingMoneyScope();
  useEffect(() => {
    if (scope) moneyCache = client;
    void recoverPendingMoneyChanges();
  }, [client, scope]);
  return [...changes.values()].filter(row => row.scope === scope);
}

export function useAppliedEntryDeletions(): ReadonlySet<string> | undefined {
  useSyncExternalStore(subscribe, snapshot, snapshot);
  const scope = pendingMoneyScope();
  return scope ? appliedEntryDeletions.get(scope) : undefined;
}

export function completedMoneyReviewRefs(): ReadonlySet<string> | undefined {
  const scope = pendingMoneyScope();
  return scope ? completedReviewRefs.get(scope) : undefined;
}

/** A terminal command is durably accepted on this device before its cancellable five-second window starts. */
export async function stageMoneyChange(input: Pick<PendingMoneyChange, 'commands' | 'kind' | 'refs' | 'message' | 'delivery' | 'proposalSourceHash'>) {
  const scope = pendingMoneyScope(), generation = authGeneration();
  if (!scope) throw new Error('Sign in to save this change');
  if (!input.commands.length || input.kind === 'capture' && input.delivery !== 'outbox' || input.delivery === 'outbox' &&
    (input.kind !== 'capture' || input.commands.length !== 1 || !input.commands.every(canQueueMoneyCommand)))
    throw new Error('This change cannot be saved offline');
  await recoverPendingMoneyChanges();
  if (scope !== pendingMoneyScope() || generation !== authGeneration()) throw new Error('Money account changed');
  if ([...changes.values()].some(row => row.scope === scope && row.refs.some(ref => input.refs.includes(ref))))
    throw new Error('This item already has a pending change');
  if ([...changes.values()].filter(row => row.scope === scope).length >= 20) throw new Error('Finish pending changes first');
  const row: JournalChange = { ...input, id: input.commands[0].operationId, scope, deadline: Date.now() + moneyUndoMs, status: 'waiting' };
  await save(row, true);
  if (scope !== pendingMoneyScope() || generation !== authGeneration()) throw new Error('Money account changed');
  changes.set(row.id, row);
  schedule(row);
  emit();
  return row;
}

export async function cancelPendingMoneyChange(id: string) {
  const row = changes.get(id), generation = authGeneration();
  if (!row || row.scope !== pendingMoneyScope() || row.status !== 'waiting' || Date.now() >= row.deadline) return false;
  const timer = timers.get(id);
  if (timer) clearTimeout(timer);
  timers.delete(id);
  try {
    if (!await erase(row)) { await observeLatest(row, generation); return false; }
  }
  catch (error) { schedule(row); throw error; }
  changes.delete(id);
  emit();
  return true;
}

export function announcePendingMoneyChange(row: PendingMoneyChange, show: (notice: SnackbarMessage) => () => boolean,
  message: string, current: () => boolean) {
  const remaining = Math.max(0, row.deadline - Date.now());
  const dismiss = show({message, durationMs: remaining, action: {label: 'Undo', onClick: () => {
    if (!current()) return;
    void cancelPendingMoneyChange(row.id).then(undone => {
      if (!undone && current()) show({message: 'The five-second Undo window has ended.'});
    }).catch(() => { if (current()) show({message: 'Could not undo this change. Try again.'}); });
  }}});
  // Snackbar accessibility pauses its visual timer on focus/hover. This action
  // has a real persisted deadline, so never leave an expired Undo actionable.
  setTimeout(dismiss, remaining);
}

export async function sendPendingMoneyChange(id: string, replayInterrupted = false) {
  let row = changes.get(id);
  const generation = authGeneration();
  if (!row || row.scope !== pendingMoneyScope() || row.status === 'conflict' || row.status === 'sending' && !replayInterrupted) return;
  if (Date.now() < row.deadline) { schedule(row, replayInterrupted); return; }
  const timer = timers.get(id);
  if (timer) clearTimeout(timer);
  timers.delete(id);
  const scope = row.scope, expected = row[journalVersion];
  const current = () => scope === pendingMoneyScope() && generation === authGeneration();
  try {
    const [saved] = await read(scope, id);
    if (!current()) return;
    if (!saved || saved[journalVersion] !== expected) { observeChange(id, saved); return; }
    row = {...saved, status: 'sending'};
    await save(row);
    if (!current()) return;
    changes.set(id, row);
    emit();
    const api = getMoneyApi();
    for (let index = row.completedCommands ?? 0; index < row.commands.length; index++) {
      const command = row.commands[index];
      if (!current()) return;
      if (row.proposalSourceHash && (index === 0 || command.resource === 'money_proposals' && command.operation === 'approve')) {
        const snapshot = await api.snapshot();
        if (!current()) return;
        const sourceHash = index === 0 ? snapshot.watermark : snapshot.proposals.find(value => value.id === command.target.id)?.snapshotHash;
        if (sourceHash !== row.proposalSourceHash) {
          row.status = 'conflict';
          await save(row);
          emit();
          publishMoneyChange();
          return;
        }
      }
      if (row.delivery === 'outbox') {
        // Only release an offline capture to automatic sync after Undo expires.
        // Cancelling during the window therefore never creates a ledger fact.
        await queueMoneyCommand(command);
        if (!current()) return;
      } else {
        const receipt = await api.command(command);
        if (!current()) return;
        if (receipt.status !== 'applied' && receipt.status !== 'replayed') {
          row.status = 'conflict';
          await save(row);
          emit();
          publishMoneyChange();
          return;
        }
      }
      row.completedCommands = index + 1;
      await save(row);
    }
    await erase(row);
    if (!current()) return;
    // Keep committed reversals out of cached ledger windows even if Entries
    // was unmounted when the Undo window expired.
    if (row.kind === 'entry') {
      const deleted = appliedEntryDeletions.get(row.scope) ?? new Set<string>();
      for (const command of row.commands) deleted.add(command.target.id);
      appliedEntryDeletions.set(row.scope, deleted);
    }
    if (row.kind === 'review') {
      // Keep reviewed versions out of the queue while its source reads refresh.
      // Dismissing a suggestion also dismisses its current duplicate ledger row for this visit.
      const completed = completedReviewRefs.get(row.scope) ?? new Set<string>();
      for (const ref of row.refs) completed.add(ref);
      while (completed.size > 500) completed.delete(completed.values().next().value!);
      completedReviewRefs.set(row.scope, completed);
    }
    changes.delete(id);
    emit();
    publishMoneyChange();
  } catch (error) {
    if (current()) {
      if (error instanceof JournalChanged) { await observeLatest(row, generation).catch(() => undefined); return; }
      row = {...row, status: 'retry'};
      try { await save(row); }
      catch (retryError) {
        if (retryError instanceof JournalChanged) { await observeLatest(row, generation).catch(() => undefined); return; }
      }
      if (!current()) return;
      changes.set(id, row);
      emit();
    }
  }
}

/** A resolved original must never cause the user's edited values to disappear.
 * Transient failures replay the same operation. Definitive failures retain an
 * editable draft, or the server's pending replacement, for an explicit retry. */
export function pendingMoneyEdit(row: PendingMoneyChange) {
  const command = row.commands[row.completedCommands ?? 0];
  if (row.kind !== 'review' || row.status !== 'conflict' || !row.completedCommands || !command ||
    command.resource === 'money_proposals' && command.operation !== 'create') return null;
  const source = command.resource === 'money_proposals' ? command.patch.payload : command.patch;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  return Object.fromEntries(Object.entries(source).filter(([key]) => !['expectedVersion', 'reconciliationId', 'seriesId'].includes(key)));
}

export function pendingReplacementId(row: PendingMoneyChange) {
  const command = row.commands[row.completedCommands ?? 0];
  return row.status === 'conflict' && (row.completedCommands ?? 0) >= 2 && command?.resource === 'money_proposals' &&
    command.operation === 'approve' ? command.target.id : null;
}

export async function retryPendingMoneyEdit(id: string, values: Record<string, unknown>) {
  const row = changes.get(id), generation = authGeneration();
  if (!row || row.scope !== pendingMoneyScope()) throw new Error('Money account changed');
  const original = pendingMoneyEdit(row);
  if (!original || Object.keys(values).some(key => !(key in original))) throw new Error('Review this change again');
  const index = row.completedCommands!, command = row.commands[index];
  const target = command.operation === 'create' ? crypto.randomUUID() : command.target.id;
  const patch = command.resource === 'money_proposals'
    ? {...command.patch, payload: {...command.patch.payload as Record<string, unknown>, ...values}} : {...command.patch, ...values};
  const next: PendingMoneyChange = {...row, commands: [...row.commands.slice(0, index),
    makeMoneyCommand(command.resource, command.operation, patch, target, command.expectedVersion),
    ...row.commands.slice(index + 1).map(value => makeMoneyCommand(value.resource, value.operation, value.patch,
      value.target.id === command.target.id ? target : value.target.id, value.expectedVersion))], status: 'waiting', deadline: Date.now()};
  await save(next);
  if (row.scope !== pendingMoneyScope() || generation !== authGeneration()) throw new Error('Money account changed');
  changes.set(id, next);
  schedule(next);
  emit();
}

/** A definitive conflict leaves the original item visible for a fresh review. */
export async function dismissPendingMoneyConflict(id: string) {
  const row = changes.get(id), generation = authGeneration();
  if (!row || row.scope !== pendingMoneyScope() || row.status !== 'conflict' || pendingMoneyEdit(row)) return;
  if (!await erase(row)) { await observeLatest(row, generation); return; }
  changes.delete(id);
  emit();
}
