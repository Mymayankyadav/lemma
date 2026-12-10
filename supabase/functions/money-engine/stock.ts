import { dayNumber } from '../_shared/money/stats.ts'
import { levelQuantile, levelRunout, startLevelParticles, updateLevelParticles } from '../_shared/money/supplies.ts'
import type { LevelObservation, LevelState } from '../_shared/money/supplies.ts'

type StockEvent = {
  id: string
  on: string
  kind: 'count' | 'level' | 'enough' | 'low' | 'out' | 'purchase' | 'use' | 'waste'
  quantity: number
}

export interface LevelStockInput {
  id: string
  on: string
  version: number
  sourceId: string
  sourceOn?: string
  expiresOn: string | null
  dailyRate: number
  lowAt: number
  events: StockEvent[]
}

const numericStock = (kind: StockEvent['kind']) => kind === 'count' || kind === 'level'
const observedStock = (kind: StockEvent['kind']) => numericStock(kind) || kind === 'enough' || kind === 'low' || kind === 'out'
const validQuantity = (quantity: number) => Number.isFinite(quantity) && quantity >= 0 && quantity <= 1e12

function learnDailyRate(events: readonly StockEvent[]): number {
  let anchor: StockEvent | undefined
  let additions = 0
  let recordedUse = 0
  let consumed = 0
  let days = 0
  for (const event of events) {
    if (numericStock(event.kind)) {
      if (anchor) {
        const elapsed = dayNumber(event.on) - dayNumber(anchor.on)
        const use = anchor.quantity + additions - event.quantity
        // A count higher than the accounted stock implies an unrecorded addition.
        if (elapsed > 0 && use >= recordedUse) {
          consumed += use
          days += elapsed
        }
      }
      anchor = event
      additions = 0
      recordedUse = 0
    } else if (event.kind === 'purchase') {
      additions += event.quantity
    } else if (event.kind === 'use' || event.kind === 'waste') {
      recordedUse += event.quantity
    }
  }
  return days ? consumed / days : 0
}

function observation(event: StockEvent): LevelObservation | undefined {
  if (numericStock(event.kind)) return { kind: 'count', level: event.quantity }
  if (event.kind === 'enough' || event.kind === 'low' || event.kind === 'out') return { kind: event.kind }
  return undefined
}

export function estimateLevelStock(input: LevelStockInput) {
  const today = dayNumber(input.on)
  const expires = input.expiresOn ? dayNumber(input.expiresOn) : Infinity
  const { events, lowAt } = input
  if (!Number.isFinite(today) || expires < today || !validQuantity(lowAt) || lowAt <= 0 ||
      !Array.isArray(events) || events.length < 1 || events.length > 80) return null
  const validKinds = ['count', 'level', 'enough', 'low', 'out', 'purchase', 'use', 'waste']
  // Freshness follows recording order, while the calculation retains the 80
  // most recent effective dates. A historical backfill can be outside that window.
  const sourceDay = input.sourceOn ? dayNumber(input.sourceOn) : NaN
  const sourceBeforeWindow = events.length === 80 && Number.isFinite(sourceDay) &&
    sourceDay >= today - 90 && sourceDay < dayNumber(events[0].on)
  if (events.some((event, index) => {
    const day = dayNumber(event.on)
    return !Number.isFinite(day) || day < today - 90 || day > today ||
      (index > 0 && day < dayNumber(events[index - 1].on)) || !validKinds.includes(event.kind) || !validQuantity(event.quantity)
  }) || (!sourceBeforeWindow && !events.some(event => event.id === input.sourceId))) return null
  const latest = events.filter(event => observedStock(event.kind)).at(-1)
  if (!latest || today - dayNumber(latest.on) > (input.expiresOn ? 14 : 60)) return null
  const anchorIndex = events.findIndex(event => numericStock(event.kind) || event.kind === 'out')
  if (anchorIndex < 0) return null
  const anchor = events[anchorIndex]
  const rate = input.dailyRate > 0 ? input.dailyRate : learnDailyRate(events)
  if (!validQuantity(rate) || rate <= 0) return null
  const seed = `${input.id}:${input.version}`
  let particles: LevelState = startLevelParticles(anchor.kind === 'out' ? 0 : anchor.quantity, rate, seed)
  let day = dayNumber(anchor.on)
  const useDays = new Set(events.filter(event => event.kind === 'use' || event.kind === 'waste').map(event => event.on))
  for (const event of events.slice(anchorIndex + 1)) {
    const nextDay = dayNumber(event.on)
    particles = updateLevelParticles({ particles, days: nextDay - day, lowAt, seed: `${seed}:${event.id}:advance`,
      recordedUseOnLastDay: useDays.has(event.on) })
    day = nextDay
    const reading = observation(event)
    if (reading) {
      // A new numeric report can establish stock after a missing purchase.
      if (reading.kind === 'count' && reading.level > 0 && levelQuantile(particles, .9) < .5 * reading.level) {
        particles = startLevelParticles(reading.level, rate, `${seed}:${event.id}:count`)
      }
      particles = updateLevelParticles({ particles, days: 0, lowAt, observation: reading, seed: `${seed}:${event.id}:observe` })
    } else {
      const quantity = event.kind === 'purchase' ? event.quantity : -event.quantity
      particles = particles.map(particle => ({ ...particle, level: Math.max(0, particle.level + quantity) }))
    }
  }
  particles = updateLevelParticles({ particles, days: today - day, lowAt, seed: `${seed}:${input.on}:current` })
  // Persist numeric estimates and an interval only for an estimate based on a numeric anchor.
  const runout = levelRunout(particles, `${seed}:${input.on}`, expires === Infinity ? 30 : Math.min(30, expires - today + 1))
  if (!runout) return null
  return { id: input.id, version: input.version, sourceId: input.sourceId,
    quantity: levelQuantile(particles, .5), low: levelQuantile(particles, .1), high: levelQuantile(particles, .9),
    runout: { low: runout.low, median: runout.median, high: runout.high } }
}

type SupplyLevelRpc = (name: string, args: Record<string, unknown>) =>
  PromiseLike<{ data: unknown; error: unknown }>

// Keep paging and checkpointing independent of the edge HTTP adapter so the
// native SQL regressions execute the same worker path as production.
export async function refreshSupplyLevelEstimates(rpc: SupplyLevelRpc, jobId: string, leaseId: string) {
  let after: string | undefined
  for (;;) {
    const args = { p_job_id: jobId, p_lease_id: leaseId }
    const stockInputs = after === undefined ? await rpc('money_supply_level_inputs', args)
      : await rpc('money_supply_level_page', { ...args, p_after: after })
    if (stockInputs.error) return 'stock_inputs_unavailable'
    const stocks = stockInputs.data as LevelStockInput[]
    const estimates = stocks.map(estimateLevelStock).filter(estimate => estimate !== null)
    if (estimates.length) {
      const stored = await rpc('money_supply_level_store', {
        ...args, p_on: stocks[0].on, p_results: estimates,
      })
      if (stored.error) return 'stock_checkpoint_unavailable'
    }
    if (stocks.length < 50) return null
    after = stocks[stocks.length - 1].id
  }
}
