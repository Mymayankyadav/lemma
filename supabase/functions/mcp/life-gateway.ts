import {embedText} from '../embed/model.ts';
import {lifeErrors, type LifeAdmission, type LifeAuditOperation, type LifeCallResult, type LifeErrorCode,
  type LifeTerminalDenial, type LifeTool, type OAuthCaller} from './life-profile.ts';
import {isObject, type JsonObject} from './life-schema.ts';

type RpcResult = PromiseLike<{data: unknown; error: unknown}>;
export type LifeDatabase = {
  rpc(name: string, args: JsonObject): RpcResult & {abortSignal?(signal: AbortSignal): RpcResult};
};

export function lifeCallerArgs(caller: OAuthCaller) {
  return {p_owner: caller.owner, p_oauth_client: caller.client, p_auth_session: caller.session, p_expires_at: caller.expiresAt};
}

export async function lifeRpc(db: LifeDatabase, name: string, args: JsonObject, signal: AbortSignal) {
  const request = db.rpc(name, args);
  const {data, error} = await (request.abortSignal?.(signal) ?? request);
  if (error || !isObject(data)) throw new Error('Life transaction failed');
  return data;
}

export function lifeOutcome(data: JsonObject): LifeCallResult {
  if (isObject(data.value)) return {value: data.value};
  if (typeof data.code === 'string' && Object.hasOwn(lifeErrors, data.code)) return {
    code: data.code as LifeErrorCode,
    ...(isObject(data.details) ? {details: data.details} : {}),
  };
  throw new Error('Invalid Life transaction receipt');
}

export async function registeredLifeClient(db: LifeDatabase, caller: OAuthCaller, signal: AbortSignal): Promise<boolean> {
  const {registered} = await lifeRpc(db, 'life_mcp_registered', {p_owner:caller.owner,p_oauth_client:caller.client}, signal);
  if (typeof registered !== 'boolean') throw new Error('Invalid Life client registration');
  return registered;
}

export async function admitLife(db: LifeDatabase, caller: OAuthCaller, key: string,
  {tool,operation,lookupStatus = false}: LifeAuditOperation,
  validArguments: boolean, stop: boolean, signal: AbortSignal): Promise<LifeAdmission> {
  const {outcome} = await lifeRpc(db, 'life_mcp_admit', {
    ...lifeCallerArgs(caller), p_request_key: key, p_tool: tool, p_valid_arguments: validArguments, p_stop: stop,
    p_operation: operation, p_lookup_status: lookupStatus,
  }, signal);
  if (outcome === 'allowed' || outcome === 'denied' || outcome === 'invalid_arguments' || outcome === 'rate_limited') return outcome;
  throw new Error('Invalid Life admission receipt');
}

export async function recordLifeDenial(db: LifeDatabase, caller: OAuthCaller, key: string,
  {tool,operation,lookupStatus = false}: LifeAuditOperation, outcome: LifeTerminalDenial, signal: AbortSignal): Promise<boolean> {
  const {recorded} = await lifeRpc(db, 'life_mcp_record_denial', {
    p_owner: caller.owner, p_oauth_client: caller.client, p_request_key: key, p_tool: tool,
    p_operation: operation, p_lookup_status: lookupStatus, p_outcome: outcome,
  }, signal);
  if (typeof recorded !== 'boolean') throw new Error('Invalid Life denial receipt');
  return recorded;
}

/** Keep authorization, the operation and its receipt in one database call. */
export async function callLife(db: LifeDatabase, caller: OAuthCaller, key: string, tool: LifeTool, args: JsonObject,
  signal: AbortSignal, vectorize = embedText): Promise<LifeCallResult> {
  const query = args.query;
  const memorySearch = tool === 'life_search' && Array.isArray(args.kinds) && args.kinds.length === 1 && args.kinds[0] === 'memory';
  const embedding = memorySearch && typeof query === 'string' && !signal.aborted ? await vectorize(query.trim()).catch(() => null) : null;
  const outcome = lifeOutcome(await lifeRpc(db, 'life_mcp_call', {
    ...lifeCallerArgs(caller), p_request_key: key, p_tool: tool, p_args: args,
    ...(embedding ? {p_embedding: embedding} : {}),
  }, signal));
  if (tool !== 'life_get' || args.part !== 'body' || !('value' in outcome)) return outcome;
  const {item} = outcome.value;
  if (!isObject(item) || item.kind !== 'collection' || !Array.isArray(item.rows)) return outcome;

  const rows = item.rows.map((row: unknown) => {
    if (!isObject(row)) return row;
    const {data, number_text} = row;
    if (!isObject(data) || !isObject(number_text)) return row;
    // PostgREST decodes numeric cells as doubles. The generated decimal text
    // is the exact value, and the map continues to identify the numeric cells.
    const exact = Object.entries(number_text).filter(([key,value]) =>
      typeof value === 'string' && Object.hasOwn(data,key) && typeof data[key] === 'number');
    return {...row, data: {...data, ...Object.fromEntries(exact)}};
  });
  return {value: {...outcome.value, item: {...item, rows}}};
}
