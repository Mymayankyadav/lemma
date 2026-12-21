/** A widget contributes data in this language only. No operation takes a property path. */
export const UNITS = [
  'none', 'count', 'seconds', 'milliseconds', 'minutes', 'minor_inr',
  'percent', 'meters', 'degrees', 'boolean', 'text',
] as const
export type Unit = typeof UNITS[number]
export type Scalar = number | boolean | string | null
export type InputType = {shape: 'scalar' | 'series'; unit: Unit; nullable: boolean}
export type ResultType = InputType | {shape: 'groups'; unit: Unit; nullable: boolean; keyUnit: Unit}
export type Group = {key: Scalar; values: Scalar[]}
export type Bindings = Record<string, {unit: Unit; value: Scalar | Scalar[]}>
export type Binary = 'add' | 'sub' | 'mul' | 'div' | 'lt' | 'lte' | 'gt' | 'gte' | 'eq'
export type Expression =
  | {op: 'literal'; unit: Unit; value: Scalar}
  | {op: 'read'; name: string}
  | {op: 'item' | 'acc'}
  | {op: Binary; left: Expression; right: Expression}
  | {op: 'if'; test: Expression; then: Expression; else: Expression}
  | {op: 'map' | 'filter' | 'group'; series: Expression; body: Expression}
  | {op: 'fold'; series: Expression; initial: Expression; body: Expression}
export type Calculation = {version: 1; inputs: Record<string, InputType>; expression: Expression}

// Only bounded strings cross into the worker. Never structured-clone an untrusted object graph.
export type CalculationRequest = {source: string; bindings: string}
export type CalculationValue = Scalar | Scalar[] | Group[]
export type CalculationError =
  | 'invalid_source' | 'invalid_tree' | 'invalid_type' | 'unit_mismatch' | 'invalid_input'
  | 'missing_data' | 'divide_by_zero' | 'invalid_number' | 'input_limit' | 'depth_limit'
  | 'step_limit' | 'output_limit' | 'timeout' | 'unavailable' | 'disabled' | 'revoked'
export type Failure = {
  ok: false
  value: 'unknown'
  error: {phase: 'compile' | 'runtime'; code: CalculationError}
}
export type CalculationResult =
  | {ok: true; value: CalculationValue; type: ResultType; steps: number}
  | Failure

export const LIMITS = Object.freeze({
  rows: 500, steps: 10_000, milliseconds: 50, outputBytes: 64 * 1024,
  inputBytes: 128 * 1024, sourceBytes: 64 * 1024, depth: 24, nodes: 512, aliases: 32,
  textBytes: 1024,
})

export function failure(code: CalculationError, phase: 'compile' | 'runtime' = 'runtime'): Failure {
  return {ok: false, value: 'unknown', error: {phase, code}}
}

export function tooLarge(text: string, bytes: number): boolean {
  return text.length > bytes || new TextEncoder().encode(text).length > bytes
}
