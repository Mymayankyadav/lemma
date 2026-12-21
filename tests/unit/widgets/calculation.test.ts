import {afterEach, describe, expect, it, vi} from 'vitest'
import {evaluateRequest} from '../../../src/widgets/calculation/evaluate'
import {LIMITS, type Binary, type Expression, type Unit} from '../../../src/widgets/calculation/types'

const literal = (value: number | string | boolean | null, unit: Unit = 'none'): Expression => ({op: 'literal', value, unit})
const read = (name: string): Expression => ({op: 'read', name})
const binary = (op: Binary, left: Expression, right: Expression): Expression => ({op, left, right})
const item = {op: 'item'} as const
const acc = {op: 'acc'} as const
const series = read('rows')
const rows = {unit: 'none', nullable: false, shape: 'series'}
const run = (expression: unknown, inputs = {}, bindings = {}) =>
  evaluateRequest({source: JSON.stringify({version: 1, inputs, expression}), bindings: JSON.stringify(bindings)})
const withRows = (expression: unknown, value: unknown[]) => run(expression, {rows}, {rows: {unit: rows.unit, value}})
const error = (code: string, phase = 'runtime') => ({ok: false, value: 'unknown', error: {phase, code}})
afterEach(() => vi.restoreAllMocks())

describe('OS-L78 typed calculations', () => {
  it('compares all five strict daily Money vectors in integer paise and preserves unknown', () => {
    const expression = {op: 'map', series, body: binary('lt', item, literal(20000, 'minor_inr'))}
    const inputs = {rows: {...rows, unit: 'minor_inr', nullable: true}}
    const bindings = {rows: {unit: 'minor_inr', value: [0, 19999, 20000, 20001, null]}}
    const result = run(expression, inputs, bindings)
    expect(result).toMatchObject({
      ok: true, value: [true, true, false, false, null], type: {unit: 'boolean', shape: 'series', nullable: true},
    })
    expect(run(expression, inputs, bindings)).toEqual(result)
  })

  it('recomputes the Tutor tangent locally from one typed alias', () => {
    for (const [x, y, slope] of [[1, 1, 2], [2, 4, 4]]) {
      const inputs = {x: {...rows, shape: 'scalar'}}, bindings = {x: {unit: 'none', value: x}}
      expect(run(binary('mul', read('x'), read('x')), inputs, bindings)).toMatchObject({ok: true, value: y})
      expect(run(binary('mul', literal(2), read('x')), inputs, bindings)).toMatchObject({ok: true, value: slope})
    }
  })

  it('filters, groups in first-seen order and folds using a lexical accumulator', () => {
    const positive = {op: 'filter', series, body: binary('gt', item, literal(0))}
    const fold = {op: 'fold', series: positive, initial: literal(0), body: binary('add', acc, item)}
    expect(withRows(fold, [1, -3, 5])).toMatchObject({ok: true, value: 6})
    expect(withRows(fold, [])).toMatchObject({ok: true, value: 0})
    const group = {op: 'group', series, body: binary('gte', item, literal(2))}
    expect(withRows(group, [3, 1, 2, 0])).toMatchObject({
      ok: true, type: {shape: 'groups', keyUnit: 'boolean'},
      value: [{key: true, values: [3, 2]}, {key: false, values: [1, 0]}],
    })
  })

  it('checks both branches but evaluates only the selected one', () => {
    const condition = {op: 'if', test: binary('lte', literal(0), literal(1)),
      then: binary('sub', literal(3), literal(1)), else: binary('div', literal(1), literal(0))}
    expect(run(condition)).toMatchObject({ok: true, value: 2})
    expect(run({...condition, test: literal(null, 'boolean')})).toMatchObject({ok: true, value: null})
    expect(run({...condition, else: {op: 'import'}})).toEqual(error('invalid_tree', 'compile'))
    expect(run({...condition, else: literal(1, 'seconds')})).toEqual(error('unit_mismatch', 'compile'))
  })

  it('checks arithmetic units and every intermediate numeric result', () => {
    const seconds = literal(12, 'seconds')
    expect(run(binary('div', seconds, literal(3, 'seconds')))).toMatchObject({value: 4, type: {unit: 'none'}})
    expect(run(binary('mul', literal(2), seconds))).toMatchObject({value: 24, type: {unit: 'seconds'}})
    expect(run(binary('eq', literal('a', 'text'), literal('a', 'text')))).toMatchObject({value: true})
    expect(run(binary('div', seconds, literal(0)))).toEqual(error('divide_by_zero'))
    expect(run(binary('add', seconds, literal(1, 'minutes')))).toEqual(error('unit_mismatch', 'compile'))
    expect(run(binary('mul', seconds, seconds))).toEqual(error('unit_mismatch', 'compile'))
    expect(run(binary('div', literal(3, 'minor_inr'), literal(2)))).toEqual(error('invalid_number'))
    expect(run(binary('lt', binary('mul', literal(Number.MAX_SAFE_INTEGER), literal(2)), literal(1))))
      .toEqual(error('invalid_number'))
  })

  it('denies undeclared, missing, extraneous and ill-typed values', () => {
    expect(run(read('session'))).toEqual(error('invalid_tree', 'compile'))
    expect(run(series, {rows})).toEqual(error('missing_data'))
    expect(run(series, {rows}, {rows: {unit: 'count', value: []}})).toEqual(error('unit_mismatch'))
    expect(run(literal(1), {}, {other: {unit: 'none', value: 2}})).toEqual(error('invalid_input'))
    expect(withRows(series, [null])).toEqual(error('missing_data'))
    expect(withRows(series, ['a'])).toEqual(error('invalid_type'))
    expect(withRows(series, [{}])).toEqual(error('invalid_type'))
    expect(withRows(series, [[1]])).toEqual(error('invalid_type'))
    const filter = {op: 'filter', series, body: literal(null, 'boolean')}
    expect(withRows(filter, [10])).toEqual(error('missing_data'))
  })

  it('rejects invalid JSON, duplicate keys, extra fields and escaped duplicate names', () => {
    for (const source of ['{', '{"version":1,"version":1}', '{"a":true,"\\u0061":false}']) {
      expect(evaluateRequest({source, bindings: '{}'})).toEqual(error('invalid_source', 'compile'))
    }
    expect(run({...literal(3), sideEffect: 'anything'})).toEqual(error('invalid_tree', 'compile'))
    expect(run(literal(3), {constructor: rows})).toEqual(error('invalid_tree', 'compile'))
    expect(run(literal(3), {'x.value': rows})).toEqual(error('invalid_tree', 'compile'))
    expect(run(literal('[[{:}]]"\\', 'text'))).toMatchObject({ok: true, value: '[[{:}]]"\\'})
    expect(run(item)).toEqual(error('invalid_tree', 'compile'))
    expect(run(acc)).toEqual(error('invalid_tree', 'compile'))
    expect(withRows({op: 'map', series, body: series}, [1])).toEqual(error('invalid_type', 'compile'))
  })

  it.each(['recur', 'call', 'loop', 'set', 'get', 'import', 'eval', 'auth', 'fetch',
    'document', 'window', 'localStorage', 'postMessage', 'XMLHttpRequest', 'open', 'readFile'])(
    'does not expose %s as an operator', op => {
      expect(run({op})).toEqual(error('invalid_tree', 'compile'))
    },
  )

  it('enforces total input rows and UTF-8 byte budgets, including unused aliases', () => {
    expect(withRows(series, Array(500).fill(1))).toMatchObject({ok: true})
    expect(withRows(series, Array(501).fill(1))).toEqual(error('input_limit'))
    const batch = {unit: 'none', value: Array(251).fill(1)}
    expect(run(literal(1), {a: rows, b: rows}, {a: batch, b: batch})).toEqual(error('input_limit'))
    expect(run(literal('₹'.repeat(24000), 'text'))).toEqual(error('input_limit', 'compile'))
    expect(withRows(series, ['₹'.repeat(44000)])).toEqual(error('input_limit'))
  })

  it('enforces nesting, syntax tree size, work and output budgets independently', () => {
    let deep = literal(1)
    for (let i = 0; i < LIMITS.depth; i++) deep = binary('add', deep, literal(1))
    expect(run(deep)).toEqual(error('depth_limit', 'compile'))
    let broad = literal(1)
    for (let i = 0; i < 9; i++) broad = binary('add', broad, broad)
    expect(run(broad)).toEqual(error('input_limit', 'compile'))
    const fold = {op: 'fold', series, initial: literal(0), body: binary('add', acc, item)}
    expect(withRows({op: 'map', series, body: fold}, Array(100).fill(1))).toEqual(error('step_limit'))
    const expand = {op: 'map', series, body: literal('₹'.repeat(100), 'text')}
    expect(withRows(expand, Array(250).fill(1))).toEqual(error('output_limit'))
  })

  it('checks the worker deadline independently of the host', () => {
    vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValueOnce(1).mockReturnValue(LIMITS.milliseconds)
    expect(run(literal(1))).toEqual(error('timeout'))
  })
})
