import {validAlias} from '../../data/habits/registry'
import {LIMITS, tooLarge, type Scalar, type Unit} from '../calculation/types'
import {parse, record, unit, validateScalar} from '../calculation/validation'

/** A host projection is separate from the untrusted package. Text, units and
 * row order come only from that projection. Nothing in the layout is markup. */
export type Series = Readonly<{
  field: string
  label: string
  unit: Unit
  values: readonly Scalar[]
}>
export type Projection = Readonly<{
  source: string
  period: string
  asOf: string
  labels: readonly string[]
  series: readonly Series[]
}>
export type ViewNode =
  | {kind: 'column'; children: ViewNode[]}
  | {kind: 'text' | 'plot'; field: string}
  | {kind: 'compare'; left: string; right: string}
  | {kind: 'table' | 'stepper' | 'slider'}
export type Layout = {version: 1; root: ViewNode}
export const VIEW_LIMITS = Object.freeze({nodes: 40, depth: 8, columns: 16, cells: 8_000})

export function label(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 160 && !!value.trim() &&
    !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)
}

/** Never try to repair or infer a missing label, unit or row alignment. */
export function validProjection(data: Projection): boolean {
  try {
    if (!label(data.source) || !label(data.period) || !label(data.asOf) ||
        !Array.isArray(data.labels) || data.labels.length > LIMITS.rows ||
        !Array.isArray(data.series) || !data.series.length || data.series.length > VIEW_LIMITS.columns) return false
    for (const row of data.labels) if (!label(row)) return false
    const names = new Set<string>()
    for (const column of data.series) {
      if (!validAlias(column.field) || names.has(column.field) || !label(column.label) ||
          !Array.isArray(column.values) || column.values.length !== data.labels.length) return false
      names.add(column.field)
      unit(column.unit)
      for (const value of column.values) validateScalar(value, column.unit, true)
    }
    return !tooLarge(JSON.stringify(data), LIMITS.outputBytes)
  } catch {
    return false
  }
}

/** Reuse the calculation reader's byte, depth, duplicate-key and exact-key checks. */
export function readLayout(source: string, data: Projection): Layout | null {
  try {
    if (!validProjection(data)) return null
    const document = record(parse(source, true), ['version', 'root'])
    if (document.version !== 1) return null
    const fields = new Map(data.series.map(s => [s.field, s.unit]))
    const field = (value: unknown) => {
      if (typeof value !== 'string' || !fields.has(value)) throw new Error('Unknown field')
      return value
    }
    let nodes = 0, cells = 0
    function read(value: unknown, depth: number): ViewNode {
      if (depth > VIEW_LIMITS.depth || ++nodes > VIEW_LIMITS.nodes) throw new Error('Layout limit')
      const node = record(value)
      const kind = node.kind
      switch (kind) {
        case 'column': {
          record(node, ['kind', 'children'])
          if (!Array.isArray(node.children) || !node.children.length) throw new Error('Empty column')
          return {kind, children: node.children.map(child => read(child, depth + 1))}
        }
        case 'plot':
        case 'text': {
          record(node, ['kind', 'field'])
          const name = field(node.field)
          if (kind === 'plot') {
            if (['text', 'boolean'].includes(fields.get(name)!)) throw new Error('Non-numeric plot')
            cells += data.labels.length
          }
          return {kind, field: name}
        }
        case 'compare': {
          record(node, ['kind', 'left', 'right'])
          const left = field(node.left), right = field(node.right)
          if (left === right || fields.get(left) !== fields.get(right)) throw new Error('Invalid comparison')
          return {kind, left, right}
        }
        case 'table':
        case 'slider':
        case 'stepper':
          record(node, ['kind'])
          if (kind === 'table') cells += data.labels.length * data.series.length
          return {kind}
        default: throw new Error('Unknown layout node')
      }
    }
    const root = read(document.root, 1)
    return cells <= VIEW_LIMITS.cells ? {version: 1, root} : null
  } catch {
    return null
  }
}
