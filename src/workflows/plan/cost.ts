import type { PlanBlock, PlanBudgets, PlanNode } from '../../contracts/index.ts'
import { requirePlan } from './wire.ts'

export type PlanCost = Omit<PlanBudgets, 'deadline_ms' | 'repairs_per_failure'>
const empty: PlanCost = {
  steps: 0, loop_passes: 0, agent_calls: 0, read_retries: 0,
  reads: 0, captures: 0, approvals: 0, writes: 0, notifications: 0,
}
const counters = Object.keys(empty) as (keyof PlanCost)[]
type PathCost = PlanCost | undefined
// Keep terminal paths separate. An early End never pays for the suffix,
// and mutually exclusive branches share their allowance.
type Paths = { next?: PlanCost; ended?: PlanCost }

function combine(a: PlanCost, b: PlanCost, op: (x: number, y: number) => number): PlanCost {
  const result = { ...empty }
  for (const key of counters) result[key] = op(a[key], b[key])
  return result
}

function max(a: PathCost, b: PathCost): PathCost {
  return a && b ? combine(a, b, Math.max) : a ?? b
}

function add(a: PathCost, b: PathCost): PathCost {
  return a && b && combine(a, b, (x, y) => x + y)
}

function visit(node: PlanNode): Paths {
  const step = { ...empty, steps: 1 }
  switch (node.kind) {
    case 'end': return { ended: step }
    case 'branch': {
      const yes = blockCost(node.then_block)
      const no = blockCost(node.else_block)
      return { next: add(step, max(yes.next, no.next)), ended: add(step, max(yes.ended, no.ended)) }
    }
    case 'repeat': {
      const body = blockCost(node.body)
      const fixed = node.rule.kind === 'fixed'
      const count = node.rule.kind === 'fixed' ? node.rule.count : node.max_passes
      let next: PathCost = step // initial test, including fixed count zero
      let ended: PathCost
      for (let pass = 0; pass < count && next; pass++) {
        const enter = add(next, { ...empty, loop_passes: 1 })
        ended = max(ended, add(enter, body.ended))
        next = add(add(enter, body.next), step) // retest, including the exit
      }
      return { next: fixed ? next : max(step, next), ended }
    }
    // Reserve the full group, even on an early match or a missing page.
    case 'group': step.reads += 5; break
    case 'observe':
      step.read_retries = node.retries
      step.steps += node.retries
      if (node.effect === 'capture') step.captures++
      else step.reads += 1 + node.retries
      break
    case 'parallel': step.agent_calls = node.assignments.length; break
    case 'consult': step.agent_calls++; break
    case 'request_approval': step.approvals++; break
    case 'write': step.writes++; break
    case 'notify': step.notifications++; break
  }
  return { next: step }
}

function blockCost(block: PlanBlock): Paths {
  let next: PathCost = empty
  let ended: PathCost
  for (const node of block.nodes) {
    requirePlan(next, node.node_id, 'Unreachable step')
    const paths = visit(node)
    ended = max(ended, add(next, paths.ended))
    next = add(next, paths.next)
  }
  return { next, ended }
}

export function checkCosts(root: PlanBlock, budgets: PlanBudgets): PlanCost {
  const { ended, next } = blockCost(root)
  requirePlan(ended && !next, '$.root', 'Every path must end explicitly')
  for (const key of counters) {
    requirePlan(ended[key] <= budgets[key], '$.budgets.' + key, 'Worst-case cost is ' + ended[key])
  }
  return Object.freeze(ended)
}
