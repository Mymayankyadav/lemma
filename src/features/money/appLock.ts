import { useSyncExternalStore } from 'react';
import { authGeneration, authOwner, authSignedOut, onAccountChange } from '../../data/authBoundary';
import { readDeviceSession } from '../../data/deviceSession';
import { getMode } from '../../data/mode';
import { isNative } from '../../platform/native';

const prefix = 'lemma.money.web-lock.v1.';
const deviceLockKey = 'lemma.money.device-lock';
const rounds = 300_000;
type PinVerifier = { salt: string; check: string; failures: number; retryAt: number };
const validPin = /^\d{6,12}$/;
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (value: string) => Uint8Array.from(atob(value), code => code.charCodeAt(0));

function storageKey() {
  if (authSignedOut()) return null;
  const owner = authOwner() ?? readDeviceSession()?.ownerId;
  return owner ? prefix + owner : null;
}
function read(key: string | null): PinVerifier | null {
  if (!key) return null;
  try {
    const record = JSON.parse(localStorage.getItem(key) ?? 'null');
    return record && typeof record.salt === 'string' && typeof record.check === 'string' &&
      fromBase64(record.salt).length === 16 && fromBase64(record.check).length === 32 ? record : null;
  } catch { return null; }
}
export const hasMoneyWebPin = () => read(storageKey()) !== null;
export function moneyDeviceLock(): boolean {
  try { return isNative() && localStorage.getItem(deviceLockKey) === 'on'; } catch { return false; }
}

const listeners = new Set<() => void>();
let unlocked: { generation: number; credential: string | null } | null = null;
let backgroundedAt: number | null = null;
let watching = false;
let engaged = false;
const publishLock = () => {
  const before = engaged;
  engaged = isMoneyLocked();
  for (const listener of listeners) listener();
  // Selections outside Money (OS-L94) drop their files when the lock engages.
  if (engaged && !before) window.dispatchEvent(new Event('lemma:locked'));
};
const lockCredential = () => getMode() !== 'live' ? null
  : isNative() ? moneyDeviceLock() ? 'device-lock' : null : read(storageKey())?.check ?? null;

function isMoneyLocked() {
  const credential = lockCredential();
  return credential !== null && (unlocked?.generation !== authGeneration() || unlocked?.credential !== credential);
}

function subscribeMoneyLock(listener: () => void) {
  if (!watching) {
    watching = true;
    onAccountChange(() => { unlocked = null; backgroundedAt = null; publishLock(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') { backgroundedAt ??= Date.now(); return; }
      if (backgroundedAt !== null && Date.now() - backgroundedAt >= 120_000) {
        unlocked = null;
        publishLock();
      }
      backgroundedAt = null;
    });
    window.addEventListener('storage', event => {
      if (event.key === deviceLockKey || event.key === storageKey() || event.key === null) publishLock();
    });
    engaged = isMoneyLocked();
  }
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useMoneyLocked() {
  return useSyncExternalStore(subscribeMoneyLock, isMoneyLocked, () => true);
}

function grantAccess() {
  unlocked = { generation: authGeneration(), credential: lockCredential() };
  publishLock();
}

export async function confirmMoneyAccess(confirm: () => Promise<boolean>): Promise<boolean> {
  const generation = authGeneration(), credential = lockCredential();
  if (credential === null || !await confirm() || generation !== authGeneration() || credential !== lockCredential()) return false;
  grantAccess();
  return true;
}

export async function setMoneyDeviceLock(enabled: boolean, confirm: () => Promise<void>): Promise<void> {
  const generation = authGeneration();
  await confirm();
  if (generation !== authGeneration() || getMode() !== 'live' || !isNative()) throw new Error('The signed-in account changed.');
  localStorage.setItem(deviceLockKey, enabled ? 'on' : 'off');
  grantAccess();
}

async function derive(pin: string, salt: Uint8Array<ArrayBuffer>) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, key, 256));
}
function pinBinding() {
  const key = storageKey(), generation = authGeneration();
  if (!key || !globalThis.crypto?.subtle) throw new Error('A signed-in secure browser is required');
  return { key, current: () => generation === authGeneration() && key === storageKey() };
}
async function checkPin(pin: string, key: string, isCurrent: () => boolean) {
  const saved = read(key);
  if (!saved || !validPin.test(pin) || !isCurrent() || Date.now() < saved.retryAt) return false;
  const actual = await derive(pin, fromBase64(saved.salt));
  const latest = read(key);
  if (!isCurrent() || latest?.check !== saved.check || Date.now() < latest.retryAt) return false;
  const expected = fromBase64(saved.check);
  const matches = actual.reduce((diff, byte, index) => diff | (byte ^ expected[index]), 0) === 0;
  const failures = matches ? 0 : Math.min(18, (Number.isSafeInteger(latest.failures) ? latest.failures : 0) + 1);
  const retryAt = failures < 5 ? 0 : Date.now() + Math.min(5 * 60_000, 1_000 * 2 ** (failures - 5));
  localStorage.setItem(key, JSON.stringify({ ...latest, failures, retryAt }));
  return matches;
}
export async function unlockMoneyWeb(pin: string): Promise<boolean> {
  const binding = pinBinding();
  return checkPin(pin, binding.key, binding.current);
}
export async function setMoneyWebPin(pin: string | null, previous?: string): Promise<boolean> {
  const { key, current } = pinBinding();
  if (pin !== null && !validPin.test(pin)) return false;
  const prior = read(key);
  if (prior && (!previous || !await checkPin(previous, key, current))) return false;
  if (!current()) return false;
  if (pin === null) { localStorage.removeItem(key); grantAccess(); return true; }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const check = await derive(pin, salt);
  if (!current() || (read(key)?.check ?? null) !== (prior?.check ?? null)) return false;
  localStorage.setItem(key, JSON.stringify({ salt: toBase64(salt), check: toBase64(check), failures: 0, retryAt: 0 }));
  grantAccess();
  return true;
}

// A delayed action or receipt may outlive the component that first showed it.
export {isMoneyLocked};
