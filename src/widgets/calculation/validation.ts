import {LIMITS, UNITS, tooLarge, type CalculationError, type Scalar, type Unit} from './types.ts'

export class Rejected {
  readonly code: CalculationError
  constructor(code: CalculationError) { this.code = code }
}

export function reject(code: CalculationError): never {
  throw new Rejected(code)
}

export class Budget {
  private readonly start = performance.now()
  private nodes = 0
  steps = 0

  tick() {
    if (++this.steps > LIMITS.steps) reject('step_limit')
    this.checkTime()
  }

  node(depth: number) {
    if (depth > LIMITS.depth) reject('depth_limit')
    if (++this.nodes > LIMITS.nodes) reject('input_limit')
    this.tick()
  }

  checkTime() {
    if (performance.now() - this.start >= LIMITS.milliseconds) reject('timeout')
  }
}

// Limit nesting before parsing. Count object members to detect duplicate JSON keys,
// including escaped versions of the same name that JSON.parse would silently replace.
function countMembers(text: string): number {
  let quoted = false, depth = 0, members = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted && ch === '\\') i++
    else if (ch === '"') quoted = !quoted
    else if (!quoted) {
      if (ch === '{' || ch === '[') {
        if (++depth > LIMITS.depth + 1) reject('depth_limit')
      } else if (ch === '}' || ch === ']') depth--
      else if (ch === ':') members++
    }
  }
  return members
}

export function parse(text: string, source: boolean): unknown {
  const code = source ? 'invalid_source' : 'invalid_input'
  if (typeof text !== 'string') reject(code)
  if (tooLarge(text, source ? LIMITS.sourceBytes : LIMITS.inputBytes)) reject('input_limit')
  const members = countMembers(text)
  let value: unknown
  try { value = JSON.parse(text) } catch { return reject(code) }
  if (members !== countMembers(JSON.stringify(value))) reject(code)
  return value
}

export function record(value: unknown, fields?: string[], code: CalculationError = 'invalid_tree'): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) reject(code)
  if (fields && (Object.keys(value).length !== fields.length || !fields.every(k => Object.hasOwn(value, k)))) reject(code)
  return value as Record<string, unknown>
}

export function unit(value: unknown): Unit {
  if (!UNITS.some(name => value === name)) reject('invalid_type')
  return value as Unit
}

export function validateScalar(value: unknown, unit: Unit, nullable: boolean): Scalar {
  if (value === null) {
    if (!nullable) reject('missing_data')
    return null
  }
  if (unit === 'boolean') {
    if (typeof value !== 'boolean') reject('invalid_type')
  } else if (unit === 'text') {
    if (typeof value !== 'string') reject('invalid_type')
    if (tooLarge(value, LIMITS.textBytes)) reject('input_limit')
  } else {
    if (typeof value !== 'number') reject('invalid_type')
    if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) reject('invalid_number')
    if ((unit === 'minor_inr' || unit === 'count') && !Number.isSafeInteger(value)) reject('invalid_number')
  }
  return value as Scalar
}
