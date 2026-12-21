import type {PlanNode, PlanPort, PlanResource, PlanRevision, PlanSource} from '../../contracts'
import {groups, type Action} from '../../workflows/routines/trace'
import {blankPlan, port, replaceRows, resource} from './outline'

export function initialFields(trace: readonly Action[]): PlanPort[] {
  return trace.map((step, i) => ({
    name: 'input' + (i + 1), value_type: step.value_type, unit: step.unit,
  }))
}

export function propose(trace: readonly Action[], include: readonly boolean[],
  fields = initialFields(trace), name = 'New_routine') {
  const parts = groups(trace, include)
  if (!parts.length) throw new Error('Select at least one action.')
  const inputs: PlanPort[] = []
  const resources: PlanResource[] = []
  const substitutions: number[] = []
  function expand(i: number): PlanNode[] {
    const item = trace[i]
    const node_id = 'action' + (i + 1)
    const alias = 'target' + (i + 1)
    const field = fields[i]
    const source: PlanSource = {kind: 'input', port: field.name}
    const timeout_ms = 30_000
    if (item.kind !== 'wait' && item.kind !== 'observe') {
      inputs.push(field)
      substitutions.push(i)
    }
    const binding = {...field, name: 'input', source}
    switch (item.kind) {
      case 'wait': return [{node_id, kind: 'wait', effect: 'wait', signal: 'time',
        timeout_ms: item.delay, on_timeout: 'continue'}]
      case 'observe': {
        const output = {...port('reading', item.value_type), unit: item.unit}
        resources.push({...resource(alias, item.target ?? 'tab'), version: item.version, ports: [output]})
        return [{node_id, kind: 'observe', effect: 'read', alias, retries: 0, outputs: [output]}]
      }
      case 'transform': return [{node_id, kind: 'transform', effect: 'none', operation: 'map_fields',
        inputs: [binding], output: port('result', 'record')}]
      case 'consult':
        resources.push(resource(alias, 'agent'))
        return [{node_id, kind: 'consult', effect: 'consult', alias, inputs: [binding], outputs: [port('answer')],
          timeout_ms, on_timeout: 'pause'}]
      case 'notify': return [{node_id, kind: 'notify', effect: 'notify', message: source}]
      case 'branch': {
        const path = (suffix: string): PlanNode => ({node_id: node_id + suffix, kind: 'wait',
          effect: 'wait', signal: 'owner', timeout_ms, on_timeout: 'pause'})
        return [{node_id, kind: 'branch', effect: 'none',
          predicate: {left: source, compare: 'is_true', on_unknown: 'pause'},
          then_block: {nodes: [path('_yes')]}, else_block: {nodes: [path('_no')]}}]
      }
      case 'write': {
        const staged_by = node_id + '_stage', approved_by = node_id + '_approve', expected_version = item.version
        resources.push({...resource(alias, 'file'), version: expected_version})
        return [
          {node_id: staged_by, kind: 'stage', effect: 'stage', alias, expected_version, document: source},
          {node_id: approved_by, kind: 'request_approval', effect: 'approval', staged_by,
            timeout_ms: 60_000, on_denied: 'pause', on_timeout: 'pause'},
          {node_id, kind: 'write', effect: 'write', staged_by, approved_by, alias, expected_version},
        ]
      }
    }
  }
  const nodes = parts.flatMap(({index, width, count}): PlanNode[] => {
    const body = Array.from({length: width}, (_, j) => expand(index + j)).flat()
    if (count === 1) return body
    return [{node_id: 'loop' + (index + 1), kind: 'repeat', effect: 'none',
      rule: {kind: 'fixed', count}, max_passes: count, body: {nodes: body}, interval_ms: 0,
      deadline_ms: 3_600_000, on_limit: 'pause'}]
  })
  const blank: PlanRevision = {...blankPlan(name), resources, input_schema: inputs}
  const [start, end] = blank.root.nodes
  const plan = replaceRows(blank, blank.root, [start, ...nodes, end])
  const first = parts[0], last = parts[parts.length - 1]
  const uncertain = trace.some((s, i) => include[i] && s.uncertain)
  return {plan, substitutions, parts, from: first.index + 1, to: last.index + last.width * last.count,
    confidence: uncertain ? 'Low' : parts.some(p => p.count > 1) ? 'Medium' : 'High'}
}
