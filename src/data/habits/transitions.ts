import {isFlagOn} from '../../flags'
import type {GoalResult} from '../../habits/evaluate'
import {assertAcyclic, goalRef, goalTrigger, identifies} from '../../habits/links'
import {period, resolveGoal, type Revision} from '../../habits/rules'
import {validatePlan} from '../../workflows/plan'
import {listWorkflowHosts, type HostStatus} from '../../workflows/hosts'
import {authGeneration,authOwner} from '../authBoundary'
import {workflowStore, type WorkflowOccurrence} from '../workflows'
import {ownerCatalog, type OwnerCatalog} from './workflowLinks'

export type Cause = 'clock' | 'correction' | 'backfill' | 'restore'
const reasons = {
  pending:'Checking current grants', started:'Start registered', replay:'Already considered this transition',
  correction:'Correction only', backfill:'Historical period', restore:'Reopened history',
  stale:'Live period unavailable', disabled:'Feature off', unavailable:'No eligible trigger',
  declined:'No current grant', uncertain:'Check run history before continuing', cycle:'Linked rules need review',
} as const
export type Reason = keyof typeof reasons
export function explain(reason: Reason) { return reasons[reason] }
type Event = {key:string; at:number; reason:Reason}
type Target = {
  catalog: () => Promise<OwnerCatalog>
  hosts: () => Promise<HostStatus[]>
  start: (task: string, occurrence: WorkflowOccurrence) => Promise<string>
}
const live: Target = {
  catalog: ownerCatalog, hosts:listWorkflowHosts,
  start:(task,occurrence) => workflowStore(task).start(occurrence),
}

function keyOf(rule: Revision, result: GoalResult) {
  return [goalRef(rule),rule.version,result.period.startOn,result.period.endOn,result.status].join('.')
}

/** Device-local reasons only. No input, result value, argument or receipt.
 * The server's unique scheduled occurrence is the final cross-device fence. */
function journal(owner: string, storage: Storage) {
  const key = 'lemma.goal-transitions.v1.' + encodeURIComponent(owner)
  function read(): Event[] {
    const value = JSON.parse(storage.getItem(key) ?? '[]')
    if (!Array.isArray(value) || value.length > 256 ||
        !value.every(e => e && typeof e.key === 'string' && e.key.length <= 128 &&
          Number.isSafeInteger(e.at) && Object.hasOwn(reasons,e.reason))) throw Error('History unavailable.')
    return value
  }
  function add(id: string, reason: Reason) {
    storage.setItem(key,JSON.stringify([...read().slice(-255),{key:id,reason,at:Date.now()}]))
    return reason
  }
  return {read,add}
}

export function lastTransition(rule: Revision, result: GoalResult): Reason | undefined {
  const owner = authOwner()
  if (!owner) return
  try { return journal(owner,localStorage).read().reverse().find(e => e.key === keyOf(rule,result))?.reason }
  catch { return undefined }
}

export async function deliverTransition(rule: Revision, previous: GoalResult | undefined,
  result: GoalResult, cause: Cause, active: () => boolean, target: Target = live,
  storage = localStorage): Promise<Reason> {
  const owner = authOwner(), generation = authGeneration()
  if (!owner || !active()) return 'stale'
  const current = () => owner === authOwner() && generation === authGeneration() && active()
  const enabled = () => isFlagOn('workflows') && isFlagOn('habitGoals') && isFlagOn('workflowHosts')
  const key = keyOf(rule,result)
  const log = journal(owner,storage)
  const record = (reason: Reason) => current() ? log.add(key,reason) : 'stale' as const
  if (result.id !== rule.id || result.version !== rule.version || !result.closed ||
      !['met','missed'].includes(result.status)) return 'stale'
  if (cause !== 'clock') return record(cause)
  const window = period(rule,result.period.day)
  const fresh = () => current() && enabled() && !rule.paused && Date.now() >= window.end &&
    Date.now() - window.end < 60_000 && window.start === result.period.start && window.end === result.period.end
  if (!enabled()) return record('disabled')
  if (!fresh() || !previous || previous.closed || previous.id !== rule.id || previous.version !== rule.version ||
      previous.controlVersion !== result.controlVersion ||
      previous.period.start !== window.start || previous.period.end !== window.end ||
      !['open','within','at-or-above'].includes(previous.status)) return record('stale')
  if (log.read().some(e => e.key === key && ['pending','started','uncertain'].includes(e.reason))) return record('replay')
  // Reserve synchronously before looking up any asynchronous authority.
  record('pending')
  let attempted = false
  try {
    const catalog = await target.catalog()
    try { assertAcyclic(catalog) } catch { return record('cycle') }
    // The final instant inside the closing period may still use the prior
    // calendar. A control change since the open result requires fresh evidence.
    const selected = resolveGoal(catalog.goals.filter(g => g.id === rule.id), window.end - 1)
    if (!selected || selected.rule.version !== rule.version || goalRef(selected.rule) !== goalRef(rule) ||
        selected.controlVersion !== result.controlVersion || selected.rule.paused || !fresh()) return record('stale')
    const matching = catalog.plans.filter(({plan,enabled}) => {
      const input = goalTrigger(plan)
      return enabled && !!input && identifies(input,rule) && plan.trigger.kind === 'goal' &&
        plan.trigger.transition === result.status && plan.input_schema.length === 0
    })
    if (!matching.length) return record('unavailable')
    const hosts = await target.hosts()
    for (const entry of matching) {
      const {plan} = validatePlan(entry.plan)
      const task = catalog.tasks.find(t => t.task_ref === entry.task)
      const verified = hosts.filter(h => h.task_ref === entry.task && h.state === 'verified' &&
        Date.parse(h.expires_at) > Date.now())
      if (!task?.participant_ref || verified.length !== 1 || !fresh()) continue
      const due_ms = Date.now()
      const grant_expires_ms = Math.min(Date.parse(verified[0].expires_at),Date.parse(task.retention_until),
        due_ms + plan.budgets.deadline_ms)
      if (!(grant_expires_ms > due_ms)) continue
      attempted = true
      await target.start(entry.task,{scheduled:true,plan_id:plan.plan_id,revision:plan.revision,
        slot:key,due_ms,grant_expires_ms,participant:task.participant_ref,
        binding_id:verified[0].binding_id,input_ref:'transition_' + crypto.randomUUID()})
    }
    return record(attempted ? 'started' : 'declined')
  } catch { return record(attempted ? 'uncertain' : 'declined') }
}
