import {compile} from './compile.ts'
import {Budget, Rejected, parse, record, reject, validateScalar} from './validation.ts'
import {
  LIMITS, failure, tooLarge,
  type Binary, type CalculationRequest, type CalculationResult, type CalculationValue,
  type Expression, type InputType, type Scalar,
} from './types.ts'

function bind(text: string, inputs: Map<string, InputType>, budget: Budget) {
  const bindings = record(parse(text, false), undefined, 'invalid_input')
  const values = new Map<string, Scalar | Scalar[]>()
  let rows = 0
  for (const [name, type] of inputs) {
    if (!Object.hasOwn(bindings, name)) reject('missing_data')
    const {value, unit} = record(bindings[name], ['value', 'unit'], 'invalid_input')
    if (unit !== type.unit) reject('unit_mismatch')
    if (Array.isArray(value) !== (type.shape === 'series')) reject('invalid_type')
    rows += Array.isArray(value) ? value.length : 1
    if (rows > LIMITS.rows) reject('input_limit')
    const read = (entry: unknown) => {
      budget.tick()
      return validateScalar(entry, type.unit, type.nullable)
    }
    values.set(name, Array.isArray(value) ? value.map(read) : read(value))
  }
  if (Object.keys(bindings).length !== inputs.size) reject('invalid_input')
  return values
}

function apply(op: Binary, a: Scalar, b: Scalar): Scalar {
  if (a === null || b === null) return null
  if (op === 'eq') return a === b
  if (typeof a !== 'number' || typeof b !== 'number') reject('invalid_type')
  switch (op) {
    case 'add': return a + b
    case 'sub': return a - b
    case 'mul': return a * b
    case 'div':
      if (b === 0) reject('divide_by_zero')
      return a / b
    case 'lt': return a < b
    case 'lte': return a <= b
    case 'gt': return a > b
    case 'gte': return a >= b
  }
}

/** Worker entry logic. Only checked nodes and bound scalars reach the interpreter. */
export function evaluateRequest(request: CalculationRequest): CalculationResult {
  let phase: 'compile' | 'runtime' = 'compile'
  try {
    const budget = new Budget()
    const program = compile(request.source, budget)
    phase = 'runtime'
    const inputs = bind(request.bindings, program.inputs, budget)

    function run(node: Expression, item: Scalar = null, acc: Scalar = null): CalculationValue {
      budget.tick()
      const child = (expr: Expression) => run(expr, item, acc)
      switch (node.op) {
        case 'literal': return node.value
        case 'read': return inputs.get(node.name) ?? null
        case 'item': return item
        case 'acc': return acc
        case 'if': {
          const test = child(node.test)
          return test === null ? null : child(test ? node.then : node.else)
        }
        case 'map': case 'filter': case 'group': case 'fold': {
          // The compiler prohibits nested series and non-scalar bodies.
          const rows = child(node.series) as Scalar[]
          const result: Scalar[] = []
          const groups = new Map<Scalar, Scalar[]>()
          let total = node.op === 'fold' ? child(node.initial) as Scalar : null
          for (const row of rows) {
            budget.tick()
            const value = run(node.body, row, total) as Scalar
            if (node.op === 'map') result.push(value)
            else if (node.op === 'fold') total = value
            else if (value === null) reject('missing_data')
            else if (node.op === 'filter') {
              if (value) result.push(row)
            } else {
              const group = groups.get(value)
              if (group) group.push(row)
              else groups.set(value, [row])
            }
          }
          if (node.op === 'fold') return total
          if (node.op === 'group') return Array.from(groups, ([key, values]) => ({key, values}))
          return result
        }
        default: {
          const value = apply(node.op, child(node.left) as Scalar, child(node.right) as Scalar)
          // Check every intermediate result before a comparison can hide overflow or fractional paise.
          return validateScalar(value, program.units.get(node)!, true)
        }
      }
    }
    const value = run(program.expression)
    const result = {ok: true, type: program.type, value, steps: budget.steps} as const
    if (tooLarge(JSON.stringify(result), LIMITS.outputBytes)) reject('output_limit')
    budget.checkTime()
    return result
  } catch (error) {
    return failure(error instanceof Rejected ? error.code : 'invalid_input', phase)
  }
}
