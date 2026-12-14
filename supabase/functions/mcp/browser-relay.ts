import {lifeCallerArgs, lifeOutcome, lifeRpc, type LifeDatabase} from './life-gateway.ts';
import type {LifeCallResult, OAuthCaller} from './life-profile.ts';
import {isObject, uuid, type JsonObject} from './life-schema.ts';
import {projectMediaInfo} from './browser-cobrowse-wire.ts';
import {isBrowserOwnerStepProjection, isOwnerMessageProjection, isBrowserStepProjection, isSecureFillStep, isStoredBrowserSafetyResult, phoneBrowserArgs,
  storedResultForBrowserCommand, validDeviceCommand, validSiteAccessResult, validBrowserViewStep} from './browser-wire.ts';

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
  const requestRpc = args.kind === 'watch' || args.kind === 'drive' ? 'life_cobrowse_request_access' : 'life_mcp_request_access';
  const response = lifeOutcome(await lifeRpc(db,requestRpc,{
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

export async function requestBrowserSite(db: LifeDatabase, caller: OAuthCaller, key: string, args: JsonObject,
  signal: AbortSignal): Promise<LifeCallResult> {
  const {session,request_id,origin,level,reason} = args;
  const outcome = lifeOutcome(await lifeRpc(db,'life_site_access_request',{
    ...lifeCallerArgs(caller),p_request_key:key,p_session:session,p_request_id:request_id,p_args:{origin,level,reason},
  },signal));
  if ('value' in outcome && (outcome.value.request_id !== request_id || !validSiteAccessResult(outcome.value))) {
    throw new Error('Invalid site access receipt');
  }
  return outcome;
}

export async function readBrowserWithSiteAccess(db: LifeDatabase, caller: OAuthCaller, key: string, args: JsonObject,
  signal: AbortSignal, clock?: RelayTiming, notify?: NotifyLifeAccess): Promise<LifeCallResult> {
  const browser = await relayBrowser(db,caller,key,'browser_read',args,signal,clock,notify);
  if (args.op === 'media_info' || typeof args.session !== 'string' ||
      (args.op === 'next' && 'value' in browser && isObject(browser.value.payload) && browser.value.payload.kind === 'owner_messages') ||
      ('code' in browser && (browser.code === 'denied' || browser.code === 'expired'))) return browser;
  const receipt = await lifeRpc(db,'life_site_access_answers',{
    ...lifeCallerArgs(caller),p_session:args.session,
  },signal).catch(() => null);
  signal.throwIfAborted();
  const answers = receipt?.answers;
  // Preserve the browser reply if a site receipt cannot be collected. The same
  // request ID can still retrieve its answer without queueing another command.
  if (!Array.isArray(answers) || !answers.length ||
      !answers.every(answer => isObject(answer) && answer.status !== 'pending' && validSiteAccessResult(answer))) return browser;
  return 'value' in browser ? {value:{...browser.value,site_access:answers}} :
    {...browser,details:{...browser.details,site_access:answers}};
}

function browserCode(outcome: LifeCallResult): LifeCallResult {
  return {code:'code' in outcome ? outcome.code : 'refused'};
}

type SafetyReceipt = {payload:{results?:{step_index:number;outcome:string}[];site_refusal?:{origin?:unknown;reason?:unknown}}};

function safetyReceipt(command: JsonObject, wire: unknown): SafetyReceipt | null {
  if (!storedResultForBrowserCommand(command,wire)) return null;
  if (isStoredBrowserSafetyResult(wire,true)) return wire;
  const steps = isObject(command.args) ? command.args.steps : undefined;
  if (!Array.isArray(steps) || !steps.some(isSecureFillStep) || !isObject(wire.payload)) return null;
  const {results,site_refusal} = wire.payload;
  const refusal = isObject(site_refusal) ? site_refusal : undefined;
  if (!Array.isArray(results) && !refusal) return null;
  // The v1 envelope and its indexed prefix were already validated above. Its
  // final step status need not equal the outer interruption, so do not reinterpret
  // it as v2. Project only the same value-free fields from either receipt format.
  return {payload:{site_refusal:refusal,
    results:Array.isArray(results) ? results.map(step => ({step_index:step.step_index,outcome:step.outcome})) : undefined}};
}

function releaseSafetyResult(outcome: LifeCallResult, command: JsonObject, observed: JsonObject): LifeCallResult {
  const receipt = safetyReceipt(command,observed);
  if (!receipt) return browserCode(outcome);
  const release = 'value' in outcome ? outcome.value : outcome.details;
  const releasedStatus = 'value' in outcome ? outcome.value.status : outcome.code;
  if (!release || release.session !== command.session_id || releasedStatus !== observed.outcome) return browserCode(outcome);
  const released: SafetyReceipt | null = isBrowserStepProjection(release.payload) ? {payload:release.payload}
    : safetyReceipt(command,{...observed,payload:release.payload});
  if (!released) return browserCode(outcome);
  const {results,site_refusal} = receipt.payload;
  const {results:releasedResults,site_refusal:releasedRefusal} = released.payload;
  if (site_refusal?.origin !== releasedRefusal?.origin || site_refusal?.reason !== releasedRefusal?.reason ||
    results?.length !== releasedResults?.length || results?.some((step,index) => {
      const current = releasedResults?.[index];
      if (step.step_index !== current?.step_index) return true;
      // Signed progress uses whole seconds. Release can already have the
      // passkey prompt for the SMS field seen by poll, with the same prefix.
      const advanced = releasedStatus === 'waiting_for_owner' && index === results.length - 1 &&
        step.outcome === 'code_waiting' && current.outcome === 'passkey_required';
      return step.outcome !== current.outcome && !advanced;
    })) {
    return browserCode(outcome);
  }
  const statuses = releasedResults?.map(({step_index,outcome}) => ({step_index,outcome}));
  const payload = site_refusal ? {code:'denied',site_refusal,...(statuses && {results:statuses})} : {kind:'steps',results:statuses};
  const details = {session:command.session_id,payload,untrusted:true};
  return 'value' in outcome ? {value:{status:'done',...details}} : {code:outcome.code,details};
}

function releasedOwnerResult(outcome: LifeCallResult, session: string | null): LifeCallResult {
  const reply = 'value' in outcome ? outcome.value : outcome.details;
  if (!reply || !isObject(reply.payload)) return outcome;
  if (reply.payload.kind === 'owner_messages') {
    if (!('value' in outcome) || reply.status !== 'done' || session === null || reply.session !== session ||
        reply.untrusted !== true || !isOwnerMessageProjection(reply.payload)) return {code:'refused'};
    return {value:{status:'done',session,payload:reply.payload,untrusted:true}};
  }
  if (reply.payload.kind !== 'steps') return outcome;
  if (reply.session !== session || !isBrowserOwnerStepProjection(reply.payload) ||
      !reply.payload.results.every((step,index) => step.step_index === index)) return {code:'refused'};
  const results = reply.payload.results.map(({step_index,outcome}) => ({step_index,outcome}));
  const {site_refusal} = reply.payload;
  if (site_refusal && (!('value' in outcome) || reply.status !== 'done' || !results.some(step => step.outcome === 'refused'))) return {code:'refused'};
  const payload = site_refusal ? {code:'denied',site_refusal,results} : {kind:'steps',results};
  const details = {session,payload,untrusted:true};
  return 'value' in outcome ? {value:{status:'done',...details}} : {code:outcome.code,details};
}

function sameJson(left: unknown, right: unknown): boolean {
  if (Array.isArray(left)) return Array.isArray(right) && left.length === right.length &&
    left.every((value,index) => sameJson(value,right[index]));
  if (isObject(left)) return isObject(right) && Object.keys(left).length === Object.keys(right).length &&
    Object.entries(left).every(([key,value]) => Object.hasOwn(right,key) && sameJson(value,right[key]));
  return Object.is(left,right);
}

function releaseCobrowseResult(outcome: LifeCallResult, command: JsonObject, observed: JsonObject): LifeCallResult {
  const release = 'value' in outcome ? outcome.value : outcome.details;
  const status = 'value' in outcome ? outcome.value.status : outcome.code;
  if (!release || release.session !== command.session_id || status !== observed.outcome ||
      !sameJson(release.payload,observed.payload)) return browserCode(outcome);
  // Bind the exact signed phone payload to the audited release before
  // omitting potentially URL-bearing display text from the chat projection.
  let payload = observed.payload;
  if (command.kind === 'media_info') {
    const media = isObject(payload) && payload.kind === 'media_info' ? projectMediaInfo({media:payload.media}) : null;
    if (!media) return browserCode(outcome);
    payload = {kind:'media_info',...media};
  }
  const details = {session:command.session_id,payload,untrusted:true};
  return 'value' in outcome ? {value:{status:'done',...details}} : {code:outcome.code,details};
}

// Record metadata only, after the existing release transaction. Never copy a
// step object wholesale: text, selectors and credentials are not audit details.
async function recordStepDetails(db: LifeDatabase, owner: string, key: string, steps: unknown[], signal: AbortSignal) {
  const fields: Record<string, readonly string[]> = {
    navigate:[],click:[],fill_text:[],select:[],scroll:['direction','viewport_steps'],secure_fill:[],
    check:['checked'],go:['url'],back:[],forward:[],reload:[],tab_open:['url'],tab_switch:['tab'],
    tab_close:['tab'],key:['key','repeat'],type_focused:[],wait:['ms'],
    tap:['screenshot','x','y','count'],drag:['screenshot','from_x','from_y','to_x','to_y'],
    scroll_at:['screenshot','x','y','dx','dy'],
  };
  for (const [index,step] of steps.entries()) {
    if (!isObject(step) || typeof step.kind !== 'string' || !Object.hasOwn(fields,step.kind)) continue;
    const detail: JsonObject = {};
    for (const field of fields[step.kind]) {
      const value = step[field];
      if (field === 'url' && typeof value === 'string') {
        try {
          const parsed = new URL(value);
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') detail.url = parsed.origin;
        } catch { /* Never retain an unparsed URL. */ }
      } else if (typeof value === 'boolean' || typeof value === 'number' && Number.isInteger(value) ||
          typeof value === 'string' && ['key','screenshot','tab','direction'].includes(field)) detail[field] = value;
    }
    const request = db.rpc('life_browser_record_step_details',{
      p_owner:owner,p_request_key:key,p_position:index+1,p_kind:step.kind,p_detail:detail,p_screenshot_path:null,
    });
    const {data,error} = await (request.abortSignal?.(signal) ?? request);
    signal.throwIfAborted();
    // A rolling deployment can still have the old database schema.
    if (isObject(error) && (error.code === 'PGRST202' || error.code === '42883')) return;
    if (error || data !== true) throw new Error('Browser detail transaction failed');
  }
}

export async function relayBrowser(db: LifeDatabase, caller: OAuthCaller, key: string, tool: 'browser_read' | 'browser_act',
  args: JsonObject, signal: AbortSignal, clock?: RelayTiming, notify?: NotifyLifeAccess): Promise<LifeCallResult> {
  const op = tool === 'browser_act' ? 'act' : String(args.op);
  const phoneArgs = phoneBrowserArgs(op,args);
  if (!phoneArgs) return {code:'refused'};
  const requestedSteps = phoneArgs?.steps;
  const secure = Array.isArray(requestedSteps) && requestedSteps.some(isSecureFillStep);
  const cobrowse = op === 'media_info' || Array.isArray(requestedSteps) && requestedSteps.every(validBrowserViewStep);
  const beginRpc = op === 'next' ? 'life_browser_next' : cobrowse ? 'life_cobrowse_begin' : 'life_browser_begin';
  const pollRpc = cobrowse ? 'life_cobrowse_poll' : 'life_browser_poll';
  const releaseRpc = cobrowse ? 'life_cobrowse_release' : 'life_browser_release';
  const requestedSession = typeof args.session === 'string' ? args.session.toLowerCase() : null;
  const wait = op === 'next' && typeof args.waitSec === 'number' ? args.waitSec * 1000 : op === 'next' ? 25_000 : 20_000;
  const rpc = {...lifeCallerArgs(caller),p_request_key:key};
  try {
    const begin = await lifeRpc(db,beginRpc,{...rpc,p_session:requestedSession,p_wait_ms:wait,
      ...(op !== 'next' && {p_op:op,p_args:phoneArgs,...(cobrowse ? {} : {p_tool:tool})})},signal);
    if (begin.code === 'waiting_for_owner' && typeof begin.requestId === 'string' && uuid.test(begin.requestId)) {
      await notify?.(caller.owner,begin.requestId,signal).catch(() => {});
    }
    if (!isObject(begin.command)) {
      const outcome = lifeOutcome(begin);
      if (op === 'next') return releasedOwnerResult(outcome,requestedSession);
      return tool === 'browser_act' ? browserCode(outcome) : outcome;
    }
    const command = begin.command;
    const queuedSteps = isObject(command.args) ? command.args.steps : undefined;
    if (command.kind !== op || !validDeviceCommand(command) || (cobrowse && ((requestedSession === null
        ? op !== 'media_info' : command.session_id !== requestedSession) ||
        command.correlation_id !== key || !sameJson(command.args,phoneArgs))) || (secure && (command.session_id !== requestedSession ||
        command.correlation_id !== key || !Array.isArray(queuedSteps) || queuedSteps.length !== requestedSteps.length ||
        requestedSteps.some((step,index) => isSecureFillStep(step) &&
          (!isSecureFillStep(queuedSteps[index]) || queuedSteps[index].fill_kind !== step.fill_kind))))) {
      const refused = lifeOutcome(await lifeRpc(db,releaseRpc,{...rpc,p_completed_at:null,p_valid:false},signal));
      return secure ? browserCode(refused) : refused;
    }
    const poll = async (observation: AbortSignal) => {
      const next = await lifeRpc(db,pollRpc,{p_owner:caller.owner,p_request_key:key},observation);
      return next.state === 'pending' ? undefined : next;
    };
    let result = await waitForPhone(poll,wait,signal,clock);
    if (result === undefined) {
      // Sample the committed queue once at cutoff. SQL ends the claim window
      // and keeps an existing owner decision bound to the original command.
      const cutoffRead = AbortSignal.timeout(500);
      result = await poll(AbortSignal.any([signal,cutoffRead])).catch(error => {
        signal.throwIfAborted();
        if (!cutoffRead.aborted) throw error;
        return undefined;
      });
    }
    const observed = result?.state === 'result' ? result.result : undefined;
    const verified = storedResultForBrowserCommand(command,observed);
    const final = await lifeRpc(db,releaseRpc,{...rpc,
      p_completed_at:verified ? observed.completed_at : null,
      p_valid:result === undefined || result.state === 'closed' || verified,
    },signal);
    const outcome = lifeOutcome(final);
    if (!cobrowse && op === 'act' && command.protocol_version === 3 && verified &&
        Array.isArray(queuedSteps) && queuedSteps.length <= 5 && 'value' in outcome &&
        outcome.value.status === 'done' && outcome.value.session === command.session_id) {
      await recordStepDetails(db,caller.owner,key,queuedSteps,signal);
    }
    if (cobrowse) return verified ? releaseCobrowseResult(outcome,command,observed) : browserCode(outcome);
    if (verified && (secure || isStoredBrowserSafetyResult(observed))) return releaseSafetyResult(outcome,command,observed);
    if (secure || (tool === 'browser_act' && !verified)) return browserCode(outcome);
    return 'value' in outcome ? {value:{...outcome.value,untrusted:true}} : outcome;
  } catch (error) {
    // A disconnect or RPC transport error can happen after the enqueue commits.
    // Resolve that receipt with its original key and with no releasable result.
    await lifeRpc(db,releaseRpc,{...rpc,p_completed_at:null,p_valid:true},AbortSignal.timeout(3_000)).catch(() => {});
    throw error;
  }
}
