import type {PlanResource, PlanRevision} from '../contracts'
import type {RunSource} from '../data/habits/registry'
import {resolveGoal, type Revision} from './rules'

export type LinkedPlan = {task: string; plan: PlanRevision; enabled: boolean}
export type Catalog = {goals: readonly Revision[]; plans: readonly LinkedPlan[]}

export function matches(source: RunSource, item: LinkedPlan) {
  return item.task === source.task && item.plan.plan_id === source.plan && item.plan.revision === source.revision
}

/** A resource points at a specific immutable goal rule, never a display
 * name. The goal digest already covers its ID, sources and conditions. */
export function goalRef(goal: Revision) {
  return 'g' + goal.bindings[0].digest.slice(0,63)
}
export function goalResource(alias: string, goal: Revision): PlanResource {
  return {alias, kind:'goal', version:goal.version, grant_ref:goalRef(goal), ports:[]}
}
export function goalTrigger(plan: PlanRevision) {
  const t = plan.trigger
  return t.kind === 'goal' ? plan.resources.find(r => r.kind === 'goal' && r.alias === t.alias) : undefined
}
export function identifies(resource: PlanResource, goal: Revision) {
  return resource.kind === 'goal' && goalRef(goal) === resource.grant_ref && goal.version === resource.version
}

/** Collapse immutable revisions to a logical identity for cycle detection.
 * Historical pins are still resolved against their exact revision. */
export function assertAcyclic({goals, plans}: Catalog, candidate?: Revision | LinkedPlan) {
  const allGoals = candidate && 'bindings' in candidate ? [...goals,candidate] : goals
  const allPlans = candidate && 'plan' in candidate ? [...plans,candidate] : plans
  const edges = new Map<string, Set<string>>()
  const edge = (from: string, to: string) => {
    if (!edges.has(from)) edges.set(from,new Set())
    edges.get(from)!.add(to)
  }
  const workflow = (task: string, plan: string) => 'plan:' + task + ':' + plan
  for (const goal of allGoals) {
    for (const binding of goal.bindings) {
      if (binding.measure !== 'run.summary') continue
      const s = binding.source
      if (goal === candidate && !allPlans.some(p => matches(s,p))) throw Error('Choose an available workflow revision.')
      edge('goal:' + goal.id,workflow(s.task,s.plan))
    }
  }
  for (const entry of allPlans) {
    const input = goalTrigger(entry.plan)
    if (!input) {
      if (entry === candidate && entry.plan.trigger.kind === 'goal') throw Error('Choose a goal before publishing.')
      continue
    }
    const targets = allGoals.filter(g => identifies(input,g))
    if (entry === candidate) {
      const current = targets.length === 1 && resolveGoal(allGoals.filter(g => g.id === targets[0].id), Date.now())?.rule
      if (!current || current.paused || !identifies(input,current)) throw Error('Choose an available goal revision.')
    }
    for (const goal of targets) edge(workflow(entry.task,entry.plan.plan_id),'goal:' + goal.id)
  }
  const complete = new Set<string>(), visiting = new Set<string>()
  function visit(id: string) {
    if (visiting.has(id)) throw Error('A goal cannot depend on a workflow that it starts, even through another goal.')
    if (complete.has(id)) return
    visiting.add(id)
    for (const next of edges.get(id) ?? []) visit(next)
    visiting.delete(id)
    complete.add(id)
  }
  for (const id of edges.keys()) visit(id)
}
