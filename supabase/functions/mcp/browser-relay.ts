import {lifeCallerArgs, lifeOutcome, lifeRpc, type LifeDatabase} from './life-gateway.ts';
import type {LifeCallResult, OAuthCaller} from './life-profile.ts';
import {isObject, uuid, type JsonObject} from './life-schema.ts';
import {phoneBrowserArgs, resultForBrowserCommand, validDeviceCommand} from './browser-wire.ts';

export type RelayTiming = {now(): number; wait(ms: number, signal: AbortSignal): Promise<void>};
const timing: RelayTiming = {
  now: () => performance.now(),
  wait(ms, signal) {
    return new Promise((resolve,reject) => {
      if (signal.aborted) {reject(signal.reason);return;}
      const timer = setTimeout(() => {
        signal.removeEventListener('abort',abort);
        resolve();
      },ms);
      function abort() {clearTimeout(timer);reject(signal.reason);}
      signal.addEventListener('abort',abort,{once:true});
    });
  },
};

export async function waitForPhone<T>(poll: (signal: AbortSignal) => Promise<T | undefined>, milliseconds: number, signal: AbortSignal,
  clock: RelayTiming = timing): Promise<T | undefined> {
  const deadline = clock.now() + milliseconds;
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(),milliseconds);
  const observation = AbortSignal.any([signal,timeout.signal]);
  try {
    while (!observation.aborted && clock.now() < deadline) {
      const result = await poll(observation);
      const remaining = deadline - clock.now();
      if (observation.aborted || remaining <= 0) break;
      if (result !== undefined) return result;
      await clock.wait(Math.min(500,remaining),observation);
    }
  } catch (error) {
    signal.throwIfAborted();
    if (!timeout.signal.aborted) throw error;
  } finally {
    clearTimeout(timer);
  }
  signal.throwIfAborted();
  return undefined;
}

export type NotifyLifeAccess = (owner: string, request: string, signal: AbortSignal) => Promise<boolean>;

export async function requestLifeAccess(db: LifeDatabase, notify: NotifyLifeAccess, caller: OAuthCaller, key: string,
  args: JsonObject, signal: AbortSignal): Promise<LifeCallResult> {
  const response = lifeOutcome(await lifeRpc(db,'life_mcp_request_access',{
    ...lifeCallerArgs(caller),p_request_key:key,p_args:args,
  },signal));
  if ('value' in response && typeof response.value.requestId === 'string' && uuid.test(response.value.requestId) &&
      response.value.status === 'pending') {
    // The request has committed. Re-requesting can retry push delivery without
    // creating a second approval or claiming that a phone has approved it.
    await notify(caller.owner,response.value.requestId,signal).catch(() => {});
  }
  return response;
}

export async function relayBrowser(db: LifeDatabase, caller: OAuthCaller, key: string, tool: 'browser_read' | 'browser_act',
  args: JsonObject, signal: AbortSignal, clock?: RelayTiming, notify?: NotifyLifeAccess): Promise<LifeCallResult> {
  const op = tool === 'browser_act' ? 'act' : String(args.op);
  const phoneArgs = phoneBrowserArgs(op,args);
  const wait = op === 'next' && typeof args.waitSec === 'number' ? args.waitSec * 1000 : op === 'next' ? 25_000 : 20_000;
  const rpc = {...lifeCallerArgs(caller),p_request_key:key};
  try {
    const begin = await lifeRpc(db,'life_browser_begin',{...rpc,p_tool:tool,p_op:op,
      p_session:args.session ?? null,p_args:phoneArgs,p_wait_ms:wait},signal);
    if (begin.code === 'waiting_for_owner' && typeof begin.requestId === 'string' && uuid.test(begin.requestId)) {
      await notify?.(caller.owner,begin.requestId,signal).catch(() => {});
    }
    if (!isObject(begin.command)) return lifeOutcome(begin);
    const command = begin.command;
    if (!validDeviceCommand(command)) {
      return lifeOutcome(await lifeRpc(db,'life_browser_release',{...rpc,p_completed_at:null,p_valid:false},signal));
    }
    const poll = async (observation: AbortSignal) => {
      const next = await lifeRpc(db,'life_browser_poll',{p_owner:caller.owner,p_request_key:key},observation);
      return next.state === 'pending' ? undefined : next;
    };
    let result = await waitForPhone(poll,wait,signal,clock);
    if (result === undefined) {
      // Sample the committed queue once at cutoff. The phone's command deadline
      // is fixed in SQL, so this read does not extend the window to submit work.
      const cutoffRead = AbortSignal.timeout(500);
      result = await poll(AbortSignal.any([signal,cutoffRead])).catch(error => {
        signal.throwIfAborted();
        if (!cutoffRead.aborted) throw error;
        return undefined;
      });
    }
    const observed = result?.result;
    const verified = resultForBrowserCommand(command,observed);
    const final = await lifeRpc(db,'life_browser_release',{...rpc,
      p_completed_at:verified ? observed.completed_at : null,
      p_valid:result === undefined || result.state === 'closed' || verified,
    },signal);
    const outcome = lifeOutcome(final);
    return 'value' in outcome ? {value:{...outcome.value,untrusted:true}} : outcome;
  } catch (error) {
    // A disconnect or RPC transport error can happen after the enqueue commits.
    // Resolve that receipt with its original key and with no releasable result.
    await lifeRpc(db,'life_browser_release',{...rpc,p_completed_at:null,p_valid:true},AbortSignal.timeout(3_000)).catch(() => {});
    throw error;
  }
}
