import { controlReceipt, counter, runViews, type WorkflowControlReceipt, type WorkflowRunView } from './controls'
export type { WorkflowControlReceipt, WorkflowRunView } from './controls'
import { isFlagOn } from '../../flags'
import { validatePlan, type PlanRevision } from '../../workflows/plan'
import { authGeneration, authOwner } from '../authBoundary'
import { stopNativeWorkflowMeasures } from '../habits/native'
import { getMode } from '../mode'
import { getMoneyOwnerSession } from '../money/session'

const ref = /^[A-Za-z0-9_-]{8,96}$/
const id = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/

export interface SavedWorkflow {
  plan: PlanRevision
  enabled: boolean
}

export interface WorkflowOccurrence {
  scheduled?: boolean
  plan_id: string
  revision: number
  slot: string
  due_ms: number
  participant: string
  binding_id: string
  grant_expires_ms: number
  input_ref: string
  /** Explicit phone handoff only. Omitting it keeps a reference-only start. */
  inputs?: Readonly<Record<string, string | boolean | number>>
}

/** Bind the existing isolated session to this owner and auth generation.
 * The database derives the owner independently. Stop survives flag rollback. */
export function workflowStore(task: string) {
  const owner = authOwner()
  const generation = authGeneration()
  if (!owner || !ref.test(task)) throw new Error('Workflow owner and task required')

  async function call(name: 'workflow_publish' | 'workflow_start' | 'workflow_start_inputs' | 'workflow_phone_context' | 'workflow_stop' | 'workflow_saved' | 'workflow_set_enabled' |
    'workflow_run_views' | 'workflow_set_paused' | 'workflow_control_receipt', args: Record<string, unknown>) {
    const withdrawal = name === 'workflow_stop' || name === 'workflow_run_views' || name === 'workflow_saved' ||
      (name === 'workflow_set_enabled' && args.p_enabled === false) ||
      (name === 'workflow_set_paused' && args.p_paused === true)
    function check() {
      if (getMode() !== 'live' || authOwner() !== owner || authGeneration() !== generation ||
        (!withdrawal && !isFlagOn('workflows'))) throw new Error('Workflow unavailable')
    }
    check()
    // Fence local workflow reads now. A slow or missing phone must never delay the server Stop.
    if (name === 'workflow_stop' && owner) void stopNativeWorkflowMeasures(owner, generation)
    const session = await getMoneyOwnerSession()
    check()
    if (session.owner !== owner || !session.sessionId) throw new Error('Workflow owner changed')
    session.assertCurrent()
    const { data, error } = await session.client.rpc(name, { p_task: task, ...args })
    session.assertCurrent()
    check()
    if (error) throw new Error('Workflow operation refused')
    return data as unknown
  }

  async function saved(args: Record<string, unknown>): Promise<SavedWorkflow[]> {
    const rows = await call('workflow_saved', args)
    if (!Array.isArray(rows)) throw new Error('Invalid workflow list')
    return rows.map(row => {
      if (!row || typeof row.enabled !== 'boolean') throw new Error('Invalid schedule')
      return { plan: validatePlan(row.plan).plan, enabled: row.enabled }
    })
  }

  return {
    list: () => saved({}),
    async phoneContext() {
      const row = await call('workflow_phone_context', {})
      if (row === null) return null
      if (typeof row !== 'object' || !row || !('browser_session_ref' in row) || !('participant_ref' in row) ||
        !('generation' in row) || !('expires_at' in row)) throw new Error('Invalid phone context')
      const {browser_session_ref, participant_ref, generation, expires_at} = row
      if (typeof browser_session_ref !== 'string' || !id.test(browser_session_ref) ||
          typeof participant_ref !== 'string' || !ref.test(participant_ref) || !counter(generation) || !generation ||
          typeof expires_at !== 'string' || !(Date.parse(expires_at) > Date.now())) throw new Error('Phone unavailable')
      return {browser_session_ref, participant_ref, generation, expires_at}
    },
    async read(planId: string, revision: number): Promise<SavedWorkflow | null> {
      const rows = await saved({ p_plan: planId, p_revision: revision })
      if (!rows.length) return null
      if (rows.length !== 1 || rows[0].plan.plan_id !== planId || rows[0].plan.revision !== revision) {
        throw new Error('Unexpected workflow revision')
      }
      return rows[0]
    },
    async setEnabled(planId: string, revision: number, enabled: boolean): Promise<boolean> {
      const result = await call('workflow_set_enabled', { p_plan: planId, p_revision: revision, p_enabled: enabled })
      if (result !== enabled) throw new Error('Unexpected schedule state')
      return result
    },
    async publish(data: unknown): Promise<number> {
      const { plan } = validatePlan(data)
      const revision = await call('workflow_publish', { p_plan: plan })
      if (revision !== plan.revision) throw new Error('Unexpected workflow revision')
      return revision
    },
    async start(occurrence: WorkflowOccurrence) {
      const { plan_id, revision, slot, due_ms, participant, binding_id, grant_expires_ms, input_ref } = occurrence
      if (!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(plan_id) || !Number.isSafeInteger(revision) || revision <= 0 ||
          !/^[A-Za-z0-9_.:-]{1,128}$/.test(slot) || ![participant, binding_id, input_ref].every(value => ref.test(value)) ||
          !Number.isSafeInteger(due_ms) || !Number.isSafeInteger(grant_expires_ms) ||
          grant_expires_ms <= Math.max(due_ms, Date.now())) throw new Error('Invalid workflow occurrence')
      const native = occurrence.inputs !== undefined
      const snapshot = native ? structuredClone(occurrence.inputs) : undefined
      if (native && (occurrence.scheduled || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot) ||
          Object.entries(snapshot).length > 32 || Object.entries(snapshot).some(([name,v]) =>
            !/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(name) || !(typeof v === 'boolean' ||
            typeof v === 'string' && v.trim().length > 0 && v.length <= 512 || Number.isFinite(v))))) {
        throw new Error('Invalid phone handoff')
      }
      const run = await call(native ? 'workflow_start_inputs' : 'workflow_start', {
        p_plan: plan_id, p_revision: revision, p_slot: slot, p_due: new Date(due_ms).toISOString(),
        p_participant: participant, p_binding: binding_id, p_grant_expires: new Date(grant_expires_ms).toISOString(),
        p_input_ref: input_ref, ...(native ? {p_inputs:snapshot} : {p_scheduled:occurrence.scheduled ?? false}),
      })
      if (typeof run !== 'string' || !id.test(run)) throw new Error('Invalid run receipt')
      return run
    },
    async runs(runId?: string): Promise<WorkflowRunView[]> {
      if (runId !== undefined && !id.test(runId)) throw new Error('Invalid run')
      return runViews(await call('workflow_run_views',{p_run:runId ?? null}),runId)
    },
    async setPaused(runId: string, epoch: number, version: number, paused: boolean): Promise<void> {
      if (!id.test(runId) || !counter(epoch) || !counter(version) || typeof paused!=='boolean') {
        throw new Error('Invalid workflow control')
      }
      if (await call('workflow_set_paused',{p_run:runId,p_epoch:epoch,p_version:version,p_paused:paused})!==true) {
        throw new Error('Workflow control refused')
      }
    },
    async controlReceipt(runId: string, fromVersion: number): Promise<WorkflowControlReceipt | null> {
      if (!id.test(runId) || !counter(fromVersion)) throw new Error('Invalid control request')
      const result = await call('workflow_control_receipt',{p_run:runId,p_from_version:fromVersion})
      return controlReceipt(result,runId,fromVersion)
    },
    async stop(run: string) {
      if (!id.test(run)) throw new Error('Invalid run')
      const epoch = await call('workflow_stop', { p_run: run })
      if (typeof epoch !== 'number' || !Number.isSafeInteger(epoch) || epoch < 0) throw new Error('Invalid Stop receipt')
      return epoch
    },
  }
}
