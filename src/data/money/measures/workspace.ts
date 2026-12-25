import {isFlagOn} from '../../../flags'
import {addDays} from '../../../lib/calendar'
import type {MoneySnapshot} from '../contract'
import {deposits, investments, trustedWorkspaceTotals} from '../workspace-projections'
import type {MoneySource} from './index'
import type {MoneyScope} from './project'

type WorkspaceGrant = {
  current: () => Readonly<{
    owner: string
    binding: string
    snapshot: MoneySnapshot
    today: string
    zone: string
    commitments?: Parameters<typeof trustedWorkspaceTotals>[3]
    hidden: boolean
    locked: boolean
  }> | null
  subscribe: MoneySource['subscribe']
}

/** The trusted workspace keeps snapshots inside the owner boundary. Only an
 * exact inclusive L99 range can satisfy the half-open L75 widget request. */
export function workspaceSource(host:WorkspaceGrant): MoneySource {
  let watermark: string | undefined
  let epoch = 0
  const revision = (owner:string, scope:MoneyScope) => {
    const state = host.current()
    if (!state || owner !== state.owner || scope.binding !== state.binding ||
        scope.zone !== state.zone || scope.zone !== state.snapshot.settings.timeZone ||
        !state.snapshot.watermark) return null
    // Watermarks may contain private source identifiers. Publish only an
    // opaque generation local to this adapter, never the watermark itself.
    if (watermark !== state.snapshot.watermark) { watermark=state.snapshot.watermark; epoch++ }
    return 'workspace_'+epoch
  }
  return {
    revision,
    visible:()=>{const s=host.current();return !!s && !s.hidden && !s.locked},
    subscribe:invalidate=>host.subscribe(invalidate),
    async read(owner,scope,signal) {
      const version=revision(owner,scope)
      const state=host.current()
      if (!version || !state || signal.aborted) return null
      const {snapshot,today,hidden,locked,commitments}=state
      const invest=isFlagOn('moneyInvest')
      const totals=trustedWorkspaceTotals(snapshot,today,{granted:true,hidden,locked,invest},commitments)
      if (totals.state !== 'available') return null
      const id=scope.measure_id
      const source=id==='money.available' ? totals.cash :
        id==='money.maturity' ? totals.deposits :
        id==='money.portfolio' || id==='money.unrealised' ? totals.portfolio : null
      if (!source || source.unit!=='INR_minor' || source.from!==scope.start_on ||
          addDays(source.through,1)!==scope.end_on || !source.asOf || source.version!==watermark) return null
      const coverage=source.freshness==='current' ? 'complete' : source.freshness==='stale' ? 'stale' : 'partial'
      const header={owner,scope,revision:version,asOf:Date.parse(source.asOf),coverage} as const
      if (id==='money.available') return {...header,availableMinor:source.minor ?? undefined,
        excluded:['deposits','investments','expected_income']}
      if (id==='money.maturity') {
        // A principal reported by two feeds is not money received at maturity.
        return {...header,maturityMinor:deposits(snapshot,today,invest).available ?? undefined,
          excluded:['uncredited_interest']}
      }
      return {...header,marketValueMinor:source.minor ?? undefined,excluded:['deposits'],
        costBasisMinor:id==='money.unrealised' ? investments(snapshot).cost ?? undefined : undefined}
    },
  }
}
