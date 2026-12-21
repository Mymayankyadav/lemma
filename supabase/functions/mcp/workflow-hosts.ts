import { routineRef } from '../../../src/workflows/routines/handles.ts'
import { readProposal, readShareScope } from '../../../src/workflows/hosts/proposal.ts'
import { driveRpc } from './drive/records.ts'
import { lifeCallerArgs, type LifeDatabase } from './life-gateway.ts'
import type { LifeAdmission, LifeCallResult, LifeTerminalDenial, OAuthCaller } from './life-profile.ts'
import { isObject, matchesInput, type JsonObject } from './life-schema.ts'
import { workflowTools, type WorkflowTool } from './workflow-input.ts'

export async function admitWorkflow(db: LifeDatabase, caller: OAuthCaller, key: string,
  tool: WorkflowTool, valid: boolean, signal: AbortSignal): Promise<LifeAdmission> {
  const result = await driveRpc(db,'workflow_host_admit',{
    ...lifeCallerArgs(caller), p_request_key: key, p_tool: tool, p_valid: valid,
  },signal)
  if (result === 'allowed' || result === 'invalid_arguments' || result === 'rate_limited' || result === 'denied') return result
  throw new Error('Invalid workflow admission')
}

export async function recordWorkflowDenial(db: LifeDatabase, caller: OAuthCaller, key: string,
  outcome: LifeTerminalDenial, signal: AbortSignal) {
  return await driveRpc(db,'workflow_host_denial',{
    p_owner: caller.owner, p_oauth_client: caller.client, p_request_key: key, p_outcome: outcome,
  },signal) === true
}

export async function callWorkflow(db: LifeDatabase, caller: OAuthCaller, key: string, tool: WorkflowTool,
  args: JsonObject, signal: AbortSignal): Promise<LifeCallResult> {
  if (routineRef(args.result_ref) || !matchesInput(workflowTools[tool].inputSchema,args)) return { code: 'refused' }
  if (tool === 'workflow.report' && 'proposal' in args) {
    const {proposal, ...lease} = args
    const reply = readProposal(proposal)
    const value = await driveRpc(db,'action_bar_report',{
      ...lifeCallerArgs(caller),p_request_key:key,p_args:lease,p_reply:reply,p_reason:reply ? null : 'malformed',
    },signal)
    return isObject(value) && !routineRef(value.input_ref) ? {value} : {code:'denied'}
  }
  const pickup = tool === 'workflow.claim' && isObject(args.pickup) ? args.pickup : null
  const value = pickup ? await driveRpc(db,'action_bar_pickup_claim',{
    ...lifeCallerArgs(caller), p_request_key: key, p_args: args,
  },signal) : await driveRpc(db,'workflow_host_call',{
    ...lifeCallerArgs(caller), p_request_key: key, p_tool: tool, p_args: args,
  },signal)
  if (!isObject(value) || routineRef(value.input_ref)) return { code: 'denied' }
  if (pickup && (!isObject(value) || (value.status !== 'idle' && value.status !== 'backoff' &&
    (value.status !== 'claimed' || value.kind !== 'consult' || value.request_id !== pickup.request_id ||
      value.input_ref !== pickup.request_id || typeof value.epoch !== 'number')))) return {code:'denied'}
  if (tool === 'workflow.claim' && isObject(value) && value.kind === 'consult' && value.status === 'claimed' &&
    typeof value.request_id === 'string' && value.request_id === value.input_ref && typeof value.epoch === 'number') {
    const row = await driveRpc(db,'action_bar_payload',{
      ...lifeCallerArgs(caller),p_request_key:key,p_binding:args.binding_id,p_id:value.request_id,p_lease:value.lease_id,
    },signal)
    const scope = readShareScope(row,value.request_id,value.epoch)
    return scope ? {value:{...value,scope}} : {code:'denied'}
  }
  return { value }
}
