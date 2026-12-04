import { authGeneration, authOwner } from '../data/authBoundary';
import { getMoneyOwnerSession, moneySessionKey } from '../data/money/session';
import { getMode } from '../data/mode';
import { isFlagOn } from '../flags';
import type { NativeMoneyIntakeSource, NativeMoneyIntakeStatus } from './bridge';
import { platformPort } from './port';
import { isNative } from './native';

export const MONEY_CHANGED = 'lemma:money-changed';
export const MONEY_INTAKE_CHANGED = 'lemma:money-intake-changed';
function requirePhone() {
  if (!isFlagOn('money') || !isNative()) throw new Error('This option is available in the Android app.');
  const ownerId = authOwner(), sessionKey = moneySessionKey();
  if (getMode() !== 'live' || !ownerId || !sessionKey) throw new Error('Sign in before enabling Money intake.');
  return { ownerId, current: () => sessionKey === moneySessionKey() && getMode() === 'live' };
}
export async function moneyIntakeStatus(): Promise<NativeMoneyIntakeStatus & { available: boolean }> {
  if (!isNative() || !isFlagOn('money')) return {
    available: false, smsPermission: 'prompt', notificationAccess: false, smsEnabled: false, notificationsEnabled: false,
    pending: 0, overflow: false, storageError: false, expired: false, signOutLoss: false, consentLoss: false, reconciliationId: null,
  };
  const binding = requirePhone();
  const native = await platformPort.native();
  if (!binding.current()) throw new Error('The signed-in account changed.');
  const status = await native.moneyIntakeStatus({ ownerId: binding.ownerId });
  if (!binding.current()) throw new Error('The signed-in account changed.');
  return { ...status, available: true };
}

let intakeRevision = 0;
let changingIntake = false;
export async function setMoneyIntake(source: NativeMoneyIntakeSource, enabled: boolean): Promise<void> {
  const binding = requirePhone();
  const revision = ++intakeRevision;
  changingIntake = true;
  try {
    const native = await platformPort.native();
    if (!binding.current() || revision !== intakeRevision) throw new Error('The signed-in account or intake choice changed.');
    await native.moneyIntakeSet({ source, enabled, ownerId: binding.ownerId });
    if (!binding.current() || revision !== intakeRevision) return;
    if (source === 'notification' && enabled) {
      const status = await native.moneyIntakeStatus({ ownerId: binding.ownerId });
      if (!status.notificationAccess && binding.current() && revision === intakeRevision) await native.openMoneyNotificationSettings();
    }
  } finally {
    if (revision === intakeRevision) changingIntake = false;
  }
  if (binding.current() && revision === intakeRevision) await drainMoneyIntake();
}
export async function backfillMoneyIntake(days = 90): Promise<{ pending: number | null }> {
  const binding = requirePhone();
  if (!Number.isInteger(days) || days < 1 || days > 90) throw new Error('Choose between 1 and 90 days.');
  const native = await platformPort.native();
  if (!binding.current()) throw new Error('The signed-in account changed.');
  const result = await native.moneyIntakeBackfill({ days, ownerId: binding.ownerId });
  if (!binding.current()) throw new Error('The signed-in account changed.');
  await drainMoneyIntake();
  return result;
}

export async function reconcileMoneyIntake(reconciliationId: string): Promise<void> {
  const binding = requirePhone(), native = await platformPort.native();
  if (!binding.current()) throw new Error('The signed-in account changed.');
  await native.moneyIntakeReconcile({ ownerId: binding.ownerId, reconciliationId });
  if (!binding.current()) throw new Error('The signed-in account changed.');
  window.dispatchEvent(new Event(MONEY_INTAKE_CHANGED));
  await drainMoneyIntake();
}

/** Remove the native alert data only after permanent account deletion succeeds. */
export async function removeDeletedOwnerMoneyIntake(ownerId: string, generation: number): Promise<boolean> {
  if (!isNative()) return true;
  const current = () => ownerId === authOwner() && generation === authGeneration();
  if (!current()) return false;
  const native = await platformPort.native();
  if (!current()) return false;
  await native.moneyIntakeForgetDeletedOwner({ ownerId });
  return true;
}

let drainInFlight: Promise<void> | null = null;
let drainRequested = false;
const canDrain = () => isNative() && isFlagOn('money') && getMode() === 'live' && Boolean(authOwner()) && !changingIntake;

async function drainPendingMoney(): Promise<void> {
  if (!canDrain()) return;
  const binding = requirePhone();
  const revision = intakeRevision;
  const current = () => binding.current() && revision === intakeRevision && canDrain();
  const native = await platformPort.native();
  for (let batch = 0; batch < 10 && current(); batch++) {
    const { ownerId, items } = await native.moneyIntakePending({ ownerId: binding.ownerId });
    if (!current() || ownerId !== binding.ownerId || !items.length) return;
    const session = await getMoneyOwnerSession();
    if (!current() || session.owner !== ownerId) return;
    session.assertCurrent();
    const bounded = items.slice(0, 50);
    const {data,error} = await session.client.rpc('money_ingest_alerts', {p:{ownerId,items:bounded}});
    if (!current() || error) return;
    const accepted = (data as { acceptedIds?: unknown })?.acceptedIds;
    const sent = new Set(bounded.map(item => item.id));
    const ids = Array.isArray(accepted) ? accepted.filter((id): id is string => typeof id === 'string' && sent.has(id)) : [];
    if (!ids.length) return;
    await native.moneyIntakeAck({ ownerId, ids });
    if (current()) window.dispatchEvent(new Event(MONEY_CHANGED));
  }
}

/** Coalesce foreground and receiver events while a verified owner upload is in progress. */
export function drainMoneyIntake(): Promise<void> {
  if (!canDrain()) return Promise.resolve();
  drainRequested = true;
  if (drainInFlight) return drainInFlight;
  drainInFlight = Promise.resolve().then(async () => {
    while (drainRequested && canDrain()) {
      drainRequested = false;
      try { await drainPendingMoney(); }
      catch { /* The encrypted batch remains queued for the next signal. */ }
    }
  }).finally(() => {
    drainInFlight = null;
    if (drainRequested && canDrain()) void drainMoneyIntake();
  });
  return drainInFlight;
}
export async function unlockMoney(): Promise<void> {
  const binding = requirePhone();
  const native = await platformPort.native();
  if (!binding.current()) throw new Error('The signed-in account changed.');
  const result = await native.moneyUnlock({ ownerId: binding.ownerId });
  if (!result.authenticated || !binding.current()) throw new Error('Device confirmation was cancelled or the account changed.');
}
/** Opens a reviewed L2 payment intent. The return value describes the app launch only. */
export async function openMoneyUpi(uri: string, options: { alreadyUnlocked?: boolean; expiresAt?: number } = {}): Promise<{ opened: boolean }> {
  const binding = requirePhone();
  if (!isFlagOn('moneyExecute')) throw new Error('Money handoffs are disabled.');
  if (!options.alreadyUnlocked) await unlockMoney();
  const native = await platformPort.native();
  if (!binding.current()) throw new Error('The signed-in account changed.');
  if (options.expiresAt !== undefined && !(Date.now() < options.expiresAt)) return { opened: false };
  return native.moneyOpenUpi({ url: uri, ownerId: binding.ownerId, expiresAt: options.expiresAt });
}
