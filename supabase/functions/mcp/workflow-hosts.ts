import { routineRef } from '../../../src/workflows/routines/handles.ts'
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
  const value = await driveRpc(db,'workflow_host_call',{
    ...lifeCallerArgs(caller), p_request_key: key, p_tool: tool, p_args: args,
  },signal)
  return isObject(value) && !routineRef(value.input_ref) ? { value } : { code: 'denied' }
}
