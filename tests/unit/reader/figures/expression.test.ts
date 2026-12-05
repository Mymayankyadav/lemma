// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { compileExpression, EXPRESSION_LIMITS } from '../../../../src/reader/figures/expression'
import { im, re } from '../../../../src/reader/figures/complex'

const values = new Map([['speed', 2]])
const evaluate = (source: string) => compileExpression(source, { names: new Set(values.keys()), allowT: true }).evaluate(values, 3)

describe('figure math language', () => {
  it('uses standard precedence, right-associative powers and scoped parameters', () => {
    expect(evaluate('-2^2 + (speed × t) ÷ 2')).toBe(-1)
    expect(evaluate('2^3^2')).toBe(512)
    expect(evaluate('2^-2 + .5 + 1e-2')).toBeCloseTo(0.76)
    expect(evaluate('2 − 3')).toBe(-1)
    expect(evaluate('floor(-2.1) + min(4, 3, 2) + max(1, 2, 3)')).toBe(2)
    expect(evaluate('sin(pi/2) + cos(pi) + tan(pi/4) + log(e)')).toBeCloseTo(2)
    expect([...compileExpression('t + speed + speed', { names: new Set(['speed']), allowT: true }).parameters]).toEqual(['speed'])
    expect(() => compileExpression('t')).toThrow('Unknown identifier t')
  })

  it('supports complex arithmetic and principal complex functions', () => {
    expect(evaluate('(2 + 3*i) * conj(2+3*i)')).toBe(13)
    expect(evaluate('abs(3+4*i)')).toBe(5)
    expect(evaluate('arg(i)')).toBeCloseTo(Math.PI / 2)
    expect(evaluate('re((2+3*i)/(1-i))')).toBeCloseTo(-0.5)
    expect(evaluate('im((2+3*i)/(1-i))')).toBeCloseTo(2.5)
    expect(evaluate('sqrt(-4)')).toEqual({ re: 0, im: 2 })
    expect(evaluate('i^2')).toBe(-1)
    expect(evaluate('i^-3')).toEqual({ re: 0, im: 1 })
    expect(evaluate('im(log(-1))')).toBeCloseTo(Math.PI)
    const euler = evaluate('exp(i*pi) + 1')
    expect(re(euler)).toBeCloseTo(0)
    expect(im(euler)).toBeCloseTo(0)
    expect(evaluate('im(sin(i))')).toBeCloseTo(Math.sinh(1))
    expect(evaluate('cos(i)')).toBeCloseTo(Math.cosh(1))
    expect(evaluate('im(tan(i))')).toBeCloseTo(Math.tanh(1))
  })

  it.each(['1/0', '(1+i)/0', 'im(1/0)', 'exp(1000)', 'log(0)', 'floor(i)', 'min(i, 1)'])(
    'reports an undefined value for %s', source => {
      expect(() => evaluate(source)).toThrow(RangeError)
    },
  )

  it.each(['', '1e9999', '1 2', '1 +', 'cos()', 'sin(1, 2)', 'winding(c,p,1)', 'x', '2i'])(
    'rejects invalid syntax or undeclared operands in %s', source => {
      expect(() => evaluate(source)).toThrow(SyntaxError)
    },
  )

  it.each(['constructor', 'prototype', '__proto__', 'toString', 'globalThis', 'window', 't.x', 'speed[0]',
    'Function(1)', 'eval(1)', 't = 1', '1;2', 'while(1)'])('rejects JavaScript-style access in %s', source => {
    expect(() => evaluate(source)).toThrow(SyntaxError)
  })

  it('keeps even authorized identifiers in the parameter map and refuses reserved names', () => {
    const names = new Set(['speed', 'constructor', 'prototype', 'window'])
    const compile = (source: string) => compileExpression(source, { names })
    expect(compile('window + speed').evaluate(new Map([['window', 3], ['speed', 2]]))).toBe(5)
    expect(() => compile('window.name')).toThrow(SyntaxError)
    expect(() => compile('constructor')).toThrow(SyntaxError)
    expect(() => compile('prototype')).toThrow(SyntaxError)
    expect(() => compile('speed').evaluate(new Map())).toThrow('Missing parameter speed')
  })

  it('bounds input length, tokens, nesting and function arity', () => {
    const { length, tokens, depth } = EXPRESSION_LIMITS
    expect(() => evaluate(' '.repeat(length) + '1')).toThrow('too long')
    expect(() => evaluate('1+'.repeat(tokens / 2) + '1')).toThrow('Too many tokens')
    expect(() => evaluate('('.repeat(depth + 1) + '1' + ')'.repeat(depth + 1))).toThrow('nested too deeply')
    expect(() => evaluate('-'.repeat(depth + 1) + '1')).toThrow('nested too deeply')
    expect(() => evaluate('max(' + Array.from({ length: 17 }, () => 1).join(',') + ')')).toThrow('Too many function arguments')
  })

  it('binds winding to declared figure references and evaluates the final argument as maths', () => {
    const expression = compileExpression('1 + winding(curve, point, speed*pi)', {
      names: new Set(['speed']),
      checkWinding(curve, point) {
        expect(curve).toBe('curve')
        expect(point).toBe('point')
      },
    })
    expect(expression.evaluate(values, undefined, (curve, point, upto) => {
      expect([curve, point, upto]).toEqual(['curve', 'point', 2 * Math.PI])
      return 2
    })).toBe(3)
  })
})
