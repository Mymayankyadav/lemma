import {shiftDay, validDayKey} from '../../features/calendar/model';
import {exampleActivity} from '../life/feed';
import {getDemoProfile} from '../mode';
import type {MoneySnapshot} from '../money/contract';
import type {TodayNeedsYou} from '../types';

const approvalId = 'demo-today-approval';
const driveId = 'demo-today-drive';
type State = {denied: boolean; stopped: boolean; billDay?: string};
const fallback = new Map<string, State>();
const stateKey = () => 'lemma.demo.today-needs-you.' + getDemoProfile();

function readState(key: string): State {
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) ?? 'null') as State | null;
    if (stored && typeof stored.denied === 'boolean' && typeof stored.stopped === 'boolean') {
      return {denied: stored.denied, stopped: stored.stopped, ...(validDayKey(stored.billDay ?? null) ? {billDay: stored.billDay} : {})};
    }
    return {denied: false, stopped: false};
  } catch { /* This tab can keep the example in memory. */ }
  return fallback.get(key) ?? {denied: false, stopped: false};
}

function writeState(key: string, state: State) {
  fallback.set(key, state);
  try {sessionStorage.setItem(key, JSON.stringify(state));} catch { /* Keep the in-memory example. */ }
}

export function demoTodayNeedsYou(life: boolean, money: MoneySnapshot | undefined, firstUse: boolean, now: Date): TodayNeedsYou {
  const key = stateKey();
  const state = readState(key);
  const showLife = life && !firstUse;
  const expiresAt = new Date(now.getTime() + 15 * 60_000).toISOString();
  // Demo obligations use the persona's example day. A Money command updates
  // its asOf timestamp; that must not move the example past every due bill.
  if (!state.billDay && money && validDayKey(money.asOf.slice(0, 10))) {
    state.billDay = money.asOf.slice(0, 10);
    writeState(key, state);
  }
  const billDay = state.billDay;
  const lastBillDay = billDay && shiftDay(billDay, 3);
  const bills = money && billDay && lastBillDay && !firstUse && !money.settings.hideOnToday ? money.obligations.filter(bill =>
    bill.kind !== 'income' && bill.status === 'scheduled' && bill.dueOn >= billDay && bill.dueOn <= lastBillDay)
    .map(({id, label, dueOn, amountMinor, version}) => ({id, label, dueOn, amountMinor, version})) : [];
  return {
    approvals: showLife && !state.denied && !state.stopped ? [{id: approvalId, requestId: approvalId, sessionId: driveId,
      host: 'lemma-notes.example', request: 'Read-only access · Check the analysis notes', expiresAt}] : [],
    drive: showLife && !state.stopped ? [{id: driveId, task: 'Check the analysis reading list', expiresAt}] : [],
    bills, billDay,
    mailDeadlines: showLife ? exampleActivity(now).filter(item => item.kind === 'deadline').map(item => ({
      id: item.id, title: item.title, detail: item.summary, at: item.occurred_at, scheduleDate: null,
    })) : [],
    research: [], reading: null,
  };
}

type DemoAction = 'deny' | 'undo-deny' | 'stop';
export function changeDemoTodayNeedsYou(action: DemoAction, id: string): boolean {
  const key = stateKey();
  const state = readState(key);
  if (action === 'deny' || action === 'undo-deny') {
    const denied = action === 'deny';
    if (id !== approvalId || state.stopped || state.denied === denied) return false;
    state.denied = denied;
  } else if (action === 'stop') {
    if (id !== driveId || state.stopped) return false;
    state.stopped = true;
  }
  writeState(key, state);
  return true;
}
