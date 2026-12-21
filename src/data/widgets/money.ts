import type {MoneyReading} from '../money/measures/project'
import {validProjection, type Projection} from '../../widgets/view/layout'

/** One approved reading supplies both the plain text and the shared view.
 * A fallback has no series, geometry, accessible values or previous datum. */
export function moneyView(reading: MoneyReading): {text:string; data?:Projection} {
  if (reading.coverage !== 'complete') return {text:reading.text}
  const {alias,unit,start_on,end_on,zone,as_of,exclusions} = reading.stamp
  const data: Projection = {
    source:'Money' + (exclusions.length ? ' · Excludes ' + exclusions.map(code=>code.replaceAll('_',' ')).join(', ') : ''),
    period:start_on + ' to ' + end_on + ' (end excluded) · ' + zone, asOf:as_of,
    labels:[alias], series:[{field:alias,label:alias,unit,values:[reading.value]}],
  }
  return validProjection(data) ? {text:reading.text,data} : {text:'Check inputs'}
}
