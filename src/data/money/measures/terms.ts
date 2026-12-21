import {moneyAdd} from '../../../../supabase/functions/_shared/money/stats.ts'
import {datedEstimate,type EstimateInput,type TermVersion} from '../terms'
import type {MoneySource} from './index'
import type {MoneyScope} from './project'

type TermsGrant = {
  current: () => Readonly<{
    owner: string
    binding: string
    zone: string
    currency: 'INR'
    version: number
    asOf: number
    input: EstimateInput
    history: readonly TermVersion[]
    creditsComplete: boolean
  }> | null
  subscribe: MoneySource['subscribe']
}

/** Only already-confirmed rates and credits enter this trusted calculation.
 * The caller invalidates the selected product on any account or terms edit. */
export function termsSource(host:TermsGrant): MoneySource {
  function revision(owner:string, scope:MoneyScope) {
    const state=host.current()
    if (!state || state.owner !== owner || state.binding !== scope.binding ||
        state.currency !== 'INR' || state.zone !== scope.zone ||
        !Number.isSafeInteger(state.version) || state.version < 1) return null
    return 'terms_'+state.version
  }
  return {
    revision, subscribe:invalidate=>host.subscribe(invalidate),
    async read(owner,scope,signal) {
      const version=revision(owner,scope)
      const state=host.current()
      if (!version || !state || signal.aborted || !state.creditsComplete) return null
      const {input,history,asOf}=state
      const covers=(row:{on:string})=>row.on>=scope.start_on && row.on<scope.end_on
      const credits=input.credits.filter(covers)
      const header={owner,scope,revision:version,asOf,coverage:'complete' as const}
      if (scope.measure_id==='money.interest') {
        // Actual postings stay independent of terms availability.
        return {...header,recordedInterestMinor:credits.reduce((sum,c)=>moneyAdd(sum,c.amountMinor),0),
          excluded:['uncredited_interest']}
      }
      if (scope.measure_id!=='money.estimate') return null
      const days=input.days.filter(covers)
      const n=(Date.parse(scope.end_on)-Date.parse(scope.start_on))/86_400_000
      if (days.length!==n) return null
      const result=datedEstimate({...input,days,credits},history)
      if (result.skipped.length || result.rows.length!==n || result.outstandingMinor===null ||
          result.checkCredits || result.credits.length!==credits.length) return null
      return {...header,eligible:true,estimateMinor:result.outstandingMinor,excluded:['unverified']}
    },
  }
}
