import {isFlagOn} from '../../../flags'
import {authGeneration, authOwner, onAccountChange} from '../../authBoundary'
import {getMode} from '../../mode'
import {getMoneyOwnerSession} from '../session'
import {measures} from '../../habits/registry'
import {
  isMoneyScope, project, withheld, type Aggregate, type MoneyId, type MoneyReading, type MoneyScope,
} from './project'

export {isMoneyScope, previewMoney, type MoneyId, type MoneyReading, type MoneyScope} from './project'

/** OS-L99 / OS-L101 / OS-L100 supply already-scoped totals. Unlike a
 * renderer this host adapter is allowed to revalidate source revisions. */
export interface MoneySource {
  visible?(): boolean
  revision(owner: string, scope: MoneyScope): string | null
  read(owner: string, scope: MoneyScope, signal: AbortSignal): Promise<Aggregate | null>
  subscribe(invalidate: () => void): () => void
}
export type MoneySources = Readonly<{
  totals?: MoneySource
  terms?: MoneySource
  stock?: MoneySource
}>
export type MoneyHost = Readonly<{
  sources?: MoneySources
  current: () => boolean
  moneyVisible: () => boolean
  signal: AbortSignal
  /** The host unmounts the chart, spoken summary and derived values together. */
  unmount: () => void
}>

function enabled(id: MoneyId): boolean {
  if (!isFlagOn('habitGoals') || !isFlagOn('money') || !isFlagOn('moneyWorkspace')) return false
  switch (id) {
    case 'money.estimate': return isFlagOn('moneyTerms')
    case 'money.portfolio':
    case 'money.unrealised': return isFlagOn('moneyInvest')
    case 'money.stock':
    case 'money.goal': return isFlagOn('moneySupplies')
    default: return true
  }
}
function adapter(id: MoneyId, sources?: MoneySources) {
  if (id === 'money.expense') return undefined // OS-L75 resolves value dates under RLS.
  if (id === 'money.estimate' || id === 'money.interest') return sources?.terms
  if (id === 'money.stock' || id === 'money.goal') return sources?.stock
  return sources?.totals
}
export function listMoneyMeasures(sources?: MoneySources) {
  return Object.values(measures).filter(({measure_id:id, sensitivity}) => {
    if (sensitivity !== 'money') return false
    return enabled(id as MoneyId) && (id === 'money.expense' || !!adapter(id as MoneyId, sources))
  })
}

export type MoneyAccess = {
  read(): Promise<MoneyReading>
  remove(): Promise<boolean>
}

/** Call only after the owner accepts this exact rule/version, placement,
 * unit and civil window. Package approval is a separate host decision. */
export async function approveMoney(request: MoneyScope, expiresAt: number, host: MoneyHost): Promise<MoneyAccess | null> {
  try { return await connect(request,expiresAt,host) }
  catch { return null }
}

async function connect(request: MoneyScope, expiresAt: number, host: MoneyHost): Promise<MoneyAccess | null> {
  if (!isMoneyScope(request) || !Number.isSafeInteger(expiresAt) ||
      expiresAt <= Date.now() || expiresAt > Date.now() + 60_000) return null
  const scope = Object.freeze({...request})
  const owner = authOwner(), generation = authGeneration()
  const source = adapter(scope.measure_id, host.sources)
  if (!owner || (!source && scope.measure_id !== 'money.expense')) return null
  const visible = () => host.moneyVisible() && source?.visible?.() !== false
  const life = new AbortController()
  const current = () => !life.signal.aborted && !host.signal.aborted && owner === authOwner() &&
    generation === authGeneration() && getMode() === 'live' && enabled(scope.measure_id) &&
    Date.now() < expiresAt && adapter(scope.measure_id, host.sources) === source && host.current()
  if (!current() || !visible()) return null
  const session = await getMoneyOwnerSession()
  if (!current() || session.owner !== owner || !session.sessionId || !visible()) return null
  const approved = await session.client.rpc('money_widget_approve',
    {p_scope:scope,p_expires_at:new Date(expiresAt).toISOString()})
  if (approved.error || typeof approved.data !== 'string' || !approved.data) return null
  const grant = approved.data
  let removed: Promise<boolean> | undefined
  async function erase() {
    try {
      session.assertCurrent()
      const result = await session.client.rpc('habit_remove_measure',{p_grant:grant,p_erase:false})
      return !result.error && result.data === true
    } catch { return false }
  }
  function remove() {
    if (!removed) {
      removed = erase()
      life.abort()
      host.unmount()
    }
    return removed
  }
  const close = () => { void remove() }
  host.signal.addEventListener('abort',close,{once:true,signal:life.signal})
  const offOwner = onAccountChange(close)
  const offSource = source?.subscribe(close)
  const timeout = setTimeout(close,Math.max(0,expiresAt-Date.now()))
  life.signal.addEventListener('abort',()=>{
    clearTimeout(timeout)
    offOwner()
    offSource?.()
  },{once:true})
  if (!current() || !visible()) { await remove(); return null }

  function stop(reason: 'denied' | 'hidden' | 'stale' | 'unavailable'): MoneyReading {
    close()
    return withheld(scope, reason)
  }
  const check = () => !current() ? 'denied' : !visible() ? 'hidden' : null
  async function permit() {
    session.assertCurrent()
    const {data,error} = await session.client.rpc('money_widget_read',{p_grant:grant,p_scope:scope})
    session.assertCurrent()
    return error ? null : data
  }
  async function read(): Promise<MoneyReading> {
    try {
      const before = check()
      if (before) return stop(before)
      const auth = await permit()
      const blocked = check()
      if (blocked || auth?.coverage === 'hidden') return stop(blocked ?? 'hidden')
      if (!auth || auth.coverage === 'denied') return stop('denied')
      if (!source) {
        if (auth.coverage !== 'complete' || auth.unit !== scope.unit) return stop('unavailable')
        const reading = project(scope, owner!, auth.version, {owner:owner!, scope, revision:auth.version,
          coverage:'complete', asOf:auth.as_of, spendMinor:auth.value, excluded:['pending','transfers','reversals']})
        if (reading.coverage !== 'complete') close()
        return reading
      }
      if (auth.coverage !== 'approved') return stop('denied')
      const revision = source.revision(owner!, scope)
      if (!revision) return stop('unavailable')
      const total = await source.read(owner!, scope, life.signal).catch(()=>null)
      const changed = check()
      if (changed) return stop(changed)
      const after = await permit()
      const revoked = check()
      if (revoked || after?.coverage !== 'approved') {
        return stop(revoked ?? (after?.coverage === 'hidden' ? 'hidden' : 'denied'))
      }
      if (revision !== source.revision(owner!,scope)) return stop('stale')
      const result = project(scope,owner!,revision,total)
      if (result.coverage !== 'complete') close()
      return result
    } catch { return stop('denied') }
  }
  return {read,remove}
}
