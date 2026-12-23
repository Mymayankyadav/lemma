import {extendedBrowserArgs} from './drive/browser-task.ts';
import common from '../../../contracts/v1/common.schema.json' with {type:'json'};
import taskTab from '../../../contracts/v2/drive-tab-snapshot.schema.json' with {type:'json'};
import {lifeCallerArgs, lifeOutcome, lifeRpc, type LifeDatabase} from './life-gateway.ts';
import type {LifeCallResult, OAuthCaller} from './life-profile.ts';
import {isObject, matchesInput, uuid, type InputSchema, type JsonObject} from './life-schema.ts';
import {projectMediaInfo,validCompanionNoAnswer} from './browser-cobrowse-wire.ts';
import {readBrowserScreenshot} from './browser-screenshot.ts';
import {browserV3Unsupported,receiptFamily,unsupportedStepMessage} from './browser-v3.ts';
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
  if ((args.op === 'next' || args.op === 'tabs') && extendedBrowserArgs(args) ||
      args.op === 'screenshot' || args.op === 'media_info' || typeof args.session !== 'string' ||
      (args.op === 'next' && 'value' in browser && isObject(browser.value.payload) && ['owner_messages','owner_question'].includes(String(browser.value.payload.kind))) ||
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
  if (reply.payload.kind === 'owner_question') {
    // Only the audited owner read may settle a question. A poll timeout or
    // a display acknowledgement is not an answer, or proof of expiry.
    if (!('value' in outcome) || reply.status !== 'done' || session === null || reply.session !== session ||
        reply.untrusted !== true || !validCompanionNoAnswer(reply.payload)) return {code:'refused'};
    return {value:{status:'done',session,payload:reply.payload,untrusted:true}};
  }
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

const taskTabProjection:InputSchema={type:'object',additionalProperties:false,required:['tab_ref','title'],
  properties:{tab_ref:common.$defs.OpaqueRef as InputSchema,title:{type:'string',minLength:1,
    maxLength:common.$defs.ShortLabel.maxLength,pattern:taskTab.properties.site.pattern}}};

async function readTaskBrowser(db:LifeDatabase,caller:OAuthCaller,key:string,op:'next'|'tabs',args:JsonObject,
  signal:AbortSignal):Promise<LifeCallResult> {
  const session=typeof args.session==='string'?args.session.toLowerCase():null;
  const wire=await lifeRpc(db,'drive_chat_browser_read',{...lifeCallerArgs(caller),p_request_key:key,
    p_session:session,p_op:op,p_task:args.task_ref,p_generation:args.generation},signal);
  if(wire.code==='unsupported_step') return {code:'refused',details:{update_hint:unsupportedStepMessage}};
  const outcome=lifeOutcome(wire);
  const reply='value' in outcome?outcome.value:outcome.details;
  if(!reply) return browserCode(outcome);
  if(session===null || reply.session!==session || reply.untrusted!==true ||
    ('value' in outcome && reply.status!=='done') || !isObject(reply.payload)) return {code:'refused'};
  if(op==='tabs') {
    const tabs=reply.payload.tabs;
    if(!('value' in outcome) || reply.payload.kind!=='tabs' || !Array.isArray(tabs) || tabs.length>20 ||
      !tabs.every(tab=>matchesInput(taskTabProjection,tab))) return {code:'refused'};
    return {value:{status:'done',session,untrusted:true,payload:{kind:'tabs',
      tabs:tabs.map(tab=>({tab_ref:tab.tab_ref,title:tab.title}))}}};
  }
  if(reply.payload.kind==='ack' && 'value' in outcome)
    return {value:{status:'done',session,untrusted:true,payload:{kind:'ack'}}};
  if(reply.payload.kind!=='steps') return {code:'refused'};
  // A signed refusal can precede the first applied step. Preserve its code
  // without inventing an indexed result or loosening ordinary step receipts.
  if('code' in outcome && ['stale_ref','refused'].includes(outcome.code) &&
    Array.isArray(reply.payload.results) && reply.payload.results.length===0) return {code:outcome.code};
  return releasedOwnerResult(outcome,session);
}

// Record metadata only, after the existing release transaction. Never copy a
// step object wholesale: text, selectors and credentials are not audit details.
async function recordStepDetails(db: LifeDatabase, owner: string, key: string, steps: unknown[], signal: AbortSignal, path:unknown) {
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
      p_owner:owner,p_request_key:key,p_position:index+1,p_kind:step.kind,p_detail:detail,p_screenshot_path:step.screenshot && typeof path === 'string' ? path : null,
    });
    const {data,error} = await (request.abortSignal?.(signal) ?? request);
    signal.throwIfAborted();
    // A rolling deployment can still have the old database schema.
    if (isObject(error) && (error.code === 'PGRST202' || error.code === '42883')) return;
    if (error || data !== true) throw new Error('Browser detail transaction failed');
  }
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

// The database resolves ref targets against the bound snapshot. All other
// v3 input must survive queueing unchanged; no legacy action substitution.
function sameV3Arguments(requested: JsonObject,command: JsonObject): boolean {
  if (command.protocol_version !== 3 || !isObject(command.args)) return false;
  const {protocol_version: _version,...args} = requested;
  if (command.kind !== 'act') return sameJson(args,command.args);
  if (!sameJson(args.opening,command.args.opening) || args.task_ref!==command.args.task_ref ||
      args.generation!==command.args.generation) return false;
  const steps = command.args.steps;
  if (!Array.isArray(args.steps) || !Array.isArray(steps) || args.steps.length !== steps.length) return false;
  return args.steps.every((step,index) => {
    const queued = steps[index];
    if (!isObject(step) || !isObject(queued)) return false;
    if ('target_ref' in step) {
      if (typeof command.args !== 'object' || !isObject(command.args) ||
          typeof command.args.snapshot_ref !== 'string' || typeof queued.target_ref !== 'string') return false;
      const {target_ref: _requested,...expected} = step;
      const {target_ref: _resolved,rule_ref: _rule,...actual} = queued;
      return sameJson(expected,actual);
    }
    return sameJson(step,queued);
  });
}

function releaseV3Result(outcome: LifeCallResult,command: JsonObject,observed: JsonObject): LifeCallResult {
  // The SQL release allocates non-repeating chat aliases. Match the entire
  // signed projection with only that explicit substitution allowed.
  if (command.kind === 'snapshot' && 'value' in outcome && isObject(observed.payload) &&
      isObject(observed.payload.document) && isObject(outcome.value.payload) && isObject(outcome.value.payload.document)) {
    const signed = observed.payload.document.targets;
    const shown = outcome.value.payload.document.targets;
    if (!Array.isArray(signed) || !Array.isArray(shown) || signed.length !== shown.length ||
        new Set(shown.map(t => isObject(t) && t.target_ref)).size !== shown.length ||
        !shown.every(t => isObject(t) && typeof t.target_ref === 'string' && /^e[1-9][0-9]{0,4}$/u.test(t.target_ref))) {
      return {code:'refused'};
    }
    const targets = signed.map((item,index) => ({...item,target_ref:shown[index].target_ref}));
    observed = {...observed,payload:{...observed.payload,document:{...observed.payload.document,targets}}};
  }
  const released = releaseCobrowseResult(outcome,command,observed);
  const reply = 'value' in released ? released.value : released.details;
  if (!reply || !browserV3Unsupported(reply.payload)) return released;
  // Only this fixed hint may replace the generic refusal in Life's renderer.
  return 'value' in released ? {value:{...released.value,message:unsupportedStepMessage}} :
    {...released,details:{...released.details,update_hint:unsupportedStepMessage}};
}

export async function relayBrowser(db: LifeDatabase, caller: OAuthCaller, key: string, tool: 'browser_read' | 'browser_act',
  args: JsonObject, signal: AbortSignal, clock?: RelayTiming, notify?: NotifyLifeAccess): Promise<LifeCallResult> {
  const op = tool === 'browser_act' ? 'act' : String(args.op);
  const phoneArgs = phoneBrowserArgs(op,args);
  if (!phoneArgs) return {code:'refused'};
  if((op==='next' || op==='tabs') && phoneArgs.task_ref!==undefined)
    return readTaskBrowser(db,caller,key,op,{...phoneArgs,session:args.session},signal);
  const v3 = phoneArgs.protocol_version === 3;
  const requestedSteps = phoneArgs.steps;
  const secure = Array.isArray(requestedSteps) && requestedSteps.some(isSecureFillStep);
  const cobrowse = op === 'media_info' || Array.isArray(requestedSteps) && requestedSteps.every(validBrowserViewStep);
  const extended=extendedBrowserArgs(phoneArgs);
  const guide = cobrowse && Array.isArray(requestedSteps) && requestedSteps.length===1 && requestedSteps[0].kind==='guide';
  const beginRpc = guide ? 'life_line_guide_begin' : extended ? 'drive_chat_browser_begin' : op === 'next' ? 'life_browser_next' : cobrowse ? 'life_cobrowse_begin' :
    v3 && op === 'act' ? 'life_browser_begin_v3' : 'life_browser_begin';
  const pollRpc = cobrowse ? 'life_cobrowse_poll' : 'life_browser_poll';
  const releaseRpc = phoneArgs.task_ref!==undefined ? 'drive_chat_browser_release' : cobrowse ? 'life_cobrowse_release' : 'life_browser_release';
  const requestedSession = typeof args.session === 'string' ? args.session.toLowerCase() : null;
  // B48 waits for each requested sleep, then settles every step for up to
  // eight seconds. Preserve the original transport budget around that work.
  const execution = v3 && Array.isArray(requestedSteps) ? requestedSteps.reduce((ms,step) =>
    ms + 8_000 + (step.kind === 'wait' ? step.ms : 0),0) : 0;
  const wait = op === 'next' && typeof args.waitSec === 'number' ? args.waitSec * 1000 :
    op === 'next' ? 25_000 : 20_000 + execution;
  const rpc = {...lifeCallerArgs(caller),p_request_key:key};
  try {
    const begin = await lifeRpc(db,beginRpc,{...rpc,p_session:requestedSession,p_wait_ms:wait,
      ...(v3 && Array.isArray(requestedSteps) && {p_families:requestedSteps.map(step => receiptFamily(step.kind))}),
      ...(op !== 'next' && {p_op:op,p_args:phoneArgs,...(cobrowse ? {} : {p_tool:tool})})},signal);
    if (extended && begin.code==='unsupported_step') return {code:'refused',details:{update_hint:unsupportedStepMessage}};
    if (begin.code === 'waiting_for_owner' && typeof begin.requestId === 'string' && uuid.test(begin.requestId)) {
      await notify?.(caller.owner,begin.requestId,signal).catch(() => {});
    }
    if (!isObject(begin.command)) {
      const outcome = lifeOutcome(begin);
      if (op === 'next') return releasedOwnerResult(outcome,requestedSession);
      // A registered question is pending, not a display acknowledgement or an answer.
      const question = Array.isArray(requestedSteps) && requestedSteps.length === 1 ? requestedSteps[0] : null;
      if (isObject(question) && question.kind === 'ask_owner' && 'value' in outcome &&
          outcome.value.state === 'pending' && outcome.value.question_id === question.id &&
          outcome.value.expires_in === question.expires_in) {
        return {value:{question_id:question.id,state:'pending',expires_in:question.expires_in}};
      }
      return tool === 'browser_act' || v3 ? browserCode(outcome) : outcome;
    }
    const command = begin.command;
    const queuedSteps = isObject(command.args) ? command.args.steps : undefined;
    if (command.kind !== op || !validDeviceCommand(command) ||
        (v3 && (command.session_id !== requestedSession || command.correlation_id !== key || !sameV3Arguments(phoneArgs,command))) ||
        (!v3 && command.protocol_version === 3) || (cobrowse && ((requestedSession === null
        ? op !== 'media_info' : command.session_id !== requestedSession) ||
        command.correlation_id !== key || !sameJson(command.args,phoneArgs))) || (secure && (command.session_id !== requestedSession ||
        command.correlation_id !== key || !Array.isArray(queuedSteps) || queuedSteps.length !== requestedSteps.length ||
        requestedSteps.some((step,index) => isSecureFillStep(step) &&
          (!isSecureFillStep(queuedSteps[index]) || queuedSteps[index].fill_kind !== step.fill_kind))))) {
      const refused = lifeOutcome(await lifeRpc(db,releaseRpc,{...rpc,p_completed_at:null,p_valid:false},signal));
      return secure || v3 ? browserCode(refused) : refused;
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
    // Poll is bound to the signed command. Download before the final
    // transaction so Stop, a revoked grant or a changed seat still wins.
    const screenshot = verified && op === 'screenshot' && observed.outcome === 'done';
    const image = screenshot && requestedSession && typeof command.command_id === 'string'
      ? await readBrowserScreenshot(db as Parameters<typeof readBrowserScreenshot>[0],caller.owner,requestedSession,
        command.command_id,observed.payload,signal,result?.private_step===true) : null;
    const final = await lifeRpc(db,releaseRpc,{...rpc,
      p_completed_at:verified ? observed.completed_at : null,
      p_valid:result === undefined || result.state === 'closed' || (verified && (!screenshot || !!image)),
    },signal);
    // Only the service's release receipt can name an image from the same
    // attachment. The recorder rechecks both the binding and the safe fields.
    if (v3 && final.record_steps === true && Array.isArray(queuedSteps)) {
      // A signed terminal page does not identify the source of any action.
      // Even one tab switch can cross a profile boundary. Keep older phones'
      // detail only when neither the queue nor the payload identifies profiles.
      const page=verified && isObject(observed.payload) ? observed.payload.page : null;
      const privateStep=final.private_step===true || result?.private_step===true ||
        result?.tab_profiles===true || (isObject(page) && 'profile' in page);
      const details=privateStep ? queuedSteps.map(step=>({kind:step.kind})) : queuedSteps;
      await recordStepDetails(db,caller.owner,key,details,signal,privateStep?null:final.screenshot_path);
    }
    const outcome = lifeOutcome(final);
    if (v3) {
      const released = verified ? releaseV3Result(outcome,command,observed) : browserCode(outcome);
      if (screenshot) {
        if (!image || !('value' in released)) return browserCode(released);
        const aliases = final.mark_aliases;
        // Unbound marks cannot be used as refs. Keep the visible numbers
        // and translate only targets that have a live, same-tab mapping.
        const marks = image.value.marks.flatMap(({n,target_ref}) => {
          const alias = isObject(aliases) ? aliases[target_ref] : undefined;
          return typeof alias === 'string' && /^e[1-9][0-9]{0,4}$/u.test(alias) ? [{n,target_ref:alias}] : [];
        });
        return {...image,value:{...image.value,marks}};
      }
      return released;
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
