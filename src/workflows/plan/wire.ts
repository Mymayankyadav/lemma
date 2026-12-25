import schema from '../../../contracts/v3/workflow-plan.schema.json' with { type: 'json' }
import type { PlanRevision } from '../../contracts/index.ts'

export class PlanError extends Error {
  readonly path: string
  constructor(path: string, reason: string) {
    super(path + ': ' + reason)
    this.name = 'PlanError'
    this.path = path
  }
}

export function requirePlan(ok: unknown, path: string, reason: string): asserts ok {
  if (!ok) throw new PlanError(path, reason)
}

// Like the Reader, decode the closed subset used by our own schema. Never load
// a caller-provided schema, follow an external ref, or execute a data accessor.
type Rule = {
  $ref?: string
  type?: string
  const?: string | number
  enum?: string[]
  oneOf?: Rule[]
  properties?: Record<string, Rule | undefined>
  required?: string[]
  items?: Rule
  minItems?: number
  maxItems?: number
  uniqueItems?: boolean
  minimum?: number
  maximum?: number
  pattern?: string
  maxLength?: number
}
const definitions: Record<string, Rule> = schema.$defs

function field(value: object, key: PropertyKey, path: string): unknown {
  const entry = Object.getOwnPropertyDescriptor(value, key)
  requirePlan(entry?.enumerable && Object.hasOwn(entry, 'value'), path, 'Expected a JSON value')
  return entry.value
}

/** Make a frozen copy while applying the schema's variant tags and bounds.
 * Limit work even for cyclic in-memory drafts and deeply nested blocks. */
export function decodeWire(data: unknown): PlanRevision {
  let nodes = 0
  function decode(rule: Rule, value: unknown, path: string, depth: number): unknown {
    if (rule.$ref === '#/$defs/Node') requirePlan(++nodes <= 100, path, 'Too many plan nodes')
    if (rule.$ref === '#/$defs/Block') requirePlan(++depth <= 12, path, 'Too many nested blocks')
    if (rule.$ref) rule = definitions[rule.$ref.slice('#/$defs/'.length)]
    if (rule.oneOf) {
      requirePlan(value && typeof value === 'object', path, 'Expected a tagged object')
      const kind = field(value, 'kind', path + '.kind')
      const variant = rule.oneOf.find(v => v.properties?.kind?.const === kind)
      requirePlan(variant, path + '.kind', 'Unknown variant')
      rule = variant
    }
    if (rule.const !== undefined) {
      requirePlan(value === rule.const, path, 'Expected ' + rule.const)
    } else if (rule.type === 'object') {
      requirePlan(value && typeof value === 'object' && !Array.isArray(value), path, 'Expected an object')
      const prototype = Object.getPrototypeOf(value)
      requirePlan(prototype === null || prototype === Object.prototype, path, 'Expected a JSON object')
      const copy: Record<string, unknown> = {}
      for (const key of Reflect.ownKeys(value)) {
        const property = typeof key === 'string' && rule.properties && Object.hasOwn(rule.properties, key)
          ? rule.properties[key] : undefined
        requirePlan(typeof key === 'string' && property, path, 'Unknown property')
        const member = path + '.' + key
        copy[key] = decode(property, field(value, key, member), member, depth)
      }
      for (const key of rule.required!) requirePlan(Object.hasOwn(copy, key), path + '.' + key, 'Required field')
      return Object.freeze(copy)
    } else if (rule.type === 'array') {
      requirePlan(Array.isArray(value) && value.length >= rule.minItems! && value.length <= rule.maxItems!,
        path, 'Invalid list length')
      requirePlan(Reflect.ownKeys(value).length === value.length + 1, path, 'Expected a JSON array')
      const copy = Array.from({ length: value.length }, (_, index) => {
        const item = path + '[' + index + ']'
        return decode(rule.items!, field(value, index, item), item, depth)
      })
      if (rule.uniqueItems) requirePlan(new Set(copy).size === copy.length, path, 'Duplicate item')
      return Object.freeze(copy)
    } else if (rule.type === 'boolean') {
      requirePlan(typeof value === 'boolean', path, 'Expected a boolean')
    } else if (rule.type === 'integer') {
      requirePlan(typeof value === 'number' && Number.isInteger(value)
        && value >= rule.minimum! && value <= rule.maximum!, path, 'Integer outside bounds')
    } else if (rule.type === 'string') {
      requirePlan(typeof value === 'string', path, 'Expected text')
      if (rule.enum) requirePlan(rule.enum.includes(value), path, 'Unknown enum')
      else requirePlan(value.length <= rule.maxLength! && new RegExp(rule.pattern!).test(value), path, 'Invalid identifier')
    } else {
      throw new PlanError(path, 'Unsupported schema field')
    }
    return value
  }
  return decode(schema, data, '$', 0) as PlanRevision
}
