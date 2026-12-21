import {LIMITS, type Binary, type Expression, type InputType, type ResultType, type Unit} from './types.ts'
import {Budget, parse, record, reject, unit, validateScalar} from './validation.ts'

type Checked = {expression: Expression; type: ResultType}
type Locals = {item?: InputType; acc?: InputType}
type Program = Checked & {inputs: Map<string, InputType>; units: Map<Expression, Unit>}

function scalar(unit: Unit, nullable: boolean): InputType {
  return {shape: 'scalar', unit, nullable}
}

function single(type: ResultType): InputType {
  if (type.shape !== 'scalar') reject('invalid_type')
  return type
}

function binaryUnit(op: Binary, left: Unit, right: Unit): Unit {
  if (op === 'eq') {
    if (left !== right) reject('unit_mismatch')
    return 'boolean'
  }
  if (left === 'boolean' || right === 'boolean' || left === 'text' || right === 'text') reject('invalid_type')
  if (op === 'mul') {
    if (left === 'none') return right
    if (right === 'none') return left
    reject('unit_mismatch')
  }
  if (op === 'div') {
    if (left === right) return 'none'
    if (right === 'none') return left
    reject('unit_mismatch')
  }
  if (left !== right) reject('unit_mismatch')
  return op === 'add' || op === 'sub' ? left : 'boolean'
}

/** Rebuild every node from its exact schema. Dead branches are checked too. */
export function compile(source: string, budget: Budget): Program {
  const program = record(parse(source, true), ['version', 'inputs', 'expression'])
  if (program.version !== 1) reject('invalid_source')
  const declarations = record(program.inputs)
  if (Object.keys(declarations).length > LIMITS.aliases) reject('input_limit')
  const inputs = new Map<string, InputType>()
  const units = new Map<Expression, Unit>()
  for (const [name, declaration] of Object.entries(declarations)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(name) || Object.hasOwn(Object.prototype, name) || name === 'prototype') {
      reject('invalid_tree')
    }
    const {shape, nullable, unit: kind} = record(declaration, ['unit', 'shape', 'nullable'])
    if ((shape !== 'series' && shape !== 'scalar') || typeof nullable !== 'boolean') reject('invalid_type')
    inputs.set(name, {shape, nullable, unit: unit(kind)})
  }

  function check(value: unknown, depth: number, locals: Locals): Checked {
    budget.node(depth)
    const node = record(value)
    const {op} = node
    const child = (part: unknown, scope = locals) => check(part, depth + 1, scope)
    switch (op) {
      case 'literal': {
        record(node, ['op', 'unit', 'value'])
        const kind = unit(node.unit)
        const value = validateScalar(node.value, kind, true)
        return {expression: {op, unit: kind, value}, type: scalar(kind, value === null)}
      }
      case 'read': {
        record(node, ['op', 'name'])
        const name = node.name
        if (typeof name !== 'string') reject('invalid_tree')
        const type = inputs.get(name)
        if (!type) reject('invalid_tree')
        return {expression: {op, name}, type}
      }
      case 'item':
      case 'acc': {
        record(node, ['op'])
        const type = locals[op]
        if (!type) reject('invalid_tree')
        return {expression: {op}, type}
      }
      case 'add': case 'sub': case 'mul': case 'div':
      case 'lt': case 'lte': case 'gt': case 'gte': case 'eq': {
        record(node, ['op', 'left', 'right'])
        const left = child(node.left), right = child(node.right)
        const a = single(left.type), b = single(right.type)
        const kind = binaryUnit(op, a.unit, b.unit)
        const expression: Expression = {op, left: left.expression, right: right.expression}
        units.set(expression, kind)
        return {expression, type: scalar(kind, a.nullable || b.nullable)}
      }
      case 'if': {
        record(node, ['op', 'test', 'then', 'else'])
        const test = child(node.test), yes = child(node.then), no = child(node.else)
        if (single(test.type).unit !== 'boolean') reject('invalid_type')
        const a = single(yes.type), b = single(no.type)
        if (a.unit !== b.unit) reject('unit_mismatch')
        return {
          expression: {op, test: test.expression, then: yes.expression, else: no.expression},
          type: scalar(a.unit, test.type.nullable || a.nullable || b.nullable),
        }
      }
      case 'map': case 'filter': case 'group': case 'fold': {
        record(node, op === 'fold' ? ['op', 'series', 'initial', 'body'] : ['op', 'series', 'body'])
        const source = child(node.series)
        if (source.type.shape !== 'series') reject('invalid_type')
        const series = source.expression
        const item = scalar(source.type.unit, source.type.nullable)
        if (op === 'fold') {
          const initial = child(node.initial)
          const acc = single(initial.type)
          const body = child(node.body, {item, acc})
          if (single(body.type).unit !== acc.unit) reject('unit_mismatch')
          return {
            expression: {op, series, initial: initial.expression, body: body.expression},
            type: scalar(acc.unit, acc.nullable || body.type.nullable),
          }
        }
        const body = child(node.body, {item})
        const key = single(body.type)
        const expression = {op, series, body: body.expression}
        if (op === 'filter') {
          if (key.unit !== 'boolean') reject('invalid_type')
          return {expression, type: source.type}
        }
        if (op === 'group') return {expression, type: {...item, shape: 'groups', keyUnit: key.unit}}
        return {expression, type: {...key, shape: 'series'}}
      }
      default: return reject('invalid_tree')
    }
  }
  return {...check(program.expression, 1, {}), inputs, units}
}
