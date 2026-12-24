import {done, type DoneCard} from '../../../app/line/doneCard';
import {applyLifeRowAction} from '../../../data/life/rowActions';
import {getMode} from '../../../data/mode';
import {getStudyApi} from '../../../data/study';
import type {CalendarBlockRecord} from '../../../data/study/contract';
import {getTaskApi} from '../../../data/tasks';
import type {TaskRecord} from '../../../data/tasks/contract';
import {markTodayBillPaid, todayActionScope} from '../v7/todayNeedsYouActions';
import type {TodayBill} from '../v7/todayNeedsYouModel';
import type {DayItem, DayThings, Thing} from './dayThings';

export type DayActions = {
  go: (href: string) => void;
  start: (thing: Thing) => void;
  tick: (thing: Thing) => void;
  keep: () => void;
  retry: () => void;
  defer?: (item: Thing, tomorrow: boolean) => void;
  move?: (items: readonly Thing[]) => void;
  old?: (action: 'look'|'clear'|'dismiss') => void;
  thought?: (item: DayItem, tomorrow: boolean) => void;
  reopen?: () => void;
  yesterday?: (bring: boolean) => void;
  resolve?: (here: boolean) => void;
  stop?: () => void;
  toggle?: () => void;
};
export type Undo = () => Promise<void>;
export type DayRecords = {
  tasks: readonly TaskRecord[];
  blocks: readonly CalendarBlockRecord[];
  bills: readonly TodayBill[];
};

export async function startBlock(day: string, zone: string, block: CalendarBlockRecord) {
  const plan = await import('../V6TodayPlan');
  const latest = await plan.readTodayPlan(day, zone);
  if (latest.plan?.status === 'committed' && latest.items.some(item => item.disposition === 'placed' && item.blockId === block.id)) {
    return (await plan.startVerifiedPlannedBlock(day, zone, latest.plan, block)).record;
  }
  const study = getStudyApi();
  if (await study.activeStudyEntry()) throw Error('Finish or resume your active focus session first.');
  const fresh = latest.blocks.find(item => item.id === block.id);
  if (!fresh || fresh.status !== 'planned' || fresh.version !== block.version) throw Error('This block changed. Refresh Today.');
  return (await study.startStudyEntry({source: 'timer', intent: fresh.title, calendarBlockId: fresh.id,
    subjectId: fresh.subjectId ?? null, projectId: fresh.projectId ?? null,
    checkpointId: fresh.checkpointId ?? null, sessionId: fresh.sessionId ?? null})).record;
}

export async function writeTick(item: Thing, records: DayRecords): Promise<Undo> {
  const id = item.id ?? item.key;
  const finished = item.state !== 'done';
  const task = item.kind === 'task' && records.tasks.find(value => value.id === id);
  if (task) {
    const api = getTaskApi();
    const {record} = await api.updateTask(id, task.version, {status: finished ? 'completed' : 'backlog'});
    return async () => { await api.updateTask(id, record.version, {status: task.status}); };
  }
  const block = item.kind === 'block' && records.blocks.find(value => value.id === id);
  if (block) {
    const api = getStudyApi();
    const {record} = await api.updateCalendarBlock(id, block.version, {status: finished ? 'done' : 'planned'});
    return async () => { await api.updateCalendarBlock(id, record.version, {status: block.status}); };
  }
  const bill = item.kind === 'bill' && records.bills.find(value => value.id === id);
  if (bill && finished) return markTodayBillPaid(bill);
  if ((item.kind === 'parcel' || item.kind === 'mail') && finished) {
    return (await applyLifeRowAction(getMode() === 'demo', {kind: item.kind === 'parcel' ? 'activity' : 'mail', id}, {type:'done'})).undo;
  }
  throw Error('This changed on another device.');
}

export type TickPort = {
  read: () => DayThings;
  open: (href: string) => void;
  refresh: () => void;
  set: (item: Thing, complete: boolean) => void;
  hold?: (item: Thing, index: number) => () => void;
  write: (item: Thing) => Promise<Undo>;
  announce?: (card: DoneCard) => void;
};

/** One in-flight change per row. A captured Undo uses the post-write version. */
export function makeTicks(port: TickPort) {
  const pending = new Set<string>();
  const announce = port.announce ?? done;
  const fail = () => {
    port.refresh();
    announce({title:'This changed on another device.',fault:true});
  };
  async function untick(item: Thing, reverse: Undo) {
    if (pending.has(item.key)) return;
    pending.add(item.key);
    const current = todayActionScope();
    try {
      await reverse();
      if (current()) {
        port.set(item, item.state === 'done');
        port.refresh();
      }
    } catch { if (current()) fail(); }
    finally { pending.delete(item.key); }
  }
  async function tick(item: Thing) {
    if (!item.tick) return port.open(item.open);
    if (pending.has(item.key)) return;
    const current = todayActionScope();
    pending.add(item.key);
    try {
      const reverse = await port.write(item);
      if (!current()) return;
      const day = port.read();
      const complete = item.state !== 'done';
      const release = port.hold?.(item,day.things.findIndex(t=>t.key === item.key));
      port.set(item, complete);
      port.refresh();
      announce({title:item.title + (complete ? ', done' : ', open again'),
        detail:(day.done + (complete ? 1 : -1)) + ' of ' + day.total + ' today',
        onGone:release, onUndo:() => { release?.(); if (current()) void untick(item, reverse); }});
    } catch { if (current()) fail(); }
    finally { pending.delete(item.key); }
  }
  return {tick, untick};
}
