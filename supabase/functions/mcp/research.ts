import {setTimeout as delay} from 'node:timers/promises';
import {mcpCorsHeaders} from './http-cors.ts';
import {lifeCallerArgs, lifeRpc, type LifeDatabase} from './life-gateway.ts';
import {readLifeRequest, type LifeAdmission, type LifeCallResult, type LifeErrorCode, type OAuthCaller} from './life-profile.ts';
import {isObject, uuid, type JsonObject} from './life-schema.ts';
import {isResearchOperation, type ResearchOperation} from './research-input.ts';
import {fetchResearchPage, PublicPageError, publicResearchUrl, researchOrigin, type ResearchNetwork} from './research-public.ts';
import {prepareResearchReport, ResearchEvidenceError} from './research-report.ts';

type ResearchAudit = 'denied'|'expired'|'refused'|'failed'|'invalid_arguments';
type ResearchOp = ResearchOperation|'reserve_source'|'observe_source'|'report_context';

export async function admitResearch(db: LifeDatabase, caller: OAuthCaller, key: string, operation: string|null,
  validArguments: boolean, signal: AbortSignal): Promise<LifeAdmission> {
  const {outcome} = await lifeRpc(db,'life_research_admit',{
    ...lifeCallerArgs(caller),p_request_key:key,p_operation:operation,p_valid_arguments:validArguments,
  },signal);
  if (outcome === 'allowed' || outcome === 'denied' || outcome === 'invalid_arguments' || outcome === 'rate_limited') return outcome;
  throw new Error('Invalid research admission receipt');
}

export async function recordResearchDenial(db: LifeDatabase, caller: OAuthCaller, key: string, operation: string|null,
  outcome: ResearchAudit, signal: AbortSignal): Promise<boolean> {
  const {recorded} = await lifeRpc(db,'life_research_record_denial',{
    p_owner:caller.owner,p_oauth_client:caller.client,p_request_key:key,p_operation:operation,p_outcome:outcome,
  },signal);
  return recorded === true;
}

const researchRpc = (db: LifeDatabase, caller: OAuthCaller, key: string|null, operation: ResearchOp, args: JsonObject,
  signal: AbortSignal) => lifeRpc(db,operation === 'add_source' && args.finding ? 'life_research_finding' : 'life_research_mcp',{
  ...lifeCallerArgs(caller),p_request_key:key,p_operation:operation,p_args:args,
},signal);

function researchError(reason: string): LifeErrorCode {
  switch (reason) {
    case 'denied': case 'not_found': return 'denied';
    case 'paused': return 'paused';
    case 'page_budget': case 'time_budget': return 'budget_exceeded';
    case 'source_unavailable': return 'stale_ref';
    default: return 'refused';
  }
}

function researchResult(receipt: JsonObject, reason?: string): LifeCallResult {
  const {ok, run, source, action_no} = receipt;
  const lifecycle = typeof receipt.state === 'string' ? receipt : isObject(run) ? run : {};
  const inactive = ['paused','stopped','done','failed'].includes(String(lifecycle.state));
  const properties = inactive ? {
    ...(typeof lifecycle.run_id === 'string' ? {run_id:lifecycle.run_id} : {}),
    state:lifecycle.state,
    ...(typeof lifecycle.stop_reason === 'string' ? {stop_reason:lifecycle.stop_reason} : {}),
    ...(reason ? {reason} : {}),
  } : {
    ...(isObject(run) ? {run,untrusted:true} : {}),
    ...(isObject(source) ? {source,profile:'ai:public',untrusted:true} : {}),
    ...(typeof action_no === 'number' ? {action_no} : {}),
    ...(reason ? {reason} : {}),
  };
  if (ok === true) return {value:properties};
  if (ok !== false || typeof receipt.code !== 'string') throw new Error('Invalid research serving receipt');
  return {code:researchError(receipt.code),details:{...properties,reason:receipt.code,
    ...(receipt.code === 'source_pending' ? {explanation:'A source read is still in progress. Check status before retrying.'} : {}),
    ...(receipt.code === 'avoided' ? {explanation:'The site is excluded or has no current phone-approved access.'} : {})}};
}

const observeInterval = 350;
const observeTimeout = 650;
const maxReadTime = 18_000;

class SourceInterrupted extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.reason = reason;
  }
}

async function addResearchSource(db: LifeDatabase, caller: OAuthCaller, key: string, runId: unknown, data: JsonObject,
  signal: AbortSignal, transport?: ResearchNetwork): Promise<LifeCallResult> {
  const start = publicResearchUrl(data.url as string);
  return readResearchSource(db,caller,key,runId,data,start,signal,researchRpc,transport);
}

// Both principals go through this exact public-only read and its cancellation
// loop. The phone cannot supply observations, page text, findings or quotes.
async function readResearchSource<C extends {expiresAt:number}>(
  db:LifeDatabase, caller:C, key:string, runId:unknown, data:JsonObject, start:URL, signal:AbortSignal,
  researchRpc:(db:LifeDatabase,caller:C,key:string|null,operation:ResearchOp,args:JsonObject,signal:AbortSignal)=>Promise<JsonObject>,
  transport?:ResearchNetwork,
):Promise<LifeCallResult> {
  const runKey = {run_id:runId};
  const begin = await researchRpc(db,caller,key,'reserve_source',{...runKey,url:start.href},signal);
  if (begin.ok !== true || !isObject(begin.reservation)) return researchResult(begin);
  const {id,deadline_at} = begin.reservation;
  if (typeof id !== 'string' || !uuid.test(id) || typeof deadline_at !== 'string' || !Number.isFinite(Date.parse(deadline_at))) {
    throw new Error('Invalid public lookup reservation');
  }

  const reservation = {...runKey,reservation_id:id};
  const interruption = new AbortController();
  const allowance = Math.min(maxReadTime,Date.parse(deadline_at) - Date.now(),caller.expiresAt * 1000 - Date.now());
  const deadline = AbortSignal.timeout(Math.max(0,allowance));
  const readSignal = AbortSignal.any([signal,interruption.signal,deadline]);
  const observe = async (url?: URL) => {
    readSignal.throwIfAborted();
    const observed = await researchRpc(db,caller,null,'observe_source',{
      ...reservation,...(url ? {url:url.href} : {}),
    },AbortSignal.any([readSignal,AbortSignal.timeout(observeTimeout)]));
    if (observed.ok !== true || !isObject(observed.reservation)) {
      throw new SourceInterrupted(typeof observed.code === 'string' ? observed.code : 'source_unavailable');
    }
  };
  const observeStop = async () => {
    while (!readSignal.aborted) {
      try {
        await delay(observeInterval,undefined,{signal:readSignal});
        await observe();
      } catch (error) {
        interruption.abort(error);
      }
    }
  };

  let completion: JsonObject;
  let skip: string|undefined;
  const watch = observeStop();
  try {
    if (allowance <= 0) throw new SourceInterrupted('time_budget');
    const page = await fetchResearchPage(start,readSignal,observe,transport);
    readSignal.throwIfAborted();
    completion = {...page,used_for:page.status === 'read' ? data.used_for ?? '' : '',quotes:[]};
    if (page.status === 'read' && !page.excerpt) {
      completion = {...completion,status:'skipped',title:'Skipped source',used_for:''};
      skip = 'no_public_text';
    }
  } catch (error) {
    const origin = readSignal.aborted ? readSignal.reason : error;
    skip = origin instanceof PublicPageError || origin instanceof SourceInterrupted ? origin.reason : 'unavailable';
    completion = {url:start.href,status:'skipped',title:'Skipped source',used_for:'',quotes:[],excerpt:''};
  } finally {
    interruption.abort();
    await watch;
  }

  // The locked serving RPC invalidates late reads after Pause, Stop or the deadline.
  // Even when the client disconnects, retire the reserved page and its audit key.
  const releaseSignal = signal.aborted ? AbortSignal.timeout(1_000) : signal;
  return researchResult(await researchRpc(db,caller,key,'add_source',{...reservation,...completion,...(data.finding !== undefined ? {finding:data.finding} : {})},releaseSignal),skip);
}

export async function callResearch(db: LifeDatabase, caller: OAuthCaller, key: string, args: JsonObject, signal: AbortSignal,
  transport?: ResearchNetwork): Promise<LifeCallResult> {
  const operation = args.op;
  if (!isResearchOperation(operation)) throw new Error('Unknown research operation');
  const data = isObject(args.data) ? args.data : {};
  const runId = args.run_id;
  const audit = async (outcome: ResearchAudit) => {
    const auditSignal = signal.aborted ? AbortSignal.timeout(1_000) : signal;
    if (!await recordResearchDenial(db,caller,key,operation,outcome,auditSignal)) {
      throw new Error('Missing research audit receipt');
    }
  };

  try {
    signal.throwIfAborted();
    if (operation === 'add_source') return await addResearchSource(db,caller,key,runId,data,signal,transport);
    if (operation === 'stop') {
      // Cancellation does not require the private Research read scope.
      const {ok,code,run_id,state,stop_reason} = await researchRpc(db,caller,key,operation,{run_id:runId},signal);
      if (ok !== true) return researchResult({ok,code});
      if (typeof runId !== 'string' || run_id !== runId.toLowerCase() ||
          (state !== 'stopped' && state !== 'done' && state !== 'failed')) {
        throw new Error('Invalid research Stop receipt');
      }
      return {value:{run_id,state,...(typeof stop_reason === 'string' ? {stop_reason} : {})}};
    }
    if (operation === 'report') {
      const context = await researchRpc(db,caller,null,'report_context',{run_id:runId},signal);
      if (context.ok !== true) {
        await audit(context.code === 'denied' || context.code === 'not_found' ? 'denied' : 'refused');
        return researchResult(context);
      }
      if (!isObject(context.run)) throw new Error('Missing research report context');
      const report = await prepareResearchReport(context.run,data);
      return researchResult(await researchRpc(db,caller,key,operation,{run_id:runId,...report},signal));
    }
    if (operation === 'start') {
      const normalize = (list: unknown) => Array.isArray(list) ?
        [...new Set(list.map(origin => researchOrigin(origin)))]: [];
      return researchResult(await researchRpc(db,caller,key,operation,{
        ...data,prefer:normalize(data.prefer),avoid:normalize(data.avoid),
      },signal));
    }
    return researchResult(await researchRpc(db,caller,key,operation,{run_id:runId,...data},signal));
  } catch (error) {
    if (error instanceof PublicPageError) {
      await audit(error.reason === 'invalid_url' ? 'invalid_arguments' : 'refused');
      return {code:'refused',details:{reason:error.reason}};
    }
    if (error instanceof ResearchEvidenceError) {
      await audit('refused');
      return {code:'refused',details:{reason:'invalid_evidence',explanation:error.message}};
    }
    await audit('failed');
    throw error;
  }
}

type AppSession = {p_owner: string; p_auth_session: string};

/** The same function dispatches first-party controls using a distinct session principal. */
export async function serveResearchControl(req: Request, db: LifeDatabase, appSession: () => Promise<AppSession|null>): Promise<Response> {
  const headers = {...mcpCorsHeaders,'Cache-Control':'no-store'};
  if (req.method === 'OPTIONS') return new Response(null,{status:204,headers});
  if (req.method !== 'POST') return new Response(null,{status:405,headers:{...headers,Allow:'POST, OPTIONS'}});
  try {
    const caller = await appSession();
    if (!caller) return new Response(null,{status:401,headers});
    const body = await readLifeRequest(req.body,2048).catch(() => null);
    if (isObject(body) && (body.op==='skip_site'||body.op==='add_source')) {
      return phoneSource(db,caller,body,req.signal);
    }
    if (!isObject(body) || Object.keys(body).length !== 2 || typeof body.run_id !== 'string' || !uuid.test(body.run_id) ||
        typeof body.op !== 'string' || !['pause','resume','stop','delete'].includes(body.op)) {
      return Response.json({ok:false,code:'invalid_arguments'},{status:400,headers});
    }
    const value = await lifeRpc(db,'life_research_control',{
      ...caller,p_run_id:body.run_id,p_operation:body.op,
    },req.signal);
    const status = value.ok === true ? 200 : value.code === 'denied' || value.code === 'not_found' ? 404 : 409;
    return Response.json(value,{status,headers});
  } catch {
    return Response.json({ok:false,code:'unavailable'},{status:503,headers});
  }
}

/** Strictly first-party. The database rechecks the owner, session and run
 * before each fetch, on every redirect and before publishing evidence. */
export async function phoneSource(db:LifeDatabase,caller:AppSession,body:JsonObject,signal:AbortSignal,
  transport?:ResearchNetwork):Promise<Response> {
  const headers = {...mcpCorsHeaders,'Cache-Control':'no-store'};
  const reject = (status=400) => Response.json({ok:false,code:status===400?'invalid_arguments':'unavailable'},{headers,status});
  const run = body.run_id;
  if (Object.keys(body).length!==3 || typeof run!=='string' || !uuid.test(run)) return reject();
  const invoke = (operation:string,args:JsonObject,stop:AbortSignal) =>
    lifeRpc(db,'life_phone_source',{p_owner:caller.p_owner,p_auth_session:caller.p_auth_session,
      p_run_id:run,p_operation:operation,p_args:args},stop);
  try {
    if (body.op==='skip_site' && typeof body.origin==='string') {
      const origin = researchOrigin(body.origin);
      const saved = await invoke('skip_site',{origin},signal);
      if (saved.ok!==true || saved.origin!==origin || saved.state!=='paused' ||
        saved.run_id!==run.toLowerCase()) return reject(409);
      return Response.json({ok:true,run_id:saved.run_id,state:'paused',origin},{headers});
    }
    if (body.op!=='add_source' || typeof body.url!=='string') return reject();
    const start = publicResearchUrl(body.url);
    const result = await readResearchSource(db,{expiresAt:Math.ceil((Date.now()+maxReadTime)/1000)},
      crypto.randomUUID(),run,{},start,signal,(_db,_time,_key,op,args,stop)=>{
        const {run_id,...params}=args;
        if (run_id!==run) throw new Error('Research run changed');
        return invoke(op,params,stop);
      },transport);
    if (!('value' in result) || !isObject(result.value.source)) return reject(409);
    const {status}=result.value.source;
    if (status!=='read' && status!=='skipped' && status!=='quarantined') return reject(409);
    return Response.json({ok:true,run_id:run.toLowerCase(),status},{headers});
  } catch (error) {
    return reject(error instanceof PublicPageError ? 400 : 503);
  }
}
