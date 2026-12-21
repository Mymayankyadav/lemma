import type {PlanNode, PlanRevision} from '../../contracts'
import {resolveRun, sameRun, savedPlan, stale, unresolved, type RunProjection, type RunStore} from '../../data/workflows/runModel'
import {validatePlan} from '../../workflows/plan'
import {rows} from './outline'
import {preview} from './preview'

// Compare validated JSON structurally, including object members in any key order.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    return '{' + Object.keys(obj).sort().map(key => JSON.stringify(key) + ':' + canonical(obj[key])).join(',') + '}'
  }
  return JSON.stringify(value)
}
const equal = (a: unknown, b: unknown) => canonical(a) === canonical(b)

function changes(before: readonly PlanNode[], after: readonly PlanNode[]) {
  const ids = new Set([...before, ...after].map(n => n.node_id))
  return [...ids].flatMap(id => {
    const old = before.find(n => n.node_id === id), next = after.find(n => n.node_id === id)
    const from = old && before.indexOf(old), to = next && after.indexOf(next)
    if (equal(old, next) && from === to) return []
    return [{id, before: old, after: next, from, to}]
  })
}

export function compareRepair(run: RunProjection, current: PlanRevision, proposed: PlanRevision) {
  const {plan: base} = validatePlan(current), {plan: next} = validatePlan(proposed)
  if (base.plan_id !== run.plan_id || base.revision !== run.revision ||
      next.plan_id !== base.plan_id || next.revision <= run.revision || stale(run)) throw new Error('Stale repair')
  const before = rows(base.root), after = rows(next.root)
  const index = before.findIndex(n => n.node_id === run.node_id)
  const fields = (['trigger','input_schema','output_schema','resources','permitted_operations',
    'budgets','on_missing','on_failure'] as const).filter(key => !equal(base[key], next[key]))
  const diff = changes(before, after)
  if (!diff.length && !fields.length) throw new Error('No changes')
  const samples = (['sample', 'alternate', 'unavailable'] as const).map(scenario => {
    const {checkpoint, maximum} = preview(next, scenario)
    return {scenario, state: checkpoint.status, maximum}
  })
  // Mapping is only a review aid. The device owns any change and must
  // revalidate the same revision and all grants before execution.
  const safe = run.state === 'paused' && !unresolved(run) && run.loop_path.length === 0 &&
    !fields.length && index >= 0 && after[index]?.node_id === run.node_id &&
    after[index].kind === before[index].kind &&
    equal(before.slice(0, index), after.slice(0, index)) &&
    !run.effects.some(effect => effect.node_id === run.node_id && ['stage','write','notify','approval'].includes(effect.operation))
  return {base, next, fields, diff, samples, cursor: safe ? run.node_id : null}
}

export async function reviewRepair(store: RunStore, pinned: RunProjection, revision: number) {
  const [base, next] = await Promise.all([savedPlan(store, pinned), savedPlan(store, pinned, revision)])
  const live = await resolveRun(store, pinned.run_id)
  if (!sameRun(pinned, live)) throw new Error('Run changed')
  return compareRepair(live, base, next)
}
