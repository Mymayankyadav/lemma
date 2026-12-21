import { testPackage } from '../../../src/data/widgets/package.ts'
import { evaluateRequest } from '../../../src/widgets/calculation/evaluate.ts'
import { driveRpc } from './drive/records.ts'
import { lifeCallerArgs, type LifeDatabase } from './life-gateway.ts'
import type { LifeAdmission, LifeCallResult, LifeTerminalDenial, OAuthCaller } from './life-profile.ts'
import { matchesInput, type JsonObject } from './life-schema.ts'
import { widgetTool } from './widget-input.ts'

export async function admitWidget(db: LifeDatabase, caller: OAuthCaller, key: string, valid: boolean,
  signal: AbortSignal): Promise<LifeAdmission> {
  const admission = await driveRpc(db,'widget_admit',{
    ...lifeCallerArgs(caller), p_request_key:key, p_valid:valid,
  },signal)
  if (admission==='allowed' || admission==='denied' || admission==='rate_limited' || admission==='invalid_arguments') return admission
  throw new Error('Invalid proposal admission')
}

export async function widgetDenial(db: LifeDatabase, caller: OAuthCaller, key: string,
  outcome: LifeTerminalDenial, signal: AbortSignal) {
  return await driveRpc(db,'widget_denial',{
    p_owner:caller.owner, p_oauth_client:caller.client, p_request_key:key, p_outcome:outcome,
  },signal) === true
}

export async function proposeWidget(db: LifeDatabase, caller: OAuthCaller, key: string,
  args: JsonObject, signal: AbortSignal): Promise<LifeCallResult> {
  if (!matchesInput(widgetTool.inputSchema,args) || typeof args.package !== 'string') return {code:'denied'}
  let tested
  try {
    // The edge interpreter processes only compiled synthetic fixtures. Browser
    // decisions independently repeat them in isolated OS-L78 module workers.
    tested = await testPackage(args.package, async request => {
      signal.throwIfAborted()
      return evaluateRequest(request)
    })
  } catch {
    signal.throwIfAborted()
    return {code:'denied'}
  }
  const { id, revision, digest, passed, source } = tested
  const saved = await driveRpc(db,'widget_propose',{
    ...lifeCallerArgs(caller), p_request_key:key, p_source:source, p_digest:digest, p_passed:passed,
  },signal)
  if (saved !== true) return {code:'denied'}
  // Return no projection, bindings, owner information or signature.
  return {value:{status:'awaiting_owner',id,revision,digest,passed}}
}
