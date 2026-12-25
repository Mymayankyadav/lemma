import type {PlanPort, PlanRevision} from '../../contracts'
import {compilePlan, simulate, type Samples, type Values} from '../../workflows/interpreter'

export type Scenario = 'sample' | 'alternate' | 'empty' | 'unavailable'

/** Fabricate handles only. No live adapter is imported or passed to simulate. */
export function sampleValues(ports: readonly PlanPort[], scenario: Scenario): Values {
  return Object.fromEntries(ports.map((p, index) => {
    if (scenario === 'unavailable') return [p.name, null]
    const first = scenario === 'sample'
    switch (p.value_type) {
      case 'boolean': return [p.name, first]
      case 'number': return [p.name, scenario === 'empty' ? 0 : (index + 1) * (first ? 1 : -1)]
      case 'text': return [p.name, scenario === 'empty' ? '' : first ? 'Example' : 'Alternate']
      default: return [p.name, 'sample-' + p.value_type]
    }
  }))
}

export function preview(plan: PlanRevision, scenario: Scenario, inputs = sampleValues(plan.input_schema, scenario)) {
  const program = compilePlan(plan)
  const samples: Record<string, Samples[string]> = Object.create(null)
  const supply = (id: string, ports: readonly PlanPort[]) => {
    const values = sampleValues(ports, scenario)
    samples[id] = Array(program.budgets.steps).fill({
      after_ms: 0, kind: 'success', values, receipt: 'simulated', approved: scenario === 'sample',
    })
  }
  for (const op of program.instructions) {
    switch (op.kind) {
      case 'group': supply(op.node_id, op.outputs); break
      case 'observe':
      case 'consult': supply(op.node_id, op.outputs); break
      case 'transform': supply(op.node_id, [op.output]); break
      case 'parallel': op.assignments.forEach(a => supply(a.assignment_id, [a.output])); break
      case 'wait':
        if (scenario === 'sample') samples[op.node_id] = Array(program.budgets.steps).fill({kind: 'signal', after_ms: 0})
        break
      case 'stage':
      case 'request_approval':
      case 'write':
      case 'notify': supply(op.node_id, []); break
    }
  }
  return simulate(program, inputs, samples)
}
