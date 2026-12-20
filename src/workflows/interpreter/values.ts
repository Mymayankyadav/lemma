import type { PlanBinding, PlanPort, PlanPredicate, PlanSource } from '../../contracts/index.ts'
import type { Checkpoint, Values, Value } from './model.ts'

export function sampleError(ports: readonly PlanPort[], values: Values): 'missing' | 'invalid' | null {
  if (!values || typeof values !== 'object' || Array.isArray(values)) return 'invalid'
  for (const port of ports) {
    if (!Object.hasOwn(values, port.name)) return 'missing'
    const sample = values[port.name]
    if (sample === null) continue
    if (port.value_type === 'number' ? !Number.isFinite(sample)
      : port.value_type === 'boolean' ? typeof sample !== 'boolean'
      : typeof sample !== 'string' || (port.value_type !== 'text' && !sample)) return 'invalid'
  }
  return Object.keys(values).length === ports.length ? null : 'invalid'
}

export function lookup(cp: Checkpoint, source: PlanSource): Value | undefined {
  if (source.kind === 'iteration') return cp.frames.find(frame => frame.node_id === source.node_id)?.pass
  const values = source.kind === 'input' ? cp.inputs : cp.values[source.node_id]
  return values && Object.hasOwn(values, source.port) ? values[source.port] : undefined
}

export function bind(cp: Checkpoint, fields: readonly PlanBinding[]): Values | null {
  const pairs: [string, Value][] = []
  for (const { name, source } of fields) {
    const value = lookup(cp, source)
    if (value == null) return null
    pairs.push([name, value])
  }
  return Object.fromEntries(pairs)
}

export function evaluate(cp: Checkpoint, test: PlanPredicate, left = test.left): boolean | null {
  const a = lookup(cp, left)
  const b = test.right && lookup(cp, test.right)
  if (a == null || (test.right && b == null)) return null
  switch (test.compare) {
    case 'is_true': return a === true
    case 'is_false': return a === false
    case 'eq': return a === b
    case 'ne': return a !== b
    case 'lt': return Number(a) < Number(b)
    case 'le': return Number(a) <= Number(b)
    case 'gt': return Number(a) > Number(b)
    case 'ge': return Number(a) >= Number(b)
  }
}
