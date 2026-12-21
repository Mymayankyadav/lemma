import type {WidgetPackage} from '../widgets'
import {LIMITS, type Bindings} from '../../widgets/calculation/types'
import {validateScalar} from '../../widgets/calculation/validation'

// The same allowlist applies at proposal review and at every bound reply read.
export function lessonPackage(artifact:WidgetPackage,checkpointId:string) {
  return artifact.manifest.placements.some(slot=>slot.placement==='tutor' && slot.slot===checkpointId) &&
    artifact.output.unit!=='text' && artifact.inputs.length>0 &&
    artifact.inputs.every(input=>input.source==='tutor.parameter' && input.unit!=='text' && input.unit!=='boolean')
}

// Only the authorized fallback may supply lesson inputs. Never parse a draft,
// message body, file, package fixture or an expression as an input value.
export function lessonParameters(inputs: WidgetPackage['inputs'], fallback: string) {
  const values = new Map<string, number[]>()
  for (const line of fallback.split('\n')) {
    for (const cell of line.trim().split(/ {2,}/u)) {
      const match = /^([A-Za-z][A-Za-z0-9_]{0,47})\s*=\s*(.+)$/u.exec(cell)
      if (!match) continue
      const numbers = match[2].split(',').map(token => token.trim())
      if (!numbers.every(number => /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(number))) continue
      const series = values.get(match[1]) ?? []
      series.push(...numbers.map(Number))
      values.set(match[1], series)
    }
  }
  let labels: string[] | undefined
  const bindings: Bindings = Object.create(null)
  for (const input of inputs) {
    if (input.source !== 'tutor.parameter' || input.unit === 'text' || input.unit === 'boolean') {
      throw Error('No approved lesson input')
    }
    const series = values.get(input.field)
    if (!series?.length || series.length > LIMITS.rows || input.shape === 'scalar' && series.length !== 1) {
      throw Error('Missing lesson parameter')
    }
    for (const value of series) validateScalar(value, input.unit, false)
    if (input.shape === 'series') {
      if (labels && labels.length !== series.length) throw Error('Mismatched lesson samples')
      labels ??= series.map(value => input.field + ' = ' + value)
    }
    bindings[input.alias] = {unit:input.unit, value:input.shape === 'scalar' ? series[0] : series}
  }
  return {bindings, labels}
}
