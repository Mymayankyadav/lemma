import schema from '../../../contracts/v2/reader-figure.schema.json'
import type { ReaderFigureSpecV1 } from '../../contracts'

export class FigureSpecError extends Error {
  constructor(readonly field: string, message: string) {
    super(field + ': ' + message)
  }
}

type Rule = {
  readonly $ref?: string
  readonly oneOf?: readonly Rule[]
  readonly const?: string | number
  readonly enum?: readonly string[]
  readonly type?: string
  readonly properties?: Readonly<Record<string, Rule | undefined>>
  readonly required?: readonly string[]
  readonly items?: Rule
  readonly minItems?: number
  readonly maxItems?: number
  readonly minLength?: number
  readonly maxLength?: number
  readonly pattern?: string
  readonly minimum?: number
  readonly maximum?: number
}

const definitions: Readonly<Record<string, Rule>> = schema.$defs

function fail(field: string, message: string): never {
  throw new FigureSpecError(field, message)
}

function ownData(value: object, key: PropertyKey, field: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
    fail(field, 'Expected a JSON data field')
  }
  return descriptor.value
}

/** Read the closed vocabulary used by this schema and copy only checked JSON data. */
function decode(rule: Rule, value: unknown, field: string): unknown {
  if (rule.$ref) return decode(definitions[rule.$ref.slice('#/$defs/'.length)], value, field)
  if (rule.oneOf || rule.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(field, 'Expected an object')
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) fail(field, 'Expected a JSON object')
    if (rule.oneOf) {
      const kind = ownData(value, 'kind', field + '.kind')
      const variant = typeof kind === 'string' && rule.oneOf.find(({ properties }) =>
        properties?.kind?.const === kind || properties?.kind?.enum?.includes(kind))
      if (!variant) fail(field + '.kind', 'Unknown kind')
      return decode(variant, value, field)
    }

    const properties = rule.properties!
    for (const key of Reflect.ownKeys(value)) {
      const member = field + '.' + String(key)
      if (typeof key !== 'string' || !Object.hasOwn(properties, key)) fail(member, 'Unknown field')
    }
    const result: Record<string, unknown> = {}
    for (const [key, property] of Object.entries(properties)) {
      const member = field + '.' + key
      if (Object.hasOwn(value, key)) result[key] = decode(property!, ownData(value, key, member), member)
      else if (rule.required?.includes(key)) fail(member, 'Required field')
    }
    return result
  }

  if (rule.type === 'array') {
    if (!Array.isArray(value)) fail(field, 'Expected an array')
    if (value.length < (rule.minItems ?? 0) || value.length > (rule.maxItems ?? Infinity)) {
      fail(field, 'Expected ' + (rule.minItems ?? 0) + '–' + rule.maxItems + ' items')
    }
    if (Reflect.ownKeys(value).length !== value.length + 1) fail(field, 'Expected a JSON array')
    return Array.from({ length: value.length }, (_, index) => {
      const item = field + '[' + index + ']'
      return decode(rule.items!, ownData(value, index, item), item)
    })
  }
  if (rule.const !== undefined) {
    if (value !== rule.const) fail(field, 'Expected ' + rule.const)
  } else if (rule.type === 'string') {
    if (typeof value !== 'string') fail(field, 'Expected text')
    if (rule.maxLength !== undefined && value.length > rule.maxLength * 2) fail(field, 'Text is too long')
    const length = rule.maxLength === undefined && rule.minLength === undefined ? 0 : [...value].length
    if (length < (rule.minLength ?? 0) || length > (rule.maxLength ?? Infinity)) fail(field, 'Invalid text length')
    if (rule.enum && !rule.enum.includes(value)) fail(field, 'Expected one of ' + rule.enum.join(', '))
    if (rule.pattern && !new RegExp(rule.pattern).test(value)) fail(field, 'Invalid text for this field')
  } else if (rule.type === 'integer') {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < rule.minimum! || value > rule.maximum!) {
      fail(field, 'Expected an integer from ' + rule.minimum + ' to ' + rule.maximum)
    }
  } else if (rule.type === 'boolean') {
    if (typeof value !== 'boolean') fail(field, 'Expected true or false')
  } else {
    fail(field, 'Unsupported figure field')
  }
  return value
}

export function decodeFigureSpec(data: unknown): ReaderFigureSpecV1 {
  const result = decode(schema, data, '$') as ReaderFigureSpecV1
  if (new TextEncoder().encode(JSON.stringify(result)).byteLength > 64 * 1024) {
    fail('$', 'Figure exceeds 64 KB of JSON')
  }
  return result
}
