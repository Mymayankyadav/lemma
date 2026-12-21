import {useCallback, useSyncExternalStore} from 'react'
import {subscribeSurfaceBeta} from '../../app/surfaceBetaPreference'
import {authGeneration, authOwner, onAccountChange} from '../../data/authBoundary'
import {isFlagOn} from '../../flags'
import {validAlias} from '../../data/habits/registry'
import {LIMITS, UNITS, tooLarge, type Unit} from '../../widgets/calculation/types'
import {VIEW_LIMITS, label, validProjection, type Projection} from '../../widgets/view/layout'

export type Placement = 'run' | 'goal' | 'tutor' | 'search.result' | 'money.widget'
export type ViewPackage = Readonly<{
  id: string
  revision: number
  digest: string
  layout: string
  calculation: string
}>
export type ViewSlot = Readonly<{placement: Placement; slot: string}>
export type ViewGrant = ViewSlot & Readonly<{
  owner: string
  generation: number
  digest: string
  purpose: string
  source: string
  period: string
  fields: readonly {field: string; unit: Unit}[]
  expiresAt: number
  /** A verified package can require a newer renderer than this host. */
  tableOnly?: boolean
  revoked: AbortSignal
  /** Trusted broker checks the whole package, scope, current mask and runtime.
   * Notify on concealment. Abort and purge the backing projection on revoke. */
  authorized: (view: ViewPackage) => boolean
  subscribe: (notify: () => void) => () => void
}>

function inspectable(view: ViewPackage) {
  return [view.layout, view.calculation].every(source =>
    typeof source === 'string' && !tooLarge(source, LIMITS.sourceBytes))
}

export function access(slot: ViewSlot, grant: ViewGrant, view: ViewPackage): 'hidden' | 'table' | 'live' {
  try {
    if (!grant.owner || grant.owner !== authOwner() || grant.generation !== authGeneration() ||
        grant.revoked.aborted || !Number.isSafeInteger(grant.expiresAt) || Date.now() >= grant.expiresAt ||
        !Number.isFinite(new Date(grant.expiresAt).getTime()) || !Array.isArray(grant.fields) || !grant.fields.length ||
        grant.fields.length > VIEW_LIMITS.columns || grant.fields.some(item =>
          !validAlias(item.field) || !UNITS.includes(item.unit)) ||
        (slot.placement==='money.widget' && (!isFlagOn('money') || !isFlagOn('moneyWorkspace') || !isFlagOn('customViews'))) ||
        (slot.placement==='search.result' && (!isFlagOn('actionBar') || !isFlagOn('universalSearch') || !isFlagOn('customViews'))) ||
        !['goal', 'run', 'tutor', 'search.result', 'money.widget'].includes(slot.placement) || !label(slot.slot) || slot.slot !== grant.slot || slot.placement !== grant.placement ||
        !label(grant.purpose) || !label(grant.period) || !label(grant.source) ||
        !label(view.id) || !Number.isSafeInteger(view.revision) || view.revision < 1 ||
        !/^[a-f0-9]{64}$/.test(view.digest) || grant.digest !== view.digest ||
        typeof document === 'undefined' || document.visibilityState !== 'visible' ||
        grant.authorized(view) !== true) return 'hidden'
    return !grant.tableOnly && isFlagOn('customViews') && inspectable(view) ? 'live' : 'table'
  } catch {
    return 'hidden'
  }
}

export function approved(data: Projection, grant: ViewGrant) {
  return validProjection(data) && data.source === grant.source && data.period === grant.period &&
    data.series.length === grant.fields.length && data.series.every((series, i) =>
      grant.fields[i]?.field === series.field && grant.fields[i]?.unit === series.unit)
}

/** Only the disclosure state is cached. The host retains ownership of rows. */
export function useAccess(slot: ViewSlot, grant: ViewGrant, view: ViewPackage) {
  const subscribe = useCallback((notify: () => void) => {
    const offAuth = onAccountChange(notify)
    const offBeta = subscribeSurfaceBeta(notify)
    const offHost = grant.subscribe(notify)
    document.addEventListener('visibilitychange', notify)
    grant.revoked.addEventListener('abort', notify)
    let timer: ReturnType<typeof setTimeout> | undefined
    function checkExpiry() {
      const left = grant.expiresAt - Date.now()
      if (left > 0) timer = setTimeout(checkExpiry, Math.min(left, 2_147_483_647))
      else notify()
    }
    checkExpiry()
    return () => {
      clearTimeout(timer)
      offAuth()
      offBeta()
      offHost()
      grant.revoked.removeEventListener('abort', notify)
      document.removeEventListener('visibilitychange', notify)
    }
  }, [grant])
  return useSyncExternalStore(subscribe, () => access(slot, grant, view), () => 'hidden' as const)
}
