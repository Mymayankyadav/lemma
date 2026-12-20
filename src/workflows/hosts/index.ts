import { validId, validRef, type HostIdentity } from './adapters'
import { isFlagOn } from '../../flags'
import { getMode } from '../../data/mode'
import { authGeneration, authOwner } from '../../data/authBoundary'
import { getMoneyOwnerSession } from '../../data/money/session'

export interface WorkflowTaskContext {
  task_ref: string
  title: string
  participant_ref: string | null
  retention_until: string
}

async function ownerRpc(name: 'workflow_task_contexts' | 'workflow_host_status' | 'workflow_host_test' | 'workflow_host_revoke' | 'workflow_host_confirm',
  args: Record<string, unknown> = {}) {
  const owner = authOwner()
  const generation = authGeneration()
  function check() {
    if (!owner || getMode() !== 'live' || owner !== authOwner() || generation !== authGeneration() ||
      (name !== 'workflow_host_revoke' && name !== 'workflow_host_status' &&
        (!isFlagOn('workflows') || (name !== 'workflow_task_contexts' && !isFlagOn('workflowHosts'))))) {
      throw new Error('Workflow access unavailable')
    }
  }
  check()
  const session = await getMoneyOwnerSession()
  check()
  session.assertCurrent()
  if (session.owner !== owner || !session.sessionId) throw new Error('Owner changed')
  const { data, error } = await session.client.rpc(name, args)
  session.assertCurrent()
  check()
  if (error) throw new Error('Workflow access refused')
  return data as unknown
}

/** Ordinary editor contexts remain available without turning on host pickup. */
export async function listWorkflowTasks(): Promise<WorkflowTaskContext[]> {
  const data = await ownerRpc('workflow_task_contexts')
  if (!Array.isArray(data)) throw new Error('Invalid task list')
  return data.map(item => {
    if (!item || !validRef(item.task_ref) || (item.participant_ref !== null && !validRef(item.participant_ref)) ||
      typeof item.title !== 'string' || !item.title || typeof item.retention_until !== 'string' ||
      !(Date.parse(item.retention_until) > Date.now())) throw new Error('Invalid task context')
    const { task_ref, title, participant_ref, retention_until } = item
    return { task_ref, title, participant_ref, retention_until }
  })
}

export interface HostSetup extends HostIdentity {
  task_ref: string
  mode: 'pull' | 'manual'
}
export interface HostStatus extends HostSetup {
  binding_id: string
  expires_at: string
  last_success: string | null
  last_pickup: string | null
  retry_at: string | null
  deadline: string | null
  pending: number
  phone_pending: number
  state: 'testing' | 'confirm' | 'verified' | 'expired' | 'revoked' | 'unavailable'
}
function validSetup(value: HostSetup) {
  return value && ['codex','claude_code'].includes(value.provider) && ['pull','manual'].includes(value.mode) &&
    [value.task_ref,value.installation_ref,value.workspace_ref,value.host_task_ref].every(validRef)
}
export async function testHost(params: HostSetup) {
  if (!validSetup(params)) throw new Error('Invalid workspace references')
  const result = await ownerRpc('workflow_host_test', {
    p_task: params.task_ref, p_provider: params.provider, p_mode: params.mode,
    p_installation: params.installation_ref, p_workspace: params.workspace_ref, p_host_task: params.host_task_ref,
  })
  if (!validId(result)) throw new Error('Connection test unavailable')
  return result
}

export async function listWorkflowHosts(): Promise<HostStatus[]> {
  const data = await ownerRpc('workflow_host_status')
  const time = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v))
  if (!Array.isArray(data) || !data.every(row => validSetup(row) && validId(row.binding_id) &&
    ['testing','confirm','verified','expired','revoked','unavailable'].includes(row.state) && time(row.expires_at) &&
    [row.last_success,row.last_pickup,row.retry_at,row.deadline].every(v => v === null || time(v)) &&
    [row.pending,row.phone_pending].every(v => Number.isSafeInteger(v) && v >= 0) && row.phone_pending <= row.pending)) {
    throw new Error('Invalid host status')
  }
  return data
}
export async function confirmHost(binding: string, receipt: string) {
  if (!validId(binding) || !validId(receipt) ||
    await ownerRpc('workflow_host_confirm',{ p_binding: binding, p_receipt: receipt }) !== true) {
    throw new Error('Connection test refused')
  }
}
export async function revokeHost(binding: string) {
  if (!validId(binding) || await ownerRpc('workflow_host_revoke',{ p_binding: binding }) !== true) {
    throw new Error('Could not revoke workspace')
  }
}
