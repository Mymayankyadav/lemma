import type {
  PlanBinding, PlanBlock, PlanPort, PlanPredicate, PlanResource, PlanRevision,
  PlanSource, PlanStage, PlanTransform,
} from '../../contracts/index.ts'
import { checkCosts, type PlanCost } from './cost.ts'
import { decodeWire, requirePlan } from './wire.ts'

export { PlanError } from './wire.ts'
export type { PlanCost, PlanRevision }

type Ports = ReadonlyMap<string, PlanPort>
type Outputs = Map<string, Ports>
type ActiveLoops = ReadonlySet<string>

function ports(list: readonly PlanPort[], path: string): Ports {
  const result = new Map<string, PlanPort>()
  for (const port of list) {
    requirePlan(!result.has(port.name), path, 'Duplicate port')
    requirePlan(port.value_type === 'number' || port.unit === 'none', path, 'Only numbers may carry units')
    result.set(port.name, port)
  }
  return result
}

function match(a: PlanPort | undefined, b: PlanPort, path: string) {
  requirePlan(a && a.value_type === b.value_type && a.unit === b.unit, path, 'Incompatible port or unit')
}

function transform(node: PlanTransform) {
  const { operation, inputs, output, node_id } = node
  if (operation === 'map_fields') {
    requirePlan(output.value_type === 'record', node_id, 'Map produces a record of named fields')
  } else if (operation === 'filter') {
    requirePlan(inputs.length === 2 && inputs[0].value_type === 'table'
      && inputs[1].value_type === 'boolean' && output.value_type === 'table',
    node_id, 'Filter requires a table and a boolean selection')
  } else if (operation === 'combine') {
    requirePlan(inputs.length >= 2 && ['text', 'table', 'document'].includes(output.value_type),
      node_id, 'Combine requires at least two compatible sources')
    for (const input of inputs) match(input, output, node_id)
  } else {
    requirePlan(output.value_type === 'document', node_id, 'Format produces a document')
  }
}

/** Node IDs are revision-wide. Outputs are lexical. Only a loop's declared
 * feedback port can carry a value from the body to the next condition. */
function checkBindings(plan: PlanRevision) {
  const inputs = ports(plan.input_schema, '$.input_schema')
  const results = ports(plan.output_schema, '$.output_schema')
  const ids = new Set<string>()
  const aliases = new Map<string, PlanResource>()
  for (const resource of plan.resources) {
    requirePlan(!aliases.has(resource.alias), '$.resources', 'Duplicate alias')
    ports(resource.ports, resource.alias)
    aliases.set(resource.alias, resource)
  }

  function resource(alias: string | undefined, path: string, ...allowed: PlanResource['kind'][]) {
    const entry = alias && aliases.get(alias)
    requirePlan(entry && allowed.includes(entry.kind), path, 'Missing or incompatible resource alias')
    return entry
  }

  function reserve(id: string) {
    requirePlan(!ids.has(id), id, 'Duplicate node or assignment ID')
    ids.add(id)
  }

  const trigger = plan.trigger
  if (trigger.kind === 'calendar') {
    requirePlan(trigger.latest_minute >= trigger.minute_of_day, '$.trigger', 'Impossible start window')
    try {
      new Intl.DateTimeFormat('en', { timeZone: trigger.zone })
    } catch {
      requirePlan(false, '$.trigger.zone', 'Unknown time zone')
    }
  } else if (trigger.kind !== 'manual') {
    resource(trigger.alias, '$.trigger', trigger.kind)
  }

  function block(value: PlanBlock, inherited: Outputs, loops: ActiveLoops, deadline: number): Outputs {
    const outputs = new Map(inherited)
    // A staged change and its one-use approval must be bound in this block.
    // In particular, a repeated write cannot reuse a decision from outside.
    const stages = new Map<string, PlanStage>()
    const approvals = new Map<string, string>()

    function resolve(source: PlanSource, id: string, scope: Outputs = outputs): PlanPort {
      if (source.kind === 'iteration') {
        requirePlan(loops.has(source.node_id), id, 'Iteration outside repeat scope')
        return { name: source.node_id, value_type: 'number', unit: 'count' }
      }
      const from = source.kind === 'input' ? inputs : scope.get(source.node_id)
      const port = from?.get(source.port)
      requirePlan(port, id, 'Unknown, forward or out-of-scope port')
      return port
    }

    function bindings(list: readonly PlanBinding[], id: string) {
      ports(list, id)
      for (const binding of list) match(resolve(binding.source, id), binding, id)
    }

    function condition(predicate: PlanPredicate, id: string) {
      const { left, right, compare } = predicate
      const first = resolve(left, id)
      if (compare === 'is_true' || compare === 'is_false') {
        requirePlan(!right && first.value_type === 'boolean', id, 'Expected one boolean')
      } else {
        requirePlan(right, id, 'Missing comparison operand')
        match(resolve(right, id), first, id)
        requirePlan(first.value_type === 'number' ||
          (['eq', 'ne'].includes(compare) && ['text', 'boolean'].includes(first.value_type)),
        id, 'Invalid comparison for this type')
      }
      return first
    }

    for (const node of value.nodes) {
      const id = node.node_id
      reserve(id)
      if (node.effect !== 'none' && node.effect !== 'wait') {
        requirePlan(plan.permitted_operations.includes(node.effect), id, 'Operation outside permitted effects')
      }
      if ('timeout_ms' in node) requirePlan(node.timeout_ms <= deadline, id, 'Timeout exceeds enclosing deadline')
      switch (node.kind) {
        case 'start':
          requirePlan(node === plan.root.nodes[0], id, 'Start is only valid at entry')
          break
        case 'group': {
          const group = resource(node.alias, id, 'tab_group')
          const port = group.ports[0]
          requirePlan(group.ports.length === 1 && port.name === 'pages' && port.value_type === 'table',
            id, 'A group returns a single pages table')
          requirePlan(node.what === 'word' ? !!node.word?.trim() : node.word === undefined,
            id, 'Enter a word only for a word search')
          outputs.set(id, ports(group.ports, id))
          break
        }
        case 'observe': {
          const capture = node.effect === 'capture'
          const source = capture
            ? resource(node.alias, id, 'tab', 'file')
            : resource(node.alias, id, 'tab', 'file', 'workspace', 'signal', 'goal', 'approved_event')
          const allowed = ports(source.ports, id)
          for (const port of node.outputs) {
            match(allowed.get(port.name), port, id)
            requirePlan((port.value_type === 'capture') === capture, id, 'Wrong observation effect')
          }
          requirePlan(!capture || node.retries === 0, id, 'Only safe reads may retry')
          outputs.set(id, ports(node.outputs, id))
          break
        }
        case 'transform':
          bindings(node.inputs, id)
          transform(node)
          outputs.set(id, ports([node.output], id))
          break
        case 'branch':
          condition(node.predicate, id)
          block(node.then_block, outputs, loops, deadline)
          block(node.else_block, outputs, loops, deadline)
          break
        case 'repeat': {
          const { rule, deadline_ms, max_passes } = node
          requirePlan(deadline_ms <= deadline && node.interval_ms < deadline_ms, id, 'Impossible repeat deadline')
          if (rule.kind === 'fixed') requirePlan(rule.count <= max_passes, id, 'Count exceeds repeat cap')
          const body = block(node.body, outputs, new Set([...loops, id]), deadline_ms)
          if (rule.kind === 'while') {
            const seed = condition(rule.predicate, id)
            if (rule.next_left) {
              requirePlan(rule.next_left.kind === 'output' && !outputs.has(rule.next_left.node_id),
                id, 'Expected feedback from this body')
              match(resolve(rule.next_left, id, body), seed, id)
            }
          }
          break
        }
        case 'wait':
          if (node.signal === 'time' || node.signal === 'owner') {
            requirePlan(!node.alias, id, 'Unexpected wait target')
          } else if (node.signal === 'page_ready') {
            resource(node.alias, id, 'tab')
          } else if (node.signal === 'agent') {
            resource(node.alias, id, 'agent')
          } else {
            resource(node.alias, id, 'tab', 'file', 'workspace', 'signal', 'goal', 'approved_event')
          }
          break
        case 'consult':
          resource(node.alias, id, 'agent')
          bindings(node.inputs, id)
          outputs.set(id, ports(node.outputs, id))
          break
        case 'parallel':
          for (const assignment of node.assignments) {
            reserve(assignment.assignment_id)
            resource(assignment.alias, id, 'agent')
            requirePlan(assignment.timeout_ms <= node.timeout_ms, id, 'Assignment exceeds join timeout')
            bindings(assignment.inputs, id)
          }
          // Siblings cannot depend on one another. Publish together at join.
          for (const { assignment_id, output } of node.assignments) {
            outputs.set(assignment_id, ports([output], id))
          }
          break
        case 'stage':
          requirePlan(resource(node.alias, id, 'workspace', 'file').version === node.expected_version,
            id, 'Mismatched destination version')
          requirePlan(resolve(node.document, id).value_type === 'document', id, 'Expected a document')
          stages.set(id, node)
          break
        case 'request_approval':
          requirePlan(stages.has(node.staged_by), id, 'No matching staged change')
          approvals.set(id, node.staged_by)
          break
        case 'write': {
          const stage = stages.get(node.staged_by)
          requirePlan(stage && stage.alias === node.alias && stage.expected_version === node.expected_version
            && approvals.get(node.approved_by) === node.staged_by, id, 'Unmatched stage, version or decision')
          stages.delete(node.staged_by)
          approvals.delete(node.approved_by)
          break
        }
        case 'notify':
          requirePlan(resolve(node.message, id).value_type === 'text', id, 'Expected a text message')
          break
        case 'end':
          bindings(node.outputs, id)
          requirePlan(node.outputs.length === results.size, id, 'Missing result')
          for (const output of node.outputs) match(results.get(output.name), output, id)
          break
      }
    }
    return outputs
  }
  requirePlan(plan.root.nodes[0].kind === 'start', '$.root', 'Expected Start')
  block(plan.root, new Map(), new Set(), plan.budgets.deadline_ms)
}

/** Validate a draft or deserialized wire object. No grant, target or clock
 * is consulted. Neither a valid revision nor the feature flag grants access. */
export function validatePlan(data: unknown): { readonly plan: PlanRevision; readonly cost: PlanCost } {
  const plan = decodeWire(data)
  checkBindings(plan)
  return { plan, cost: checkCosts(plan.root, plan.budgets) }
}
