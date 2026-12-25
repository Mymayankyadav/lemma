import {addDays} from '../../../lib/calendar'
import {getMoneyApi} from '../api'
import {checkActivity} from '../stockActivity'
import {usagePeriod} from '../stockUsage'
import type {MoneySource} from './index'
import type {MoneyScope} from './project'

/** The owner chooses the item and conversion in Inventory. Its identifier,
 * usage history and goal rule never enter a package or a rendered series. */
type Selection = Readonly<{
  owner: string
  itemId: string
  itemVersion: number
  goalId: string
  goalVersion: number
  binding: string
}>
type StockGrant = {
  selected: () => Selection | null
  subscribe: MoneySource['subscribe']
}

export function stockSource(grant: StockGrant): MoneySource | undefined {
  if (!getMoneyApi().stockActivity) return undefined
  const selection = grant.selected()
  if (!selection || !selection.owner || !selection.itemId || !selection.goalId) return undefined
  const initial = Object.freeze({...selection})
  function revision(owner:string, scope:MoneyScope) {
    const active = grant.selected()
    if (!active || active.owner !== owner || owner !== initial.owner ||
        scope.binding !== initial.binding || active.binding !== initial.binding ||
        active.itemId !== initial.itemId || active.itemVersion !== initial.itemVersion ||
        active.goalId !== initial.goalId || active.goalVersion !== initial.goalVersion ||
        (scope.measure_id !== 'money.stock' && scope.measure_id !== 'money.goal')) return null
    return active.itemVersion + '_' + active.goalVersion
  }
  return {
    revision, subscribe:invalidate => grant.subscribe(invalidate),
    async read(owner, scope, signal) {
      const version = revision(owner,scope)
      if (!version || signal.aborted) return null
      const raw = await getMoneyApi().stockActivity?.(initial.itemId, true)
      if (!raw || signal.aborted || raw.version !== initial.itemVersion || version !== revision(owner,scope)) return null
      const day = addDays(scope.end_on,-1)
      const {summary,goal,rows} = checkActivity(raw,day,true)
      if (!goal || goal.rule.id !== initial.goalId || goal.rule.version !== initial.goalVersion ||
          goal.rule.zone !== scope.zone || goal.rule.paused) return null
      const asOf = Date.now()
      const header = {scope,owner,revision:version,asOf,coverage:'complete' as const}
      if (scope.measure_id === 'money.stock') return {...header,stockServings:summary.inStock ?? undefined}
      const result = await usagePeriod(goal,day,asOf,signal,()=>
        !signal.aborted && version === revision(owner,scope) ? {rows,version,asOf} : null)
      const period = result.result.period
      if (period.startOn !== scope.start_on || period.endOn !== scope.end_on || signal.aborted) return null
      return {...header,personalGoalCount:result.count ?? undefined}
    },
  }
}
