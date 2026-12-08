import {shiftDay} from '../../features/calendar/model';
import {exampleActivity} from '../life/feed';
import {getDemoProfile} from '../mode';
import type {MoneySnapshot} from '../money/contract';
import type {TodayNeedsYou} from '../types';

const approvalId = 'demo-today-approval';
const driveId = 'demo-today-drive';
type State = {denied: boolean; stopped: boolean; paid: string[]};
const fallback = new Map<string, State>();
const visibleBills = new Map<string, Set<string>>();
const stateKey = () => 'lemma.demo.today-needs-you.' + getDemoProfile();

function readState(key: string): State {
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) ?? 'null') as State | null;
    if (stored && typeof stored.denied === 'boolean' && typeof stored.stopped === 'boolean' &&
        Array.isArray(stored.paid) && stored.paid.every(id => typeof id === 'string')) return stored;
  } catch { /* This tab can keep the example in memory. */ }
  return fallback.get(key) ?? {denied: false, stopped: false, paid: []};
}

export function demoTodayNeedsYou(life: boolean, money: MoneySnapshot | undefined, firstUse: boolean, now: Date): TodayNeedsYou {
  const key = stateKey();
  const state = readState(key);
  const showLife = life && !firstUse;
  const expiresAt = new Date(now.getTime() + 15 * 60_000).toISOString();
  const billDay = money?.asOf.slice(0, 10);
  const lastBillDay = billDay && shiftDay(billDay, 3);
  const bills = money && billDay && lastBillDay && !firstUse && !money.settings.hideOnToday ? money.obligations.filter(bill =>
    bill.kind !== 'income' && bill.status === 'scheduled' && bill.dueOn >= billDay && bill.dueOn <= lastBillDay &&
    !state.paid.includes(bill.id)).map(({id, label, dueOn, amountMinor, version}) => ({id, label, dueOn, amountMinor, version})) : [];
  visibleBills.set(key, new Set(bills.map(bill => bill.id)));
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

type DemoAction = 'deny' | 'undo-deny' | 'stop' | 'mark-paid' | 'undo-mark-paid';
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
  } else if (action === 'mark-paid') {
    if (!visibleBills.get(key)?.has(id) || state.paid.includes(id)) return false;
    state.paid = [...state.paid, id];
  } else {
    if (!state.paid.includes(id)) return false;
    state.paid = state.paid.filter(paid => paid !== id);
  }
  fallback.set(key, state);
  try { sessionStorage.setItem(key, JSON.stringify(state)); } catch { /* Keep the in-memory example. */ }
  return true;
}
