import type { SupplyItem } from './contract'
import { servingDescriptor } from '../habits/stock'
import { validDay } from '../habits/registry'
import { period, revision, type Revision } from '../../habits/rules'
import { evaluatePeriod } from '../../habits/evaluate'
import { DAY } from '../../lib/calendar'

export type ServingSize = Readonly<{ packQuantity: number; servingsPerPack: number }>
export type UsageFact = Readonly<{
  id: string
  revision: number
  on: string
  stockOn?: string
  kind: 'count' | 'level' | 'purchase' | 'personal' | 'household' | 'waste' | 'lost'
  quantity: number | null
  entryId?: string
  goalId?: string
  voided?: boolean
}>

const amount = (n: unknown): n is number => typeof n === 'number' && n >= 0 && Number.isFinite(n) && n <= Number.MAX_SAFE_INTEGER
const validSize = (s: ServingSize | null): s is ServingSize => !!s && amount(s.packQuantity) &&
  s.packQuantity > 0 && Number.isSafeInteger(s.servingsPerPack) && s.servingsPerPack > 0

/** A pack definition is explicit. Even a single unit need not be a serving. */
export function servings(quantity: number | null, size: ServingSize | null): number | null {
  if (!validSize(size) || !amount(quantity)) return null
  const count = quantity * size.servingsPerPack / size.packQuantity
  const rounded = Math.round(count)
  return Number.isSafeInteger(rounded) && Math.abs(rounded - count) <= Math.min(1e-8, 4 * Number.EPSILON * Math.max(1, count))
    ? rounded : null
}

function resolved(rows: readonly UsageFact[]) {
  const latest = new Map<string, UsageFact>()
  for (const row of rows) {
    if (!['count','level','purchase','personal','household','waste','lost'].includes(row.kind) ||
        !row.id || !validDay(row.on) || (row.stockOn !== undefined && !validDay(row.stockOn)) || !Number.isSafeInteger(row.revision) || row.revision < 1 ||
        !(amount(row.quantity) || (row.kind === 'level' && row.quantity === null)) ||
        (row.entryId !== undefined && (row.kind !== 'purchase' || !row.entryId)) ||
        (row.goalId !== undefined && (row.kind !== 'personal' || !row.goalId))) {
      throw new RangeError('Invalid stock observation')
    }
    const prior = latest.get(row.id)
    if (prior && (prior.kind !== row.kind || prior.stockOn !== row.stockOn || prior.goalId !== row.goalId || prior.entryId !== row.entryId ||
        (prior.revision === row.revision && (row.on !== prior.on || row.quantity !== prior.quantity ||
         row.voided !== prior.voided || row.goalId !== prior.goalId)))) throw new RangeError('Conflicting observation')
    if (!prior || prior.revision < row.revision) latest.set(row.id, row)
  }
  return [...latest.values()].filter(row => !row.voided).sort((a, b) => (a.stockOn ?? a.on).localeCompare(b.stockOn ?? b.on))
}

/** Supply history is in insertion order. Later corrections replace the original
 * observation for both inventory and the goal, without editing the expense. */
export function stockSummary(rows: readonly UsageFact[], through: string, size: ServingSize | null) {
  if (!validDay(through)) throw new RangeError('Invalid stock date')
  const entries = new Map<string, UsageFact>()
  let remaining: number | null = null
  let unknown = false
  let bought = 0, personal = 0, shared = 0, wasted = 0, lost = 0, adjustment = 0
  for (const row of resolved(rows)) {
    if ((row.stockOn ?? row.on) > through) continue
    const qty = row.quantity
    if (qty === null) { remaining = null; unknown = true; continue }
    if (row.kind === 'count' || row.kind === 'level') {
      adjustment += qty - (remaining ?? 0)
      remaining = qty
      unknown = false
    } else if (row.kind === 'purchase') {
      if (row.entryId) {
        const seen = entries.get(row.entryId)
        if (seen) {
          if (seen.quantity !== qty || seen.on !== row.on) throw new RangeError('Check this purchase')
          continue
        }
        entries.set(row.entryId, row)
      }
      bought += qty
      if (!unknown) remaining = (remaining ?? 0) + qty
    } else {
      if (row.kind === 'personal') personal += qty
      else if (row.kind === 'household') shared += qty
      else if (row.kind === 'waste') wasted += qty
      else lost += qty
      const delta: number | null = remaining === null ? null : remaining - qty
      remaining = delta === null || delta < -1e-10 ? null : Math.max(0,delta)
      unknown = remaining === null
    }
  }
  return { bought, personal, shared, wasted, lost, adjustment, remaining,
    inStock: servings(remaining, size), personalServings: servings(personal, size) }
}

export async function servingGoal(itemId: string, zone: string, day: string, size: ServingSize,
  compare: 'lte' | 'gte', target: number): Promise<Revision> {
  if (!validSize(size) || !itemId || !Number.isSafeInteger(target) || target < 1 || target > 999999 ||
      !Number.isSafeInteger(Math.round(size.packQuantity * 1e10)) ||
      Math.round(size.packQuantity * 1e10) % size.servingsPerPack) throw Error('Check the pack size and servings.')
  const id = crypto.randomUUID()
  const bytes = new TextEncoder().encode(JSON.stringify([id,itemId,zone,size.packQuantity,size.servingsPerPack,compare,target]))
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  const digest = [...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join('')
  const rule = {id, version: 1, effectiveOn: day, paused: false, zone, rolloverHour: 0, coverage:'complete', streak:'off',
    cycle: {kind:'week', startsOn:1}, eligibleDays:[0,1,2,3,4,5,6],
    bindings: [{alias:'servings', digest, measure:servingDescriptor.measure_id, mode:'total'}],
    condition: {op:'count', alias:'servings', unit:'count', compare, target}} as const
  const first = revision(rule)
  return revision({...first, effectiveOn:period(first,day).startOn})
}

export type UsageGoal = Readonly<{ rule: Revision; alias: string; size: ServingSize | null }>
export type UsageHistory = Readonly<{ rows: readonly UsageFact[]; version: string; asOf: number }>

/** The owner-selected count rule and period evaluator are the same as Progress.
 * Every read uses a fresh permission check and is limited to the chosen goal. */
export async function usagePeriod(goal: UsageGoal, day: string, now: number, signal: AbortSignal,
  read: () => UsageHistory | null) {
  const {rule, alias, size} = goal
  const window = period(rule, day)
  let count: number | null = null
  const result = await evaluatePeriod(rule, window, now, async binding => {
    if (signal.aborted || rule.cycle.kind !== 'week' || rule.bindings.length !== 1 ||
        binding.alias !== alias || binding.measure !== servingDescriptor.measure_id || binding.mode !== 'total' ||
        rule.condition.op !== 'count' || rule.condition.alias !== alias) return {coverage: 'unavailable'}
    const history = read()
    if (!history) return {coverage: 'hidden'}
    const included = resolved(history.rows).filter(row => row.kind === 'personal' && row.goalId === rule.id &&
      row.on >= window.startOn && row.on < window.endOn)
    count = servings(included.reduce((sum, row) => sum + (row.quantity ?? 0), 0), size)
    if (count === null) return {coverage: 'unavailable'}
    return {coverage: 'complete', unit: servingDescriptor.unit, version: history.version, as_of: history.asOf, value: count}
  }, signal)
  return { result, count: result.versions[alias] ? count : null }
}

export function correctedWeeks(rule: Revision, before: string, after: string) {
  return [...new Set([period(rule, before).startOn, period(rule, after).startOn])].sort()
}

export type StockInput = Pick<SupplyItem, 'dailyRate' | 'reorderAt' | 'expiresOn' | 'levelEstimate' | 'grade' | 'unit'>
export function stockForecast(item: StockInput, today: string, quantity: number | null, lastFull: number | null) {
  if (!validDay(today)) throw new RangeError('Invalid stock date')
  const rate = item.dailyRate
  const reliable = item.grade !== 'missing' && item.grade !== 'stale' && amount(quantity)
  const knownRate = reliable && amount(rate) && rate > 0
  const range = knownRate ? item.levelEstimate?.runout : undefined
  const daysToEmpty = knownRate ? (amount(range?.median) ? range.median : Math.ceil(quantity / rate)) : null
  const daysToRefill = knownRate && amount(item.reorderAt) ? Math.ceil(Math.max(0, quantity - item.reorderAt) / rate) : null
  const expiresIn = item.expiresOn && validDay(item.expiresOn) ? (Date.parse(item.expiresOn) - Date.parse(today)) / DAY : null
  const expiryFirst = expiresIn !== null && (daysToEmpty === null || expiresIn < daysToEmpty)
  const level = reliable && amount(lastFull) && lastFull > 0 && quantity <= lastFull &&
    amount(item.reorderAt) && item.reorderAt <= lastFull ? {quantity, full: lastFull, refill: item.reorderAt, unit: item.unit} : null
  const text = daysToEmpty === null ? 'Not enough use recorded to estimate'
    : daysToEmpty === 0 ? 'Out of stock' : 'About ' + daysToEmpty + (daysToEmpty === 1 ? ' day left' : ' days left')
  return {text, daysToEmpty, daysToRefill, expiryFirst, expiresIn, level,
    range: range && amount(range.low) && amount(range.high) && range.low <= range.high ? range : null}
}

export function refillDue(item: Pick<SupplyItem, 'id' | 'reorderAt'>, today: string, quantity: number | null,
  open: readonly {supplyId: string | null; status: string}[], snoozedUntil: string | null) {
  return validDay(today) && amount(quantity) && amount(item.reorderAt) && quantity <= item.reorderAt &&
    (!snoozedUntil || (validDay(snoozedUntil) && snoozedUntil <= today)) &&
    !open.some(row => row.supplyId === item.id && row.status === 'needed')
}
