import { observePreference, preferencePrior, validPreferenceOrder } from '../_shared/money/options.ts'
import type { PreferenceState } from '../_shared/money/options.ts'

export interface PreferenceExample {
  selected: readonly number[]
  alternatives: readonly (readonly number[])[]
}
export const preferenceVector = (row: unknown): row is number[] =>
  Array.isArray(row) && row.length===4 && row.every(value=>typeof value==='number' && Number.isFinite(value) && Math.abs(value)<=10000)

export function learnMoneyPreferences(samples: readonly PreferenceExample[], statedOrder: unknown = []): PreferenceState {
  if(samples.length>200) throw new RangeError('Preference history exceeds its bounded window')
  if(!validPreferenceOrder(statedOrder)) throw new RangeError('Invalid stated preference ordering')
  let state=preferencePrior(4,statedOrder)
  for(const sample of samples) {
    if(!preferenceVector(sample.selected) || !Array.isArray(sample.alternatives) || sample.alternatives.length>11 ||
      !sample.alternatives.every(preferenceVector)) throw new RangeError('Invalid choice evidence')
    state=observePreference(state,sample.selected,sample.alternatives)
  }
  return state
}
