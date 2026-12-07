import contract from '../../../contracts/v1/lookup.schema.json' with {type:'json'};
import {phonePayload} from './browser-wire.ts';
import {waitForPhone, type NotifyLifeAccess, type RelayTiming} from './browser-relay.ts';
import {lifeCallerArgs, lifeOutcome, lifeRpc, type LifeDatabase} from './life-gateway.ts';
import type {LifeCallResult, OAuthCaller} from './life-profile.ts';
import {isObject, uuid, type JsonObject} from './life-schema.ts';

export const validLookupInput = phonePayload(contract,contract.$id);
export const validLookupResult = phonePayload(contract.$defs.Result,contract.$id);

/** Recipes only accept the named scalar inputs defined by the phone contract. */
function lookupInputs(args: JsonObject) {
  const inputs = Object.entries(isObject(args.args) ? args.args : {}).map(([name,value]) => ({
    name,value:{type:typeof value === 'string' ? 'text' : typeof value === 'number' ? 'integer' : 'boolean',value},
  }));
  if (args.page !== undefined) {
    if (inputs.some(input => input.name === 'page')) return null;
    inputs.push({name:'page',value:{type:'integer',value:args.page}});
  }
  return validLookupInput({recipe_id:'recipe',inputs}) ? inputs : null;
}

function lookupProjection(data: JsonObject): LifeCallResult {
  const original = lifeOutcome(data);
  if (!('value' in original) || original.value.status !== 'complete') return original;
  const {wire,source} = original.value;
  if (!isObject(wire) || !validLookupResult(wire) || wire.outcome !== 'done') return {code:'refused'};
  return {value:{status:'complete', source, summary:wire.summary, untrusted:true,
    ...(isObject(original.value.task) ? {task:original.value.task} : {}),
  }};
}

async function pollLookup(db: LifeDatabase, caller: OAuthCaller, handle: string, signal: AbortSignal) {
  return lifeRpc(db,'life_lookup_poll',{...lifeCallerArgs(caller),p_task:handle},signal);
}

type LookupReadOperation = 'status' | 'task_get' | 'task_update';

async function releaseLookup(db: LifeDatabase, caller: OAuthCaller, key: string, handle: string, observed: JsonObject,
  signal: AbortSignal, operation: LookupReadOperation | null = null) {
  return lookupProjection(await lifeRpc(db,'life_lookup_release',{
    ...lifeCallerArgs(caller),p_request_key:key,p_task:handle,
    p_observed: observed.state === 'result' ? observed.result : null,
    p_result_valid: observed.state !== 'result' || validLookupResult(observed.result),
    p_operation: operation,
  },signal));
}

export async function lookup(db: LifeDatabase, caller: OAuthCaller, key: string, args: JsonObject, signal: AbortSignal,
  clock?: RelayTiming, notify?: NotifyLifeAccess): Promise<LifeCallResult> {
  try {
    const start = await lifeRpc(db,'life_lookup_begin',{
      ...lifeCallerArgs(caller),p_request_key:key,p_source:args.source,p_action:args.action,p_inputs:lookupInputs(args),
    },signal);
    if (typeof start.taskId !== 'string' || !uuid.test(start.taskId)) {
      const response = lifeOutcome(start);
      if ('code' in response && response.code === 'waiting_for_owner' && response.details) {
        const {notify: shouldNotify, ...details} = response.details;
        const id = details.requestId;
        if (shouldNotify === true && notify && typeof id === 'string' && uuid.test(id) &&
            await notify(caller.owner,id,signal).catch(() => false)) {
          await lifeRpc(db,'life_lookup_notice_delivered',{p_owner:caller.owner,p_request:id},AbortSignal.timeout(1_000)).catch(() => {});
        }
        return {code:response.code,details};
      }
      return response;
    }
    const handle = start.taskId;
    const observed = await waitForPhone(async observation => {
      const state = await pollLookup(db,caller,handle,observation);
      return state.state === 'pending' ? undefined : state;
    },2_000,signal,clock);
    return await releaseLookup(db,caller,key,handle,observed ?? {state:'pending'},signal);
  } catch (error) {
    // The same key names the queued lookup if its enqueue response was lost.
    await lookupCancel(db,caller,key,key,AbortSignal.timeout(3_000)).catch(() => {});
    throw error;
  }
}

export async function lookupStatus(db: LifeDatabase, caller: OAuthCaller, key: string, handle: string, signal: AbortSignal,
  operation: LookupReadOperation = 'status') {
  return releaseLookup(db,caller,key,handle,await pollLookup(db,caller,handle,signal),signal,operation);
}

export async function lookupCancel(db: LifeDatabase, caller: OAuthCaller, key: string, handle: string, signal: AbortSignal,
  taskCancel = false) {
  return lifeOutcome(await lifeRpc(db,'life_lookup_cancel',{
    ...lifeCallerArgs(caller),p_request_key:key,p_task:handle,p_task_cancel:taskCancel,
  },signal));
}

export async function accessWithSources(db: LifeDatabase, caller: OAuthCaller, key: string, signal: AbortSignal) {
  return lifeOutcome(await lifeRpc(db,'life_mcp_status',{...lifeCallerArgs(caller),p_request_key:key},signal));
}
