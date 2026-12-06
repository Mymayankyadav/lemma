import { binary, complex, negate, real, unaryFunctions } from './complex'
import type { MathValue } from './complex'

export const EXPRESSION_LIMITS = { length: 512, tokens: 192, depth: 32 } as const

type Values = ReadonlyMap<string, number>
type Winding = (curve: string, point: string, upto: number) => number
type Evaluate = (values: Values, t?: number, winding?: Winding) => MathValue

type Options = {
  names?: ReadonlySet<string>
  allowT?: boolean
  checkWinding?: (curve: string, point: string) => void
}

export type CompiledExpression = { evaluate: Evaluate; parameters: ReadonlySet<string> }

const constants = new Map<string, MathValue>([['pi', Math.PI], ['e', Math.E], ['i', complex(0, 1)]])
const operators = new Map([['−', '-'], ['×', '*'], ['÷', '/']])
const numberStart = /^[\d.]/
const identifier = /^[a-z][a-z0-9_]*$/i

export function isReservedName(name: string) {
  return constants.has(name) || unaryFunctions.has(name) ||
    ['t', 'winding', 'min', 'max', 'constructor', 'prototype'].includes(name)
}

function tokenize(source: string) {
  if (source.length > EXPRESSION_LIMITS.length) throw new SyntaxError('Expression is too long')
  const pattern = /\s+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[a-z][a-z0-9_]*|[+\-−*×/÷^(),]/giy
  const tokens: string[] = []
  let offset = 0
  while (offset < source.length) {
    const token = pattern.exec(source)?.[0]
    if (!token) throw new SyntaxError('Unexpected character at ' + (offset + 1))
    if (!/^\s/.test(token)) tokens.push(operators.get(token) ?? token)
    if (tokens.length > EXPRESSION_LIMITS.tokens) throw new SyntaxError('Too many tokens')
    offset = pattern.lastIndex
  }
  return tokens
}

/** Compile only the math grammar into calls to Lemma's own numeric operations. */
export function compileExpression(source: string, options: Options = {}): CompiledExpression {
  const tokens = tokenize(source)
  const parameters = new Set<string>()
  let index = 0

  function take(expected: string) {
    if (tokens[index++] !== expected) throw new SyntaxError('Expected ' + expected)
  }

  function checkDepth(depth: number) {
    if (depth > EXPRESSION_LIMITS.depth) throw new SyntaxError('Expression is nested too deeply')
  }

  function windingCall(depth: number): Evaluate {
    if (!options.checkWinding) throw new SyntaxError('winding is only available in figure readouts')
    const curve = tokens[index++]
    take(',')
    const point = tokens[index++]
    take(',')
    if (!identifier.test(curve ?? '') || !identifier.test(point ?? '')) {
      throw new SyntaxError('winding needs a curve ID and a point ID')
    }
    options.checkWinding(curve, point)
    const upto = expression(0, depth + 1)
    take(')')
    return (values, t, winding) => {
      if (!winding) throw new RangeError('Missing figure geometry')
      return winding(curve, point, real(upto(values, t, winding)))
    }
  }

  function call(name: string, depth: number): Evaluate {
    if (name === 'winding') return windingCall(depth)
    const operation = unaryFunctions.get(name)
    const variadic = name === 'min' || name === 'max'
    if (!operation && !variadic) throw new SyntaxError('Unknown function ' + name)
    const first = expression(0, depth + 1)
    if (operation) {
      take(')')
      return (values, t, winding) => operation(first(values, t, winding))
    }
    const args = [first]
    while (tokens[index] === ',') {
      index++
      if (args.length === 16) throw new SyntaxError('Too many function arguments')
      args.push(expression(0, depth + 1))
    }
    take(')')
    const compare = name === 'min' ? Math.min : Math.max
    return (values, t, winding) => compare(...args.map(arg => real(arg(values, t, winding))))
  }

  function prefix(depth: number): Evaluate {
    const token = tokens[index++]
    if (token === '+' || token === '-') {
      const value = expression(3, depth + 1)
      return token === '+' ? value : (values, t, winding) => negate(value(values, t, winding))
    }
    if (token === '(') {
      const value = expression(0, depth + 1)
      take(')')
      return value
    }
    if (!token) throw new SyntaxError('Expected an expression')
    if (numberStart.test(token)) {
      const number = Number(token)
      if (!Number.isFinite(number)) throw new SyntaxError('Number is out of range')
      return () => number
    }
    if (!identifier.test(token)) throw new SyntaxError('Unexpected token ' + token)
    if (tokens[index] === '(') {
      index++
      return call(token, depth)
    }
    const constant = constants.get(token)
    if (constant !== undefined) return () => constant
    if (token === 't' && options.allowT) return (_, t) => {
      if (t === undefined) throw new RangeError('Missing curve parameter t')
      return t
    }
    if (!options.names?.has(token) || isReservedName(token)) throw new SyntaxError('Unknown identifier ' + token)
    parameters.add(token)
    return values => {
      const value = values.get(token)
      if (value === undefined || !Number.isFinite(value)) throw new RangeError('Missing parameter ' + token)
      return value
    }
  }

  function expression(minPrecedence: number, depth: number): Evaluate {
    checkDepth(depth)
    let left = prefix(depth)
    while (index < tokens.length) {
      const operator = tokens[index]
      const precedence = operator === '^' ? 3 : operator === '*' || operator === '/' ? 2 :
        operator === '+' || operator === '-' ? 1 : -1
      if (precedence < minPrecedence) break
      index++
      const a = left
      const b = expression(operator === '^' ? precedence : precedence + 1, depth + 1)
      left = (values, t, winding) => binary(operator, a(values, t, winding), b(values, t, winding))
    }
    return left
  }

  const evaluate = expression(0, 0)
  if (index !== tokens.length) throw new SyntaxError('Unexpected token ' + tokens[index])
  return { evaluate, parameters }
}
