import type {Unit} from '../calculation/types'
import type {Projection, Series} from './layout'

const units: Record<Unit, string> = {
  none: 'unitless', count: 'count', seconds: 's', milliseconds: 'ms', minutes: 'min',
  minor_inr: 'paise', percent: '%', meters: 'm', degrees: '°', boolean: 'yes or no', text: 'text',
}

export const heading = (column: Series) => column.label + ' (' + units[column.unit] + ')'
export function display(column: Series, row: number): string {
  const value = column.values[row]
  if (value === null) return 'Unknown'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'string') return value || 'Empty'
  return value + ' ' + units[column.unit]
}

export function rowParts(data: Projection, index: number): string[] {
  return [data.labels[index], ...data.series.map(s => s.label + ' ' + display(s, index))]
}

export function describeRow(data: Projection, index: number, selected?: readonly boolean[]): string {
  const parts = rowParts(data, index)
  return parts.filter((_, i) => !selected || selected[i] === true).join(' · ')
}
