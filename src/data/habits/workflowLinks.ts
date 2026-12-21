import type {PlanRevision} from '../../contracts'
import {isFlagOn} from '../../flags'
import {assertAcyclic, type Catalog, type LinkedPlan} from '../../habits/links'
import {revision, type Revision} from '../../habits/rules'
import {listWorkflowTasks, type WorkflowTaskContext} from '../../workflows/hosts'
import {authGeneration, authOwner} from '../authBoundary'
import {getMode} from '../mode'
import {getMoneyOwnerSession} from '../money/session'
import {workflowStore} from '../workflows'

export function linkAccess() {
  const owner = authOwner(), generation = authGeneration()
  const current = () => !!owner && owner === authOwner() && generation === authGeneration() &&
    getMode() === 'live' && isFlagOn('workflows') && isFlagOn('habitGoals')
  if (!current()) throw Error('Sign in and enable both goals and workflows to link them.')
  return {owner: owner!, current}
}

export async function workflowOptions() {
  const {current} = linkAccess()
  const tasks = (await listWorkflowTasks()).filter(t => t.participant_ref && Date.parse(t.retention_until) > Date.now())
  const plans: LinkedPlan[] = []
  for (const context of tasks) {
    if (!current()) throw Error('Account changed.')
    const task = context.task_ref
    for (const entry of await workflowStore(task).list()) plans.push({task,...entry})
  }
  if (!current()) throw Error('Account changed.')
  return {tasks,plans}
}

export type OwnerCatalog = Catalog & {tasks: WorkflowTaskContext[]}
export async function ownerCatalog(): Promise<OwnerCatalog> {
  const {owner,current} = linkAccess()
  const session = await getMoneyOwnerSession()
  if (!current() || session.owner !== owner || !session.sessionId) throw Error('Sign in to check linked goals.')
  const {data,error} = await session.client.rpc('habit_read_goals_v2',{p_id:null})
  session.assertCurrent()
  if (error || !current() || !Array.isArray(data)) throw Error('Refresh the goal list.')
  const goals = data.map((row: {definition: Revision}) => revision(row.definition))
  const result = await workflowOptions()
  session.assertCurrent()
  if (!current()) throw Error('Account changed.')
  return {...result,goals}
}

export async function checkGoalSave(next: Revision) {
  // Pause reuses the active bindings. A paused edit or backfill can introduce a new dependency.
  if (next.control?.kind === 'pause' || !next.bindings.some(b => b.measure === 'run.summary')) return
  assertAcyclic(await ownerCatalog(),next)
}
export async function checkPlanSave(task: string, plan: PlanRevision) {
  if (plan.trigger.kind !== 'goal') return
  if (plan.input_schema.length) throw Error('Goal starts require a plan without manual inputs.')
  const graph = await ownerCatalog()
  if (!graph.tasks.some(t => t.task_ref === task)) throw Error('Refresh this task.')
  assertAcyclic(graph,{task,plan,enabled:false})
}
