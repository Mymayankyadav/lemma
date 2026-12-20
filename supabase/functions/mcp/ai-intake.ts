import {lifeCallerArgs, lifeRpc, type LifeDatabase} from './life-gateway.ts';
import type {LifeAdmission, LifeCallResult, OAuthCaller} from './life-profile.ts';
import {isObject, type JsonObject} from './life-schema.ts';
import {isAiIntakeOperation} from './ai-intake-input.ts';

// OS-F11 Part K: the transport for the AI intake connector tool. Authorization, the grant, rate
// limiting, the operation and its audit receipt happen in the database, as for Research. The tool
// does not exist for an owner until the aiIntake flag is on.
const sqlOperation = {start:'runs_start',next:'intake_next',annotate:'intake_annotate',watch:'watches_update',tag:'tags_suggest',
  propose:'propose',finish:'runs_finish',decide:'decide'} as const;
type AiAudit = 'denied'|'expired'|'refused'|'failed'|'invalid_arguments';

const sql = (operation: string|null) => operation && isAiIntakeOperation(operation) ? sqlOperation[operation] : operation;

export async function admitAiIntake(db: LifeDatabase, caller: OAuthCaller, key: string, operation: string|null,
  validArguments: boolean, signal: AbortSignal): Promise<LifeAdmission> {
  const {outcome} = await lifeRpc(db,'life_ai_admit',{
    ...lifeCallerArgs(caller),p_request_key:key,p_operation:sql(operation),p_valid_arguments:validArguments,
  },signal);
  if (outcome === 'allowed' || outcome === 'denied' || outcome === 'invalid_arguments' || outcome === 'rate_limited') return outcome;
  throw new Error('Invalid AI intake admission receipt');
}

export async function recordAiIntakeDenial(db: LifeDatabase, caller: OAuthCaller, key: string, operation: string|null,
  outcome: AiAudit, signal: AbortSignal): Promise<boolean> {
  const {recorded} = await lifeRpc(db,'life_ai_record_denial',{
    p_owner:caller.owner,p_oauth_client:caller.client,p_request_key:key,p_operation:sql(operation),p_outcome:outcome,
  },signal);
  return recorded === true;
}

/** One database transaction serves, audits and answers. A refusal carries its reason; nothing else leaks. */
export async function callAiIntake(db: LifeDatabase, caller: OAuthCaller, key: string, args: JsonObject,
  signal: AbortSignal): Promise<LifeCallResult> {
  const operation = args.op;
  if (!isAiIntakeOperation(operation)) throw new Error('Unknown AI intake operation');
  const data = isObject(args.data) ? args.data : {};
  const receipt = await lifeRpc(db,'life_ai_mcp',{
    ...lifeCallerArgs(caller),p_request_key:key,p_operation:sqlOperation[operation],
    p_args:{...data,...(typeof args.run_id === 'string' ? {run_id:args.run_id} : {})},
  },signal);
  if (receipt.ok === true && isObject(receipt.value)) return {value:receipt.value};
  if (receipt.ok === false && receipt.code === 'denied') return {code:'denied'};
  if (receipt.ok === false && receipt.code === 'refused') {
    return {code:'refused',details:{reason:typeof receipt.reason === 'string' ? receipt.reason : 'refused'}};
  }
  throw new Error('Invalid AI intake serving receipt');
}
