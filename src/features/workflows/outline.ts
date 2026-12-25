import type {
  PlanBinding, PlanBlock, PlanNode, PlanOperation, PlanPort, PlanPredicate,
  PlanResource, PlanResourceKind, PlanRevision, PlanSource, PlanType,
} from '../../contracts'
import {PlanError, validatePlan} from '../../workflows/plan'

export const port = (name: string, value_type: PlanType = 'text'): PlanPort => ({name, value_type, unit: 'none'})
export const title = (name: string) => name.replaceAll('_', ' ')
export type Choice = PlanPort & {source: PlanSource}
export type Change = (plan: PlanRevision) => void

export function blankPlan(name: string): PlanRevision {
  return {
    protocol_version: 3, plan_version: 1, plan_id: name, revision: 1,
    trigger: {kind: 'manual'}, input_schema: [port('ready', 'boolean')],
    output_schema: [], permitted_operations: [], resources: [],
    on_missing: 'pause', on_failure: 'pause',
    budgets: {steps: 100, loop_passes: 12, agent_calls: 4, read_retries: 2, repairs_per_failure: 1,
      reads: 12, captures: 2, approvals: 2, writes: 2, notifications: 2, deadline_ms: 3_600_000},
    root: {nodes: [
      {kind: 'start', node_id: 'start', effect: 'none'},
      {kind: 'end', node_id: 'end', effect: 'none', outputs: []},
    ]},
  }
}

export function resource(alias: string, kind: PlanResourceKind): PlanResource {
  if (kind === 'tab_group') return {alias, kind, version: 1, grant_ref: alias, ports: [port('pages','table')]}
  return {alias, kind, version: 1, grant_ref: 'grant_' + alias, ports: [port('value')]}
}

export function children(node: PlanNode): PlanBlock[] {
  if (node.kind === 'branch') return [node.then_block, node.else_block]
  return node.kind === 'repeat' ? [node.body] : []
}

export function rows(block: PlanBlock): PlanNode[] {
  return block.nodes.flatMap(node => [node, ...children(node).flatMap(rows)])
}

/** Only expose values available before this row in the active lexical path. */
export function choices(plan: PlanRevision, target: PlanNode | undefined): Choice[] {
  const available = plan.input_schema.map((p): Choice => ({...p, source: {kind: 'input', port: p.name}}))
  function walk(block: PlanBlock, inherited: Choice[]): Choice[] | undefined {
    const result = [...inherited]
    function output(id: string, p: PlanPort) {
      result.push({...p, source: {kind: 'output', node_id: id, port: p.name}})
    }
    for (const node of block.nodes) {
      if (node === target) return result
      for (const child of children(node)) {
        const scoped = [...result]
        if (node.kind === 'repeat') scoped.push({name: 'pass', value_type: 'number', unit: 'count',
          source: {kind: 'iteration', node_id: node.node_id}})
        const found = walk(child, scoped)
        if (found) return found
      }
      if (node.kind === 'group') output(node.node_id, port('pages','table'))
      if (node.kind === 'observe' || node.kind === 'consult') node.outputs.forEach(p => output(node.node_id, p))
      if (node.kind === 'transform') output(node.node_id, node.output)
      if (node.kind === 'parallel') node.assignments.forEach(a => output(a.assignment_id, a.output))
    }
    if (!target && block === plan.root) return result
  }
  return walk(plan.root, available) ?? available
}

const missing: Choice = {...port('value'), source: {kind: 'input', port: 'missing'}}
export function binding(source = missing, name = 'input'): PlanBinding {
  return {...source, name}
}
export function condition(values: Choice[]): PlanPredicate {
  return {left: (values.find(v => v.value_type === 'boolean') ?? missing).source, compare: 'is_true', on_unknown: 'pause'}
}

export const stepNames = {
  group: 'A group of pages', observe: 'Observe', transform: 'Transform', branch: 'If / otherwise', repeat: 'Repeat',
  wait: 'Wait', consult: 'Ask agent', parallel: 'Parallel assignments', stage: 'Stage document',
  request_approval: 'Request approval', write: 'Write approved version', notify: 'Notify', end: 'End path',
} as const
export type Step = keyof typeof stepNames

function wait(node_id: string): PlanNode {
  return {node_id, kind: 'wait', effect: 'wait', signal: 'time', timeout_ms: 1000, on_timeout: 'continue'}
}
export function newStep(kind: Step, plan: PlanRevision, before?: PlanNode): PlanNode {
  const nodes = rows(plan.root)
  const values = choices(plan, before)
  let n = 1
  while (nodes.some(node => node.node_id.startsWith('step' + n + '_'))) n++
  const node_id = 'step' + n + '_' + kind
  const alias = (type: PlanResourceKind) => plan.resources.find(r => r.kind === type)?.alias ?? 'missing'
  const data = plan.resources.find(r => r.kind !== 'agent' && r.kind !== 'tab_group' && r.ports.length)
  const file = plan.resources.find(r => ['file', 'workspace'].includes(r.kind))
  const stage = [...nodes].reverse().find(node => node.kind === 'stage')
  const agent = {alias: alias('agent'), inputs: [binding(values[0])], timeout_ms: 30_000}
  switch (kind) {
    case 'group': return {kind, node_id, effect: 'read', alias: alias('tab_group'),
      what: 'date', changed_only: true, until: 'all', if_missing: 'skip', afterwards: 'close'}
    case 'wait': return wait(node_id)
    case 'branch': return {kind, node_id, effect: 'none', predicate: condition(values),
      then_block: {nodes: [wait(node_id + '_yes')]}, else_block: {nodes: [wait(node_id + '_no')]}}
    case 'repeat': return {kind, node_id, effect: 'none', rule: {kind: 'fixed', count: 2},
      body: {nodes: [wait(node_id + '_body')]}, max_passes: 3, interval_ms: 0, deadline_ms: 60_000, on_limit: 'pause'}
    case 'transform': return {kind, node_id, effect: 'none', operation: 'map_fields',
      inputs: [binding(values[0])], output: port('result', 'record')}
    case 'observe': return {kind, node_id, effect: 'read', alias: data?.alias ?? 'missing',
      outputs: data ? [data.ports[0]] : [port('value')], retries: 0}
    case 'consult': return {kind, node_id, effect: 'consult', ...agent, outputs: [port('answer')], on_timeout: 'pause'}
    case 'parallel': return {kind, node_id, effect: 'consult', join: 'all', on_timeout: 'pause', timeout_ms: 30_000,
      assignments: [1, 2].map(i => ({...agent, mode: 'read_only', assignment_id: node_id + '_' + i, output: port('answer')}))}
    case 'stage': return {kind, node_id, effect: 'stage', alias: file?.alias ?? 'missing', expected_version: file?.version ?? 1,
      document: (values.find(v => v.value_type === 'document') ?? missing).source}
    case 'request_approval': return {kind, node_id, effect: 'approval', staged_by: stage?.node_id ?? 'missing',
      on_denied: 'pause', on_timeout: 'pause', timeout_ms: 60_000}
    case 'write': return {kind, node_id, effect: 'write', staged_by: stage?.node_id ?? 'missing',
      alias: stage?.alias ?? 'missing', expected_version: stage?.expected_version ?? 1,
      approved_by: [...nodes].reverse().find(node => node.kind === 'request_approval')?.node_id ?? 'missing'}
    case 'notify': return {kind, node_id, effect: 'notify',
      message: (values.find(v => v.value_type === 'text') ?? missing).source}
    case 'end': return {kind, node_id, effect: 'none', outputs: []}
  }
}

/** Replace an entire block immutably. Reorder carries the row's complete subtree. */
export function replaceRows(plan: PlanRevision, target: PlanBlock, nodes: readonly PlanNode[]): PlanRevision {
  function visit(block: PlanBlock): PlanBlock {
    if (block === target) return {nodes}
    return {nodes: block.nodes.map((node): PlanNode => {
      if (node.kind === 'branch') return {...node, then_block: visit(node.then_block), else_block: visit(node.else_block)}
      if (node.kind === 'repeat') return {...node, body: visit(node.body)}
      return node
    })}
  }
  const root = visit(plan.root)
  const permitted = new Set<PlanOperation>()
  for (const node of rows(root)) if (node.effect !== 'none' && node.effect !== 'wait') permitted.add(node.effect)
  const groups = new Set(rows(root).flatMap(n => n.kind === 'group' ? [n.alias] : []))
  const resources = plan.resources.filter(r => r.kind !== 'tab_group' || groups.has(r.alias))
  for (const alias of groups) {
    if (!resources.some(r => r.alias === alias)) resources.push(resource(alias,'tab_group'))
  }
  return {...plan, root, resources, permitted_operations: [...permitted]}
}

export function problem(plan: PlanRevision) {
  try { validatePlan(plan) } catch (e) {
    if (!(e instanceof PlanError)) return {row: '', message: 'Check the workflow structure.'}
    let row = e.path
    if (row.startsWith('$.root')) {
      let block = plan.root
      for (const match of row.matchAll(/\.nodes\[(\d+)\](?:\.(then_block|else_block|body))?/g)) {
        const node = block.nodes[Number(match[1])]
        if (!node) break
        row = node.node_id
        if (node.kind === 'repeat') block = node.body
        else if (node.kind === 'branch') block = match[2] === 'else_block' ? node.else_block : node.then_block
      }
    }
    return {row, message: e.message}
  }
}
