import {lines, type WrittenLine} from '../data/line/lines';
import {recentSession} from '../ui/v7/recentScope';
import {actions, type Part, type Reading} from './index';
import {includeRestChange} from './today';
import {rememberDemoChange} from './undoLast';
import {CONFIDENT} from './read';
import type {ActionContext, Check, Done, RunContext, Stop} from './types';

export interface Result {
  title: string;
  detail: string;
  undo: (() => Promise<void>) | null;
  change: (() => Promise<void>) | null;
  preflight?: () => Promise<void>;
  undoUntil?: number;
  open?: () => void;
  actionNo: number | null;
  id: string;
  found?: readonly unknown[];
}
export class ActionStopped extends Error {
  constructor(readonly why:Stop,readonly says:string) {
    // The displayable explanation can contain the title. Never put it in an error report.
    super('Line could not be applied.');
  }
}

const attempts = new WeakMap<Part,{id:string; owner:string; pending?:Promise<Result>}>();
function ready(part: Part) {
  if (!Object.hasOwn(actions,part.action) || part.choices.length || part.asks.length || !(part.sure >= CONFIDENT)) return false;
  const spec = actions[part.action];
  return spec.needs.every(n => {
    const value = Reflect.get(part.values,n.field);
    return value != null && value !== '';
  });
}
function sameTarget(parts: readonly Part[]) {
  const touched = new Set<string>();
  for (const part of parts) {
    const target = actions[part.action].touches(part.values as never);
    if (!target) continue;
    if (touched.has(target)) return true;
    touched.add(target);
  }
  return false;
}
export function mayEnter(reading: Reading): boolean {
  const {parts} = reading;
  return reading.source === 'typed' && !reading.rest.trim() && parts.length > 0 &&
    parts.every(part => {
      if (!ready(part) || part.action === 'timerStart' && part.values.timer ||
        part.action === 'undoLast' && !part.values.change?.onDevice ||
        part.action === 'taskEvery' && !!part.values.at) return false;
      const spec = actions[part.action];
      return spec.class === 'runs' || spec.class === 'one-yes' && spec.undo === 'tested';
    }) && !sameTarget(parts);
}

function checkPermission(part: Part, ctx: ActionContext) {
  if (part.action && Object.hasOwn(actions,part.action) && actions[part.action].area === 'money' && ctx.moneyLocked !== false) throw new ActionStopped('locked','Money is locked');
  if (!ready(part)) throw new ActionStopped('missing','Check this line first.');
  const spec = actions[part.action];
  if ((spec.class === 'own-yes' || part.action === 'timerStart' && part.values.timer) && !ctx.confirmed) throw new ActionStopped('not-allowed','Check this step first.');
  if (['taskRemove','blockRemove'].includes(part.action) && !ctx.deleteConfirmed) {
    throw new ActionStopped('not-allowed','Confirm deletion first.');
  }
}
async function perform(part: Part, ctx: RunContext): Promise<Result> {
  ctx.assertCurrent();
  checkPermission(part,ctx);
  const spec = actions[part.action];
  let done: Done;
  let check: Check = {ok:true};
  if (ctx.online === false && spec.offline !== 'works') {
    if (spec.offline !== 'waits' || !ctx.queue) throw new ActionStopped('offline','This needs a connection.');
    done = await ctx.queue(part,ctx.operationId);
  } else {
    // A Part is discriminated by the same key as this spec. Recheck required fields and the live version before writing.
    check = await spec.check(part.values as never,ctx);
    ctx.assertCurrent();
    if (!check.ok) throw new ActionStopped(check.why,check.says);
    checkPermission(part,ctx);
    done = await spec.run(part.values as never,ctx);
    ctx.assertCurrent();
    done = await includeRestChange(done,part,ctx);
  }
  ctx.assertCurrent();
  let forgetDemo:(()=>void)|undefined;
  let undone = false;
  let undoing: Promise<void> | undefined;
  const undo = done.undo ? async () => {
    ctx.assertCurrent();
    if (spec.area === 'money' && ctx.moneyLocked !== false) throw new ActionStopped('locked','Money is locked');
    if (undone) return;
    if (done.undoUntil !== undefined && Date.now() >= done.undoUntil) throw new ActionStopped('changed','Open this in Money.');
    await (undoing ??= (async () => {
      if (done.preflight) {
        await done.preflight();
        ctx.assertCurrent();
      }
      await done.undo!();
    })().catch(error => { undoing = undefined; throw error; }));
    undone = true;
    forgetDemo?.();
    ctx.assertCurrent();
  } : null;
  const open = done.open ? () => {
    ctx.assertCurrent();
    if (spec.area === 'money' && ctx.moneyLocked !== false) throw new ActionStopped('locked','Money is locked');
    done.open!();
  } : undefined;
  if (spec.leaves==='account') {
    forgetDemo=rememberDemoChange(part.action,done.message,ctx,undo,async()=>{
      ctx.assertCurrent();
      const fresh=await spec.check(part.values as never,ctx);
      ctx.assertCurrent();
      if(!fresh.ok) throw new ActionStopped(fresh.why,fresh.says);
      await spec.run(part.values as never,ctx);
      ctx.assertCurrent();
    });
  }
  return {title:done.message,detail:done.detail ?? check.note ?? '',undo,change:undo,open,preflight:done.preflight,undoUntil:done.undoUntil,
    actionNo:done.actionNo ?? null,id:ctx.operationId,found:done.found};
}

function once(part: Part, context: ActionContext): Promise<Result> {
  const owner = recentSession();
  const attempt = attempts.get(part) ?? {id:context.operationId ?? crypto.randomUUID(),owner};
  const assertCurrent = () => {
    if (recentSession() !== attempt.owner || context.current?.() === false) throw new ActionStopped('changed','Your account changed.');
  };
  assertCurrent();
  checkPermission(part,context);
  attempts.set(part,attempt);
  const live = {...context,operationId:attempt.id,assertCurrent,
    get moneyLocked() { return context.moneyLocked; }, get moneyHidden() { return context.moneyHidden; }};
  return attempt.pending ??= perform(part,live).catch(error => {
    // Keep the operation id across a lost reply. A retry uses the existing command receipt.
    delete attempt.pending;
    throw error;
  });
}

export interface LineResult {
  done: Result[];
  stopped: {index:number; error:unknown} | null;
  undo: (() => Promise<void>) | null;
  recorded: boolean;
}
export async function runAll(parts: readonly Part[], context: ActionContext): Promise<LineResult> {
  const done: Result[] = [], session = recentSession();
  const page = context.getLocation(), at = (context.now?.() ?? new Date()).getTime();
  const repeated = parts.every(ready) && sameTarget(parts);
  const disallowed = parts.length > 1 && parts.some(p => !ready(p) || actions[p.action].class === 'own-yes' || p.action === 'timerStart' && p.values.timer);
  if (disallowed || repeated && !context.confirmed) throw new ActionStopped('not-allowed','Check each step first.');
  let stopped: LineResult['stopped'] = null;
  for (const [index,part] of parts.entries()) {
    try {
      if (session !== recentSession()) throw new ActionStopped('changed','Your account changed.');
      const result = await once(part,parts.length > 1 ? {...context,operationId:undefined,
        get moneyLocked() { return context.moneyLocked; }, get moneyHidden() { return context.moneyHidden; }} : context);
      done.push(result);
    } catch (error) {
      stopped = {index,error};
      break;
    }
  }
  let recorded = false;
  const lineId = done[0]?.id;
  if (lineId && context.text && !context.private && session === recentSession() && !context.text.trimStart().startsWith('/')) {
    const entry: WrittenLine = {id:lineId,page,at,text:context.text,parts:done.map((result,i) => ({
      action:parts[i].action,title:result.title,detail:result.detail,actionNo:result.actionNo,undone:false,
    }))};
    // A device-storage error must never trigger the same command a second time.
    recorded = await lines.record(entry).then(list => list.some(row => row.id === entry.id),() => false);
  }
  done.forEach((result,index) => {
    if (!result.undo) return;
    const undo = result.undo;
    done[index] = {...result, undo:async () => {
      await undo();
      if (recorded) await lines.undone(lineId,index).catch(() => {});
    }};
    done[index].change = done[index].undo;
  });
  const undo = !repeated && done.length && done.every(item => !!item.undo) ? async () => {
    if (done.some(item => item.undoUntil !== undefined && Date.now() >= item.undoUntil)) {
      throw new ActionStopped('changed','Open this in Money.');
    }
    if (done.length>1) for (const result of done) await result.preflight?.();
    for (let i = done.length-1; i >= 0; --i) await done[i].undo!();
  } : null;
  return {done,stopped,undo,recorded};
}

export async function run(part: Part, context: ActionContext): Promise<Result> {
  const result = await runAll([part],context);
  if (result.stopped) throw result.stopped.error;
  return result.done[0];
}
