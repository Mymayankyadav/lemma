import {lifeCallerArgs, lifeOutcome, lifeRpc, type LifeDatabase} from './life-gateway.ts';
import type {LifeCallResult, OAuthCaller} from './life-profile.ts';
import {isObject, uuid, type JsonObject} from './life-schema.ts';
import {isBrowserSafetyResult, isSecureFillStep, phoneBrowserArgs, resultForBrowserCommand, validDeviceCommand} from './browser-wire.ts';
import {browserApprovalFrame,verifyBrowserApproval} from './browser-approval.ts';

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

function browserCode(outcome: LifeCallResult): LifeCallResult {
  return {code:'code' in outcome ? outcome.code : 'refused'};
}

async function verifySafetyApprovals(db: LifeDatabase, owner: string, key: string, command: JsonObject,
  observed: JsonObject, signal: AbortSignal): Promise<boolean> {
  if (!isBrowserSafetyResult(observed,true)) return true;
  const authorities = new Map<string,JsonObject>();
  const steps = isObject(command.args) && Array.isArray(command.args.steps) ? command.args.steps : [];
  for (const marker of observed.payload.audit ?? []) {
    if (marker.event !== 'approved_with_passkey' || !marker.approval) continue;
    const proof = marker.approval;
    const frame = browserApprovalFrame(proof,marker.origin,steps[marker.step_index],observed.completed_at,marker.performed_at);
    if (!frame) return false;
    let authority = authorities.get(proof.enrollment_id);
    if (!authority) {
      authority = await lifeRpc(db,'life_browser_approval_authority',{
        p_owner:owner,p_request_key:key,p_enrollment:proof.enrollment_id,
      },signal);
      authorities.set(proof.enrollment_id,authority);
    }
    if (!await verifyBrowserApproval(proof,frame,authority)) return false;
  }
  return true;
}

/** Durable owner audit at signed-result ingestion (life-device-edge). The A5 envelope is already
 * verified and stored; this checks every per-use approval signature, then asks SQL to journal the
 * stored result's owner events. Returns false only when the journal write itself failed (retryable). */
export async function recordSafetyAudit(db: LifeDatabase, owner: string, authSession: string, command: unknown,
  observed: unknown, signal: AbortSignal): Promise<boolean> {
  if (!isObject(command) || command.kind !== 'act' || typeof command.correlation_id !== 'string' ||
      !uuid.test(command.correlation_id) || !resultForBrowserCommand(command,observed) ||
      !isObject(observed.payload) || !Array.isArray(observed.payload.audit) || observed.payload.audit.length === 0) return true;
  // An unverifiable proof is never journalled. The stored result stays unreleasable: the relay
  // and life_browser_release check the same proofs before chat sees anything.
  const verified = await verifySafetyApprovals(db,owner,command.correlation_id,command,observed,signal).catch(() => undefined);
  // A transient key lookup failure must not drop the event: report it so the phone resends.
  if (verified === undefined) return false;
  if (!verified) return true;
  const request = db.rpc('life_browser_record_safety',{p_owner:owner,p_auth_session:authSession,p_command:command.command_id});
  const {error} = await (request.abortSignal?.(signal) ?? request);
  return !error;
}

function safetyReceipt(command: JsonObject, wire: unknown): {payload:{results:{step_index:number;outcome:string}[]}} | null {
  if (!resultForBrowserCommand(command,wire)) return null;
  if (isBrowserSafetyResult(wire,true)) return wire;
  const steps = isObject(command.args) ? command.args.steps : undefined;
  if (!Array.isArray(steps) || !steps.some(isSecureFillStep) || !isObject(wire.payload) || !Array.isArray(wire.payload.results)) return null;
  // The v1 envelope and its indexed prefix were already validated above. Its
  // final step status need not equal the outer interruption, so do not reinterpret
  // it as v2. Project only the same value-free fields from either receipt format.
  return {payload:{results:wire.payload.results.map(step => ({step_index:step.step_index,outcome:step.outcome}))}};
}

function releaseSafetyResult(outcome: LifeCallResult, command: JsonObject, observed: JsonObject): LifeCallResult {
  const receipt = safetyReceipt(command,observed);
  if (!receipt) return browserCode(outcome);
  const release = 'value' in outcome ? outcome.value : outcome.details;
  const releasedStatus = 'value' in outcome ? outcome.value.status : outcome.code;
  if (!release || release.session !== command.session_id || releasedStatus !== observed.outcome) return browserCode(outcome);
  const released = safetyReceipt(command,{...observed,payload:release.payload});
  if (!released) return browserCode(outcome);
  const {results} = receipt.payload;
  if (results.length !== released.payload.results.length || results.some((step,index) =>
    step.outcome !== released.payload.results[index].outcome)) return browserCode(outcome);
  const details = {session:command.session_id,payload:{kind:'steps',results:results.map(({step_index,outcome}) => ({step_index,outcome}))},
    untrusted:true};
  return 'value' in outcome ? {value:{status:'done',...details}} : {code:outcome.code,details};
}

export async function relayBrowser(db: LifeDatabase, caller: OAuthCaller, key: string, tool: 'browser_read' | 'browser_act',
  args: JsonObject, signal: AbortSignal, clock?: RelayTiming, notify?: NotifyLifeAccess): Promise<LifeCallResult> {
  const op = tool === 'browser_act' ? 'act' : String(args.op);
  const phoneArgs = phoneBrowserArgs(op,args);
  const requestedSteps = phoneArgs?.steps;
  const secure = Array.isArray(requestedSteps) && requestedSteps.some(isSecureFillStep);
  const requestedSession = typeof args.session === 'string' ? args.session.toLowerCase() : null;
  const wait = op === 'next' && typeof args.waitSec === 'number' ? args.waitSec * 1000 : op === 'next' ? 25_000 : 20_000;
  const rpc = {...lifeCallerArgs(caller),p_request_key:key};
  try {
    const begin = await lifeRpc(db,'life_browser_begin',{...rpc,p_tool:tool,p_op:op,
      p_session:requestedSession,p_args:phoneArgs,p_wait_ms:wait},signal);
    if (begin.code === 'waiting_for_owner' && typeof begin.requestId === 'string' && uuid.test(begin.requestId)) {
      await notify?.(caller.owner,begin.requestId,signal).catch(() => {});
    }
    if (!isObject(begin.command)) return secure ? browserCode(lifeOutcome(begin)) : lifeOutcome(begin);
    const command = begin.command;
    const queuedSteps = isObject(command.args) ? command.args.steps : undefined;
    if (!validDeviceCommand(command) || (secure && (command.kind !== 'act' || command.session_id !== requestedSession ||
        command.correlation_id !== key || !Array.isArray(queuedSteps) || queuedSteps.length !== requestedSteps.length ||
        requestedSteps.some((step,index) => isSecureFillStep(step) &&
          (!isSecureFillStep(queuedSteps[index]) || queuedSteps[index].fill_kind !== step.fill_kind))))) {
      const refused = lifeOutcome(await lifeRpc(db,'life_browser_release',{...rpc,p_completed_at:null,p_valid:false},signal));
      return secure ? browserCode(refused) : refused;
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
    const observed = result?.state === 'result' ? result.result : undefined;
    const verified = resultForBrowserCommand(command,observed) &&
      await verifySafetyApprovals(db,caller.owner,key,command,observed,signal);
    const final = await lifeRpc(db,'life_browser_release',{...rpc,
      p_completed_at:verified ? observed.completed_at : null,
      p_valid:result === undefined || result.state === 'closed' || verified,
    },signal);
    const outcome = lifeOutcome(final);
    if (verified && (secure || isBrowserSafetyResult(observed))) return releaseSafetyResult(outcome,command,observed);
    if (secure || (tool === 'browser_act' && !verified)) return browserCode(outcome);
    return 'value' in outcome ? {value:{...outcome.value,untrusted:true}} : outcome;
  } catch (error) {
    // A disconnect or RPC transport error can happen after the enqueue commits.
    // Resolve that receipt with its original key and with no releasable result.
    await lifeRpc(db,'life_browser_release',{...rpc,p_completed_at:null,p_valid:true},AbortSignal.timeout(3_000)).catch(() => {});
    throw error;
  }
}
