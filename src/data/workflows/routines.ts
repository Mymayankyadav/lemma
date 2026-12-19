import {isFlagOn} from '../../flags'
import {authGeneration, authOwner, onAccountChange} from '../authBoundary'
import {listWorkflowHosts, listWorkflowTasks, type HostStatus} from '../../workflows/hosts'
import {validId, validRef} from '../../workflows/hosts/adapters'
import type {Values} from '../../workflows/interpreter'
import {sampleError} from '../../workflows/interpreter/values'
import {validatePlan, type PlanRevision} from '../../workflows/plan'
import {validRoutineRef} from '../../workflows/routines/handles'
import {workflowStore} from './index'

type Backend = Pick<ReturnType<typeof workflowStore>, 'read' | 'start' | 'runs'>
type Access = {
  store: (task: string) => Backend
  hosts: typeof listWorkflowHosts
  tasks: typeof listWorkflowTasks
}
const connected: Access = {store: workflowStore, hosts: listWorkflowHosts, tasks: listWorkflowTasks}
type Entry = {
  owner: string; generation: number; task: string; run: string; binding: string; participant: string
  plan: PlanRevision; expires: number; values: Values
}
const pending = new Map<string, Entry>()
onAccountChange(() => pending.clear())

function current(owner: string | null, generation: number) {
  if (!owner || authOwner() !== owner || generation !== authGeneration() ||
      !isFlagOn('workflows') || !isFlagOn('workflowHosts')) throw new Error('Routine access unavailable.')
}

export function eligible(host: HostStatus, task: string) {
  return host.task_ref === task && host.state === 'verified' && validId(host.binding_id) &&
    Date.parse(host.expires_at) > Date.now()
}

async function resolve(access: Access, task: string, binding: string, plan: PlanRevision) {
  const store = access.store(task)
  const [row, tasks, hosts] = await Promise.all([
    store.read(plan.plan_id, plan.revision), access.tasks(), access.hosts(),
  ])
  if (!row || JSON.stringify(validatePlan(row.plan).plan) !== JSON.stringify(plan)) {
    throw new Error('The pinned revision or selector changed.')
  }
  const context = tasks.find(t => t.task_ref === task)
  const host = hosts.find(h => h.binding_id === binding && eligible(h, task))
  if (!context?.participant_ref || !host || !(Date.parse(context.retention_until) > Date.now())) {
    throw new Error('A current task and verified workspace are required.')
  }
  return {store, participant: context.participant_ref, until: Math.min(Date.parse(context.retention_until), Date.parse(host.expires_at))}
}

/** Each manual start binds new, owner-local arguments to an immutable
 * revision. SQL gets a random reference only. No previous start is read. */
export async function startByName(task: string, binding: string, displayed: PlanRevision,
  args: Values, access: Access = connected) {
  const owner = authOwner(), generation = authGeneration()
  current(owner, generation)
  const {plan} = validatePlan(displayed)
  const values = Object.freeze({...args})
  if (sampleError(plan.input_schema, values) || plan.input_schema.some(p => {
    const v = values[p.name]
    if (v == null) return true
    if (typeof v !== 'string') return false
    return p.value_type === 'text' ? !v.trim() || v.length > 512 : !validRef(v) || v.startsWith('rt1_')
  })) throw new Error('Fill every typed input with a fresh value.')
  const {store, participant, until} = await resolve(access, task, binding, plan)
  current(owner, generation)
  const due_ms = Date.now(), input_ref = 'rt1_' + crypto.randomUUID()
  const expires = Math.min(until, due_ms + plan.budgets.deadline_ms)
  const run = await store.start({plan_id: plan.plan_id, revision: plan.revision, slot: 'manual:' + crypto.randomUUID(),
    due_ms, participant, binding_id: binding, grant_expires_ms: expires, input_ref})
  current(owner, generation)
  if (!validId(run)) throw new Error('Invalid start receipt.')
  const retention = Math.min(300_000, expires - Date.now())
  if (retention > 0) {
    pending.set(input_ref, {owner: owner!, generation, task, run, binding, participant, plan, values, expires: Date.now() + retention})
    setTimeout(() => pending.delete(input_ref), retention)
  }
  return run
}

/** Only the trusted local runner with a matching active lease can redeem
 * owner arguments. Its policy must re-check current selectors and grants.
 * This never approves an effect. Writes still require the staged-version
 * decision in the interpreter and the authoritative Drive write check. */
export async function takeRoutineInputs(ref: string, lease: {
  task: string; run: string; binding: string; plan: string; revision: number
}, authorize: (plan: PlanRevision) => Promise<boolean>, access: Access = connected) {
  const entry = validRoutineRef(ref) && pending.get(ref)
  if (!entry || entry.task !== lease.task || entry.run !== lease.run || entry.binding !== lease.binding ||
      entry.plan.plan_id !== lease.plan || entry.plan.revision !== lease.revision) throw new Error('Inputs unavailable.')
  pending.delete(ref)
  const {owner, generation, task, binding, plan} = entry
  current(owner, generation)
  const receipt = await resolve(access, task, binding, plan)
  const rows = await receipt.store.runs(entry.run)
  const run = rows[0]
  if (rows.length !== 1 || run.run_id !== entry.run || run.revision !== plan.revision ||
      run.plan_id !== plan.plan_id || run.state !== 'running' || run.stale ||
      run.node_id !== plan.root.nodes[0].node_id || run.epoch !== 0 ||
      !(Date.parse(run.deadline) > Date.now())) throw new Error('Run no longer active.')
  current(owner, generation)
  if (receipt.participant !== entry.participant || Date.now() >= entry.expires || await authorize(plan) !== true ||
      Date.now() >= Math.min(receipt.until, entry.expires)) throw new Error('Fresh grants required.')
  current(owner, generation)
  return entry.values
}
