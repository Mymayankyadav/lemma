import {liveClient} from '../live/client';
import {getDemoProfile} from '../mode';
import {hasPendingLifeCommand, lifeAccountGuard, runLifeCommand} from './lifeCommands';

export type LifeRowRef = {kind: 'activity' | 'mail'; id: string};
export type LifeRowAction =
  | {type: 'done'}
  | {type: 'dismiss'}
  | {type: 'snooze'; until: string};
export type LifeActionReceipt = {undo: () => Promise<void>};

type DemoDecision = {action: 'done' | 'dismiss' | 'snooze'; until?: string; operationId: string};
type DemoDecisions = Record<string, DemoDecision>;
const demoKey = () => 'lemma.demo.life-actions.' + getDemoProfile();
const rowKey = (row: LifeRowRef) => row.kind + ':' + row.id;

function readDecisions(key: string): DemoDecisions {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(key) ?? '{}') as DemoDecisions | null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeDecisions(key: string, decisions: DemoDecisions) {
  try {
    sessionStorage.setItem(key, JSON.stringify(decisions));
  } catch {
    throw new Error('This action could not be saved in this browser.');
  }
}

export function demoRowVisible(row: LifeRowRef, now: Date): boolean {
  const decision = readDecisions(demoKey())[rowKey(row)];
  return !decision || (decision.action === 'snooze' && Date.parse(decision.until ?? '') <= now.getTime());
}

export async function nextLifeSnooze(demo: boolean): Promise<string | null> {
  if (demo) {
    const now = Date.now();
    return Object.values(readDecisions(demoKey()))
      .flatMap(decision => decision.action === 'snooze' && decision.until && Date.parse(decision.until) > now ? [decision.until] : [])
      .sort()[0] ?? null;
  }
  const {data, error} = await liveClient().from('life_next_snooze_v').select('snoozed_until').maybeSingle();
  if (error) throw new Error('Snoozed items could not be checked.');
  return data?.snoozed_until ?? null;
}

function applyDemo(row: LifeRowRef, action: DemoDecision): LifeActionReceipt {
  const key = demoKey(), target = rowKey(row);
  const decisions = readDecisions(key);
  const previous = decisions[target];
  writeDecisions(key, {...decisions, [target]: action});
  return {undo: async () => {
    if (demoKey() !== key) throw new Error('The current account changed.');
    const current = readDecisions(key);
    if (current[target]?.operationId !== action.operationId) throw new Error('This item changed after that action.');
    if (previous) current[target] = previous;
    else delete current[target];
    writeDecisions(key, current);
  }};
}

export async function applyLifeRowAction(demo: boolean, row: LifeRowRef, action: LifeRowAction): Promise<LifeActionReceipt> {
  let until: string | undefined;
  if (action.type === 'snooze') {
    const time = Date.parse(action.until);
    if (!Number.isFinite(time)) throw new Error('Choose a time in the future.');
    until = new Date(time).toISOString();
  }
  const fields = {kind: row.kind, id: row.id, action: action.type, ...(until && {until})};
  if (until && Date.parse(until) <= Date.now() && (demo || !hasPendingLifeCommand('life_triage_command', fields))) {
    throw new Error('Choose a time in the future.');
  }
  if (demo) return applyDemo(row, {action: action.type, until, operationId: crypto.randomUUID()});
  const verify = lifeAccountGuard();
  const {data, error} = await runLifeCommand('life_triage_command', fields, verify);
  if (error?.code === '22023' && action.type === 'snooze') throw new Error('Choose a future time before this item expires.');
  if (error || data?.status !== 'applied' || !Number.isSafeInteger(data.actionNo)) {
    throw new Error('This item could not be updated.');
  }
  return {undo: async () => {
    verify();
    const result = await liveClient().rpc('life_undo_triage', {p_action_no: data.actionNo});
    verify();
    if (result.error || result.data !== true) throw new Error('This action could not be undone.');
  }};
}
