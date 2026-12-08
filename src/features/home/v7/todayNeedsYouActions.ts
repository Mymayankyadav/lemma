import {authGeneration} from '../../../data/authBoundary';
import {getDemoProfile, getMode} from '../../../data/mode';
import {getMoneyApi, makeMoneyCommand} from '../../../data/money';
import {platformPort} from '../../../platform/port';
import {commandApplied} from '../../money/actions';
import {securityRpc} from '../../security/data';
import type {TodayApproval, TodayBill, TodayDrive} from './todayNeedsYouModel';

export function todayActionScope() {
  const generation = authGeneration(), mode = getMode(), profile = getDemoProfile();
  return () => generation === authGeneration() && getMode() === mode && (mode !== 'demo' || getDemoProfile() === profile);
}

async function changed(name: string, args: Record<string, unknown>) {
  if (await securityRpc<boolean>(name, args) !== true) throw new Error('The item has changed.');
}

export function canOpenTodayLocalBrowser() {
  return platformPort.life.supports('browserOpen');
}

/** Explicitly open this phone's generic Browser, without claiming a session. */
export async function openTodayLocalBrowser() {
  if (!canOpenTodayLocalBrowser()) return false;
  return (await platformPort.life.browserOpen({}).catch(() => ({ok: false}))).ok;
}

/** Automatic navigation requires evidence that this phone has the session. */
export async function openTodayBrowser(sessionId: string) {
  const current = todayActionScope();
  if (!canOpenTodayLocalBrowser() || !platformPort.life.supports('browserSessions')) return false;
  const result = await platformPort.life.browserSessions();
  // The installed bridge currently returns unsupported here and browserOpen
  // opens only a generic local Browser. Preserve the phone handoff when the
  // selected session cannot be verified; another enrolled phone may own it.
  if (!current() || !result.ok || !result.sessions.some(session => session.id === sessionId && session.state !== 'ended')) return false;
  return openTodayLocalBrowser();
}

export async function openTodayApproval(item: TodayApproval) {
  const current = todayActionScope();
  if (getMode() === 'live') await changed('today_needs_you_open_approval', {p_approval_id: item.id});
  return current() && openTodayBrowser(item.sessionId);
}

export async function denyTodayApproval(item: TodayApproval) {
  const current = todayActionScope();
  const demo = getMode() === 'demo';
  const operation = crypto.randomUUID();
  const decide = async (undo: boolean) => {
    if (!current()) throw new Error('The signed-in account changed.');
    if (demo) {
      const {changeDemoTodayNeedsYou} = await import('../../../data/demo/todayNeedsYou');
      if (!current() || !changeDemoTodayNeedsYou(undo ? 'undo-deny' : 'deny', item.id)) throw new Error('The approval has changed.');
    } else {
      await changed('today_needs_you_approval', {p_approval_id: item.id, p_operation_id: operation, p_undo: undo});
    }
  };
  await decide(false);
  return () => decide(true);
}

export async function stopTodayDrive(item: TodayDrive) {
  if (getMode() === 'demo') {
    const current = todayActionScope();
    const {changeDemoTodayNeedsYou} = await import('../../../data/demo/todayNeedsYou');
    if (!current() || !changeDemoTodayNeedsYou('stop', item.id)) throw new Error('The Drive task has changed.');
  } else {
    await changed('today_needs_you_stop_drive', {p_session_id: item.id});
  }
}

export async function markTodayBillPaid(item: TodayBill) {
  const current = todayActionScope();
  if (getMode() === 'demo') {
    const {markDemoTodayBillPaid} = await import('../../../data/demo/todayMoney');
    if (!current()) throw new Error('The signed-in account changed.');
    return markDemoTodayBillPaid(getMoneyApi(), item, current);
  }
  const receipt = await getMoneyApi().command(makeMoneyCommand('money_obligations', 'mark_paid', {}, item.id, item.version));
  if (!commandApplied(receipt)) throw new Error('The bill has changed.');
  return async () => {
    if (!current()) throw new Error('The signed-in account changed.');
    await changed('today_needs_you_undo_bill', {p_bill_id: item.id, p_action_no: receipt.actionNo});
  };
}
