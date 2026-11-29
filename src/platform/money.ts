import { authGeneration, authOwner } from '../data/authBoundary';
import { getMode } from '../data/mode';
import { isFlagOn } from '../flags';
import { lemmaNative, type NativeMoneyIntakeStatus } from './bridge';
import { isNative } from './native';

export const MONEY_CHANGED = 'lemma:money-changed';
function requirePhone() {
  if (!isFlagOn('money') || !isNative()) throw new Error('This option is available in the Android app.');
  if (getMode() !== 'live' || !authOwner()) throw new Error('Sign in before enabling Money intake.');
}
export async function moneyIntakeStatus(): Promise<NativeMoneyIntakeStatus & { available: boolean }> {
  if (!isNative() || !isFlagOn('money')) return { available: false, smsPermission: 'prompt', notificationAccess: false, smsEnabled: false, notificationsEnabled: false, pending: 0 };
  return { ...await (await lemmaNative()).moneyIntakeStatus(), available: true };
}
export async function setMoneyIntake(options: { sms: boolean; notifications: boolean }): Promise<void> {
  requirePhone();
  const ownerId = authOwner()!, generation = authGeneration(), native = await lemmaNative();
  if (generation !== authGeneration()) throw new Error('The signed-in account changed.');
  await native.moneyIntakeSet({ ...options, ownerId });
  if (generation !== authGeneration()) return;
  if (options.notifications && !(await native.moneyIntakeStatus()).notificationAccess) await native.openMoneyNotificationSettings();
  await drainMoneyIntake();
}
export async function backfillMoneyIntake(days = 90): Promise<{ pending: number }> {
  requirePhone();
  if (!Number.isInteger(days) || days < 1 || days > 90) throw new Error('Choose between 1 and 90 days.');
  const result = await (await lemmaNative()).moneyIntakeBackfill({ days });
  await drainMoneyIntake();
  return result;
}

let draining = false;
/** Only structured device observations leave the phone; an accepted alert is never a posted ledger entry. */
export async function drainMoneyIntake(): Promise<void> {
  if (draining || !isNative() || !isFlagOn('money') || getMode() !== 'live' || !authOwner()) return;
  draining = true;
  const generation = authGeneration(), owner = authOwner();
  const current = () => generation === authGeneration() && owner === authOwner() && getMode() === 'live';
  try {
    const native = await lemmaNative(), db = (await import('../data/live/client')).liveClient();
    for (let batch = 0; batch < 10 && current(); batch++) {
      const { ownerId, items } = await native.moneyIntakePending();
      if (!current() || ownerId !== owner || !items.length) return;
      const { data: { session } } = await db.auth.getSession();
      if (!current() || session?.user.id !== owner) return;
      const { data, error } = await db.rpc('money_ingest_alerts', { p: { items: items.slice(0, 50) } });
      if (error || !current()) return;
      const accepted = (data as { acceptedIds?: unknown })?.acceptedIds;
      const sent = new Set(items.map(item => item.id));
      const ids = Array.isArray(accepted) ? accepted.filter((id): id is string => typeof id === 'string' && sent.has(id)) : [];
      if (!ids.length || !current()) return;
      await native.moneyIntakeAck({ ownerId, ids });
      if (current()) window.dispatchEvent(new Event(MONEY_CHANGED));
    }
  } catch { /* Encrypted observations remain queued for the next foreground attempt. */ }
  finally { draining = false; }
}
export async function unlockMoney(): Promise<void> {
  requirePhone();
  const generation = authGeneration();
  const result = await (await lemmaNative()).moneyUnlock();
  if (!result.authenticated || generation !== authGeneration()) throw new Error('Device confirmation was cancelled or the account changed.');
}
/** Opens a reviewed L2 payment intent. The return value never means that a payment succeeded. */
export async function openMoneyUpi(uri: string): Promise<{ opened: boolean }> {
  requirePhone();
  if (!isFlagOn('moneyExecute')) throw new Error('Money handoffs are disabled.');
  await unlockMoney();
  return (await lemmaNative()).moneyOpenUpi({ url: uri });
}
