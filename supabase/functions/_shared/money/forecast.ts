import {
  addBusinessDays, addDays, average, beta, clamp, dayNumber, drawLogAmount, gamma, median, moneyAdd, moneyInt, moneyRound, pickWeighted, poisson,
  quantile, seedFor, sortNumbers, sortedQuantile, stream, sum, updateNormalInverseGamma, weekday,
} from './stats.ts'
import type { NormalInverseGamma, Random } from './stats.ts'

export interface EssentialSpend {
  id: string
  rate: number
  ratePosterior?: { shape: number; exposure: number }
  amount: { meanMinor: number; gammaShape?: number; logPosterior?: NormalInverseGamma; maximumMinor?: number }
  weekdayMultipliers?: readonly number[]
  medianByWeekdayMinor?: readonly number[]
  paydayMultiplier?: number
  monthMultipliers?: readonly number[]
  learning?: boolean
}

export interface CoverageGap {
  id: string
  days: number
  alertsMatched: number
  statementRows: number
  dailyOutflowRate: number
  meanOutflowMinor: number
  historicalGapP90Minor: number
}

export interface CashEvent {
  id: string
  on: string
  kind: 'income' | 'bill' | 'sip' | 'one_off'
  amountMinor: number
  upperAmountMinor?: number
  amountModel?: NormalInverseGamma
  offsets?: readonly { value: number; weight: number }[]
  offsetUnit?: 'business_days'
  skipProbability?: number
  confirmed?: boolean
  horizonAnchor?: boolean
  /** Lower values occur earlier within the same day. */
  order?: number
}

export interface CashflowInput {
  owner: string
  watermark: string
  policyVersion: string
  startOn: string
  days: number
  startingMinor: number
  confirmedStartingMinor?: number
  reserveMinor: number
  countExpectedIncome: boolean
  bufferDays?: number
  fallbackHorizonDays?: number
  nominalHorizonDays?: number
  essentials: readonly EssentialSpend[]
  events: readonly CashEvent[]
  gaps?: readonly CoverageGap[]
  paths?: number
  /** Stratifies the anchor timing distribution for controlled simulation fixtures. */
  stratifyAnchor?: boolean
  scenarioIncomeId?: string
}

export interface CashScenario {
  incomeDelayDays?: number
  essentialsIncrease?: number
  billIncrease?: number
  confirmedOnly?: boolean
  shock?: { on: string; amountMinor: number }
  purchase?: { on: string; amountMinor: number }
  freeze?: 'gap' | 'essentials' | 'bill' | 'income_timing'
}

export interface CashPath {
  cashMinor: number[]
  minimumMinor: number
  minimumDay: number
  horizonDay: number
  /** Day the selected income arrived. Null means it was not received. */
  incomeDay?: number | null
}

export const cashConfidenceLevels = [90, 95, 99] as const
export type CashConfidence = typeof cashConfidenceLevels[number]
export type CashRange = { lowMinor: number; highMinor: number }
export type CashSeries = { p50: number; ranges?: Partial<Record<CashConfidence, CashRange>> }
export interface CashBreakdown {
  startOn: string
  minimumOn: string
  minimumMinor: number
  startingMinor: number
  incomeMinor: number
  scheduledMinor: number
  essentialsMinor: number
  uncoveredMinor: number
}
export type CashReserveBound = { certainty: CashConfidence; minimumOn: string; minimumMinor: number; incomeDelayed: boolean }
export type ForecastCashEvent = { id: string; date: string; amountMinor: number; kind: CashEvent['kind']; estimated?: boolean; dueOn?: string }
export interface CashForecastExplanation {
  baseline: CashBreakdown | null
  bounds?: CashReserveBound[]
  income?: { id: string; date: string }
  events?: ForecastCashEvent[]
}

export interface ForecastDay {
  on: string
  q05: number
  q10: number
  q25: number
  q50: number
  q75: number
  q90: number
  q95: number
  breachProbability: number
}

export interface ForecastSummary {
  seed: number
  asOf: string
  watermark: string
  policyVersion: string
  horizonEnd: string
  medianHorizonEnd: string
  daily: ForecastDay[]
  minima: { q01: number; q05: number; q10: number; q50: number }
  lowestPoint: { on: string; q05: number; q50: number }
  safeToSpend: Record<'0.90' | '0.95' | '0.99', number>
  calibratedBound: { appliedAlpha: number; minimumMinor: number }
  sampleCount: number
  learning: boolean
}

const eligibleIncome = (event: CashEvent, input: CashflowInput, scenario: CashScenario) =>
  event.kind !== 'income' || event.confirmed || (input.countExpectedIncome && !scenario.confirmedOnly)
const clampHorizon = (days: number, horizon: number) => Math.min(days - 1, Math.max(0, horizon))
const compoundSpend = (rate: number, model: EssentialSpend['amount'], random: Random) => {
  const count = poisson(Math.min(500, rate), random)
  if (!count) return 0
  if (!model.logPosterior) {
    const shape = model.gammaShape ?? 1
    return moneyRound(gamma(count * shape, model.meanMinor / shape, random))
  }
  let total = 0
  const maximum = model.maximumMinor ?? model.meanMinor * 50
  for (let index = 0; index < count; index++) total += Math.min(maximum, drawLogAmount(model.logPosterior, random))
  return moneyRound(total)
}

function checkInput(input: CashflowInput): void {
  if (!Number.isFinite(dayNumber(input.startOn)) || !Number.isInteger(input.days) || input.days < 1 || input.days > 366 ||
    !moneyInt(input.startingMinor) || !moneyInt(input.reserveMinor) || input.reserveMinor < 0 ||
    (input.confirmedStartingMinor !== undefined && !moneyInt(input.confirmedStartingMinor))) throw new RangeError('Invalid cash forecast inputs')

  if (input.events.some(event => !Number.isFinite(dayNumber(event.on)) || !moneyInt(event.amountMinor) || event.amountMinor < 0 ||
    (event.upperAmountMinor !== undefined && (!moneyInt(event.upperAmountMinor) || event.upperAmountMinor < 0)) ||
    event.offsets?.some(offset => !Number.isSafeInteger(offset.value) || !Number.isFinite(offset.weight) || offset.weight < 0 ||
      (event.offsetUnit === 'business_days' && (offset.value < -3 || offset.value > 7))))) {
    throw new RangeError('Invalid forecast event')
  }
  if (input.essentials.some(model => !Number.isFinite(model.rate) || model.rate < 0 ||
    !moneyInt(model.amount.meanMinor) || model.amount.meanMinor < 0)) throw new RangeError('Invalid essential spend model')
  if (input.gaps?.some(gap => !Number.isFinite(gap.dailyOutflowRate) || gap.dailyOutflowRate < 0 ||
    !Number.isInteger(gap.days) || gap.days < 0 || !Number.isInteger(gap.alertsMatched) || gap.alertsMatched < 0 ||
    !Number.isInteger(gap.statementRows) || gap.statementRows < gap.alertsMatched || !moneyInt(gap.meanOutflowMinor) ||
    gap.meanOutflowMinor < 0 || !moneyInt(gap.historicalGapP90Minor) || gap.historicalGapP90Minor < 0)) {
    throw new RangeError('Invalid coverage gap')
  }
}

function checkScenario(scenario: CashScenario): void {
  if ([scenario.essentialsIncrease, scenario.billIncrease].some(value => value !== undefined && (!Number.isFinite(value) || value < -1)) ||
    (scenario.incomeDelayDays !== undefined && !Number.isSafeInteger(scenario.incomeDelayDays)) ||
    [scenario.purchase, scenario.shock].some(row => row && (!Number.isFinite(dayNumber(row.on)) || !moneyInt(row.amountMinor) || row.amountMinor < 0))) {
    throw new RangeError('Invalid cash forecast scenario')
  }
}

function cashEvents(input: CashflowInput, scenario: CashScenario, seed: number, path: number, totalPaths: number) {
  const anchorDraw = (path + 0.5) / totalPaths
  return input.events.flatMap(event => {
    if (!eligibleIncome(event, input, scenario)) return []
    const random = stream(seed, path, 'event', event.id)
    const skipped = random() < (event.skipProbability ?? 0) && !event.confirmed
    const timing = random()
    const drawnOffset = pickWeighted(event.offsets ?? [], input.stratifyAnchor && event.horizonAnchor ? anchorDraw : timing) ?? 0
    const offset = event.confirmed || (event.kind === 'income' && scenario.freeze === 'income_timing') ? 0 : drawnOffset
    const lateDays = event.kind === 'income' && !event.confirmed ? scenario.incomeDelayDays ?? 0 : 0
    const day = Math.max(0, dayNumber(event.on) - dayNumber(input.startOn) + offset + lateDays)
    const isBill = event.kind === 'bill' || event.kind === 'one_off'
    const amount = !event.confirmed && event.amountModel && !(isBill && scenario.freeze === 'bill')
      ? Math.min(10 * event.amountMinor, drawLogAmount(event.amountModel, random))
      : event.amountMinor
    return skipped ? [] : [{ event, day, amount: moneyRound(amount * (isBill ? 1 + (scenario.billIncrease ?? 0) : 1)) }]
  }).sort((a, b) => a.day - b.day || (a.event.order ?? 0) - (b.event.order ?? 0) ||
    Number(a.event.kind === 'income') - Number(b.event.kind === 'income') || a.event.id.localeCompare(b.event.id))
}

/** A path's random streams depend on its absolute index, so retries and scenarios share the same draws. */
export function simulateCashflow(
  input: CashflowInput, scenario: CashScenario = {}, slice?: { offset: number; count: number },
): CashPath[] {
  checkInput(input)
  checkScenario(scenario)
  const seed = seedFor(input.owner, input.watermark, input.policyVersion)
  const totalPaths = input.paths ?? 4000
  const offset = slice?.offset ?? 0
  const count = slice?.count ?? totalPaths
  if (!Number.isInteger(totalPaths) || totalPaths < 1 || totalPaths > 200_000 ||
    !Number.isInteger(offset) || !Number.isInteger(count) || offset < 0 || count < 0 || offset + count > totalPaths) {
    throw new RangeError('Invalid forecast path slice')
  }
  const dates = Array.from({ length: input.days }, (_, day) => addDays(input.startOn, day))
  const dayOfWeek = dates.map(weekday)
  const month = dates.map(date => Number(date.slice(5, 7)) - 1)
  const timingInput: CashflowInput = {
    ...input, events: input.events.map(event => {
      if (event.offsetUnit !== 'business_days' || !event.offsets) return event
      const anchor = dayNumber(event.on)
      const offsets = event.offsets.map(row => ({ ...row, value: dayNumber(addBusinessDays(event.on, row.value)) - anchor }))
      return { ...event, offsets }
    }),
  }
  const shockDay = scenario.shock ? dayNumber(scenario.shock.on) - dayNumber(input.startOn) : -1
  const purchaseDay = scenario.purchase ? dayNumber(scenario.purchase.on) - dayNumber(input.startOn) : -1
  return Array.from({ length: count }, (_, index) => {
    const path = index + offset
    const gapDraw = (input.gaps ?? []).reduce((gap, account) => {
      const random = stream(seed, path, 'gap', account.id)
      const misses = Math.max(0, account.statementRows - account.alertsMatched)
      const coverage = scenario.freeze === 'gap' ? (1 + account.alertsMatched) / (2 + account.alertsMatched + misses)
        : beta(1 + account.alertsMatched, 1 + misses, random)
      const rate = Math.max(0, account.days * account.dailyOutflowRate * (1 - coverage))
      return gap + (scenario.freeze === 'gap' ? moneyRound(rate * account.meanOutflowMinor)
        : compoundSpend(rate, { meanMinor: account.meanOutflowMinor }, random))
    }, 0)
    const events = cashEvents(timingInput, scenario, seed, path, totalPaths)
    const anchor = events.find(({ event }) => event.kind === 'income' && event.horizonAnchor)
    const incomeDay = input.scenarioIncomeId === undefined ? undefined :
      events.find(({ event }) => event.id === input.scenarioIncomeId)?.day ?? null
    const horizonDay = clampHorizon(input.days, anchor ? anchor.day + (input.bufferDays ?? 2) : (input.fallbackHorizonDays ?? 30) - 1)
    const rates = input.essentials.map(model => model.ratePosterior
      ? gamma(model.ratePosterior.shape, 1 / model.ratePosterior.exposure, stream(seed, path, 'rate', model.id))
      : model.rate)
    let cash = moneyAdd(input.startingMinor, -gapDraw)
    let minimumMinor = cash
    let minimumDay = 0
    let eventIndex = 0
    let payday = -1000
    const updateMinimum = (day: number) => {
      if (day <= horizonDay && cash < minimumMinor) { minimumMinor = cash; minimumDay = day }
    }
    const cashMinor = dates.map((_, day) => {
      while (events[eventIndex]?.day === day) {
        const { event, amount } = events[eventIndex++]
        cash = moneyAdd(cash, event.kind === 'income' ? amount : -amount)
        if (event.kind === 'income') payday = day
        updateMinimum(day)
      }
      if (shockDay === day) cash = moneyAdd(cash, -scenario.shock!.amountMinor)
      if (purchaseDay === day) cash = moneyAdd(cash, -scenario.purchase!.amountMinor)
      const spending = sum(input.essentials.map((model, i) => {
        const rate = rates[i] * (model.weekdayMultipliers?.[dayOfWeek[day]] ?? 1) *
          (day - payday <= 3 ? model.paydayMultiplier ?? 1 : 1) * (model.monthMultipliers?.[month[day]] ?? 1)
        const amount = scenario.freeze === 'essentials'
          ? model.medianByWeekdayMinor?.[dayOfWeek[day]] ?? moneyRound(model.rate * model.amount.meanMinor)
          : compoundSpend(rate, model.amount, stream(seed, path, 'essential', model.id, day))
        return moneyRound(amount * (1 + (scenario.essentialsIncrease ?? 0)))
      }))
      cash = moneyAdd(cash, -spending)
      updateMinimum(day)
      return cash
    })
    return { cashMinor, minimumMinor, minimumDay, horizonDay, ...(incomeDay !== undefined ? { incomeDay } : {}) }
  })
}

export function simpleCashflow(input: CashflowInput, scenario: CashScenario = {}, explain?: (value: CashBreakdown) => void): CashPath {
  checkInput(input)
  checkScenario(scenario)
  const events = input.events.filter(event => eligibleIncome(event, input, scenario))
  const origin = dayNumber(input.startOn)
  const anchor = events.filter(event => event.kind === 'income' && event.horizonAnchor)
    .map(event => Math.max(0, dayNumber(event.on) - origin + (event.confirmed ? 0 : scenario.incomeDelayDays ?? 0))).sort((a, b) => a - b)[0]
  const horizonDay = clampHorizon(input.days, input.nominalHorizonDays !== undefined ? input.nominalHorizonDays - 1 :
    anchor === undefined ? (input.fallbackHorizonDays ?? 30) - 1 : anchor + (input.bufferDays ?? 2))
  const due = Array.from({ length: input.days }, () => [] as CashEvent[])
  for (const event of events) {
    const day = Math.max(0, dayNumber(event.on) - origin + (event.kind === 'income' && !event.confirmed ? scenario.incomeDelayDays ?? 0 : 0))
    due[day]?.push(event)
  }
  const startingMinor = input.confirmedStartingMinor ?? input.startingMinor
  let cash = moneyAdd(startingMinor, ...(input.gaps ?? []).map(gap => -gap.historicalGapP90Minor))
  const uncoveredMinor = startingMinor - cash
  let minimumMinor = cash
  let minimumDay = 0
  let income = 0n, scheduled = 0n, essentials = 0n
  let minimumIncome = 0n, minimumScheduled = 0n, minimumEssentials = 0n
  const updateMinimum = (day: number) => {
    if (day > horizonDay || cash >= minimumMinor) return
    minimumMinor = cash
    minimumDay = day
    minimumIncome = income
    minimumScheduled = scheduled
    minimumEssentials = essentials
  }
  const cashMinor = due.map((dayEvents, day) => {
    const date = addDays(input.startOn, day)
    dayEvents.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || Number(a.kind === 'income') - Number(b.kind === 'income'))
    for (const event of dayEvents) {
      const amount = event.kind === 'income' ? event.amountMinor : -Math.ceil((event.upperAmountMinor ?? event.amountMinor)
        * (event.kind === 'bill' || event.kind === 'one_off' ? 1 + (scenario.billIncrease ?? 0) : 1))
      cash = moneyAdd(cash, amount)
      if (explain) {
        if (event.kind === 'income') income += BigInt(amount)
        else scheduled -= BigInt(amount)
      }
      updateMinimum(day)
    }
    if (scenario.shock?.on === date) cash = moneyAdd(cash, -scenario.shock.amountMinor)
    if (scenario.purchase?.on === date) cash = moneyAdd(cash, -scenario.purchase.amountMinor)
    const expected = sum(input.essentials.map(model => model.medianByWeekdayMinor?.[weekday(date)] ?? model.rate * model.amount.meanMinor))
    const spend = Math.ceil(1.2 * expected * (1 + (scenario.essentialsIncrease ?? 0)))
    cash = moneyAdd(cash, -spend)
    if (explain) essentials += BigInt(spend)
    updateMinimum(day)
    return cash
  })
  if (explain && !scenario.purchase && !scenario.shock) {
    const incomeMinor = Number(minimumIncome), scheduledMinor = Number(minimumScheduled), essentialsMinor = Number(minimumEssentials)
    if ([incomeMinor, scheduledMinor, essentialsMinor, uncoveredMinor].every(moneyInt)) explain({ startOn: input.startOn,
      minimumOn: addDays(input.startOn, minimumDay), minimumMinor, startingMinor,
      incomeMinor, scheduledMinor, essentialsMinor, uncoveredMinor })
  }
  return { cashMinor, minimumMinor, minimumDay, horizonDay }
}

function calibratedReserveRisk(targetAlpha: number, adaptedAlpha = targetAlpha): number {
  const nextLooserRisk = Math.min(1, ...[.01, .05, .10].filter(alpha => alpha > targetAlpha + 1e-10))
  return Math.min(adaptedAlpha, nextLooserRisk)
}

function thresholdRisk(alpha: number, targetAlpha: number, appliedAlpha: number): number {
  return alpha === targetAlpha ? appliedAlpha : alpha < targetAlpha ? Math.min(alpha, appliedAlpha) : alpha
}

export function forecastIncome(input: CashflowInput, through: string): CashEvent | undefined {
  return input.events.filter(event => event.kind === 'income' && !event.confirmed && event.on <= through && eligibleIncome(event, input, {}))
    .sort((a, b) => a.on.localeCompare(b.on) || a.id.localeCompare(b.id))[0]
}

export function reserveBounds(input: CashflowInput, paths: readonly CashPath[], appliedAlpha: number, targetAlpha = .05): CashReserveBound[] {
  const ordered = [...paths].sort((a, b) => a.minimumMinor - b.minimumMinor)
  const indices = ordered.map((_, index) => index)
  const dueOn = input.events.find(event => event.id === input.scenarioIncomeId)?.on
  const dueDay = dueOn ? dayNumber(dueOn) - dayNumber(input.startOn) : null
  return cashConfidenceLevels.flatMap(certainty => {
    const index = sortedQuantile(indices, thresholdRisk((100 - certainty) / 100, targetAlpha, appliedAlpha))
    if (index === null) return []
    const path = ordered[index]
    return [{ certainty, minimumOn: addDays(input.startOn, path.minimumDay), minimumMinor: path.minimumMinor,
      incomeDelayed: dueDay !== null && path.minimumDay >= dueDay && path.incomeDay !== undefined && (path.incomeDay === null || path.incomeDay > dueDay) &&
        (path.incomeDay === null || path.minimumDay < path.incomeDay) }]
  })
}

export function scheduledForecastEvents(input: CashflowInput, through: string): ForecastCashEvent[] {
  return input.events.filter(event => event.on <= through && eligibleIncome(event, input, {})).map(event => ({
    id: event.id, date: event.on < input.startOn ? input.startOn : event.on, kind: event.kind,
    amountMinor: event.kind === 'income' ? event.amountMinor : -(event.upperAmountMinor ?? event.amountMinor),
    ...(event.on < input.startOn ? { dueOn: event.on } : {}),
    ...(event.kind !== 'income' && event.upperAmountMinor !== undefined && event.upperAmountMinor !== event.amountMinor ? { estimated: true } : {}),
  }))
}

/** Summarize end-of-day cash within each timing scenario without combining the two distributions. */
export function cashScenarioSeries(paths: readonly CashPath[], days: number, withRanges: boolean): CashSeries[] {
  if (!paths.length) return []
  return Array.from({ length: days }, (_, index) => {
    const sorted = sortNumbers(paths.map(path => path.cashMinor[index]))
    const at = (probability: number) => sortedQuantile(sorted, probability)!
    return { p50: at(.5), ...(withRanges && paths.length > 1 ? {
      ranges: Object.fromEntries(cashConfidenceLevels.map(certainty => {
        const tail = (100 - certainty) / 200
        return [certainty, { lowMinor: at(tail), highMinor: at(1 - tail) }]
      })),
    } : {}) }
  })
}

export function cashForecastScenarios(input: CashflowInput, baseline: CashPath, through: string, paths?: readonly CashPath[]) {
  const income = forecastIncome(input, through)
  const day = income ? dayNumber(income.on) - dayNumber(input.startOn) : 0
  const displayDays = Math.min(input.days, dayNumber(through) - dayNumber(input.startOn) + 1)
  const onTime = paths && income ? paths.filter(path => path.incomeDay != null && path.incomeDay <= day) : paths ?? [baseline]
  const overdue = paths && income ? paths.filter(path => path.incomeDay === null || (path.incomeDay ?? day) > day) : []
  if (!paths && income) overdue.push(simpleCashflow({ ...input, nominalHorizonDays: baseline.horizonDay + 1,
    events: input.events.map(event => event.id === income.id ? { ...event, on: addDays(through, 1) } : event) }))
  return { income: income && { id: income.id, date: income.on },
    expected: cashScenarioSeries(onTime, displayDays, Boolean(paths)),
    delayed: cashScenarioSeries(overdue, displayDays, Boolean(paths)) }
}

export function safeToSpend(minimaMinor: readonly number[], reserveMinor: number, certainty = 0.95, adaptedAlpha?: number): number | null {
  if (!minimaMinor.length || minimaMinor.some(value => !moneyInt(value)) || !moneyInt(reserveMinor) ||
    reserveMinor < 0 || !Number.isFinite(certainty) || certainty < 0 || certainty > 1 ||
    (adaptedAlpha !== undefined && (!Number.isFinite(adaptedAlpha) || adaptedAlpha < 0 || adaptedAlpha > 1))) return null
  const bound = quantile(minimaMinor, calibratedReserveRisk(1 - certainty, adaptedAlpha))
  return bound === null ? null : bound <= reserveMinor ? 0 : moneyAdd(bound, -reserveMinor)
}

export function summarizeCashflow(
  input: CashflowInput, paths: readonly CashPath[], adaptedAlpha?: number, targetAlpha = .05,
): ForecastSummary {
  if (!paths.length || paths.some(path => path.cashMinor.length !== input.days)) throw new RangeError('Forecast needs complete paths')
  const minima = sortNumbers(paths.map(path => path.minimumMinor))
  const horizons = sortNumbers(paths.map(path => path.horizonDay))
  const minimaDays = Array.from({ length: input.days }, () => 0)
  for (const path of paths) minimaDays[path.minimumDay]++
  const low = minimaDays.indexOf(Math.max(...minimaDays))
  const daily = Array.from({ length: input.days }, (_, index) => {
    const sorted = sortNumbers(paths.map(path => path.cashMinor[index]))
    const at = (probability: number) => sortedQuantile(sorted, probability)!
    return {
      on: addDays(input.startOn, index), q05: at(.05), q10: at(.10), q25: at(.25),
      q50: at(.50), q75: at(.75), q90: at(.90), q95: at(.95),
      breachProbability: sorted.filter(value => value < input.reserveMinor).length / sorted.length,
    }
  })
  const at = (probability: number) => sortedQuantile(minima, probability)!
  // Calibration can tighten stricter choices, but it cannot raise an uncalibrated allowance.
  const appliedAlpha = calibratedReserveRisk(targetAlpha, adaptedAlpha)
  const maximum = (alpha: number) => {
    const risk = thresholdRisk(alpha, targetAlpha, appliedAlpha)
    const bound = at(risk)
    return bound <= input.reserveMinor ? 0 : moneyAdd(bound, -input.reserveMinor)
  }
  return {
    seed: seedFor(input.owner, input.watermark, input.policyVersion), asOf: input.startOn, watermark: input.watermark,
    policyVersion: input.policyVersion, horizonEnd: addDays(input.startOn, sortedQuantile(horizons, .99)!),
    medianHorizonEnd: addDays(input.startOn, sortedQuantile(horizons, .5)!), daily,
    minima: { q01: at(.01), q05: at(.05), q10: at(.10), q50: at(.50) },
    lowestPoint: { on: daily[low].on, q05: at(.05), q50: at(.50) },
    safeToSpend: { '0.90': maximum(.10), '0.95': maximum(.05), '0.99': maximum(.01) },
    calibratedBound: { appliedAlpha, minimumMinor: at(appliedAlpha) },
    sampleCount: paths.length, learning: input.essentials.some(model => model.learning),
  }
}

export function fitEssentialSpend(
  id: string, history: readonly { on: string; amountsMinor: readonly number[] }[], prior: { rate: number; meanMinor: number },
): EssentialSpend {
  const ordered = [...history].sort((a, b) => a.on.localeCompare(b.on)).slice(-90)
  const days = ordered.length
  const count = ordered.reduce((total, day) => total + day.amountsMinor.length, 0)
  const byDay = Array.from({ length: 7 }, (_, dow) => ordered.filter(day => weekday(day.on) === dow))
  const newest = days ? dayNumber(ordered[days - 1].on) : 0
  const weights = ordered.map(day => .98 ** (newest - dayNumber(day.on)))
  const shape = Math.max(.02, prior.rate) * 14 + sum(ordered.map((day, i) => day.amountsMinor.length * weights[i]))
  const exposure = 14 + sum(weights)
  const rate = shape / exposure
  const logAmounts = ordered.flatMap(day => day.amountsMinor.filter(value => value > 0).map(Math.log))
  const logPosterior = updateNormalInverseGamma({
    mean: Math.log(Math.max(1, prior.meanMinor)), weight: 5, shape: 4, scale: days < 30 ? 2 : 1,
  }, logAmounts)
  return {
    id, rate, ratePosterior: { shape, exposure }, learning: days < 90,
    amount: { meanMinor: Math.max(0, moneyRound(logAmounts.length ? Math.exp(average(logAmounts)) : prior.meanMinor)), logPosterior },
    weekdayMultipliers: byDay.map(rows => (sum(rows.map(day => day.amountsMinor.length)) + 7 * rate) / (rows.length + 7) / rate),
    medianByWeekdayMinor: byDay.map(rows => rows.length >= 4 ? moneyRound(median(rows.map(day => sum(day.amountsMinor))))
      : moneyRound((count + prior.rate * 14) / (days + 14) * prior.meanMinor)),
  }
}

export function pacedAllowance(safeMinor: number, startOn: string, horizonEnd: string, weekdayWeights: readonly number[] = [1, 1, 1, 1, 1, 1, 1]): number {
  const days = dayNumber(horizonEnd) - dayNumber(startOn) + 1
  if (!moneyInt(safeMinor) || safeMinor <= 0 || !Number.isFinite(days) || days <= 0 || days > 366) return 0
  const weights = Array.from({ length: days }, (_, day) => Math.max(0, weekdayWeights[(weekday(startOn) + day) % 7] ?? 1))
  const total = sum(weights)
  return total ? Math.floor(safeMinor * weights[0] / total) : 0
}

export function purchaseWhatIf(input: { safeToSpendMinor: number; amountMinor: number; envelopeRemainingMinor?: number }) {
  if (!moneyInt(input.safeToSpendMinor) || input.safeToSpendMinor < 0 || !moneyInt(input.amountMinor) || input.amountMinor < 0 ||
    (input.envelopeRemainingMinor !== undefined && !moneyInt(input.envelopeRemainingMinor))) throw new RangeError('Invalid purchase amount')
  return {
    beforeMinor: input.safeToSpendMinor,
    afterMinor: Math.max(0, input.safeToSpendMinor - input.amountMinor),
    envelopeAfterMinor: input.envelopeRemainingMinor === undefined ? null : moneyAdd(input.envelopeRemainingMinor, -input.amountMinor),
  }
}

export const displaySafeMinor = (minor: number) => Math.floor(Math.max(0, minor) / 1000) * 1000
export const adaptedRisk = (priorAlpha: number, targetAlpha: number, missed: boolean, step = .005) =>
  clamp(priorAlpha + step * (targetAlpha - Number(missed)), 0, 1)

export function realisedMinimum(cashMinor: readonly number[], discretionaryMinor: readonly number[]): number | null {
  if (!cashMinor.length || cashMinor.length !== discretionaryMinor.length) return null
  let spent = 0
  return Math.min(...cashMinor.map((cash, day) => moneyAdd(cash, spent = moneyAdd(spent, discretionaryMinor[day]))))
}

export function decisiveAssumption<T>(
  base: T, families: readonly { key: string; maximum: number; plausibleAt: (severity: number) => number; evaluate: (severity: number) => T; discrete?: boolean }[],
) {
  const flips = families.flatMap(family => {
    if (family.maximum <= 0 || Object.is(base, family.evaluate(family.maximum))) return []
    let lower = 0
    let upper = family.maximum
    for (let step = 0; step < 8 && upper - lower > (family.discrete ? 1 : 0); step++) {
      const pivot = family.discrete ? Math.floor((lower + upper) / 2) : (lower + upper) / 2
      if (Object.is(base, family.evaluate(pivot))) lower = pivot
      else upper = pivot
    }
    return [{ family: family.key, severity: upper, probability: family.plausibleAt(upper) }]
  }).sort((a, b) => b.probability - a.probability || a.family.localeCompare(b.family))
  return flips[0]?.probability >= .001 ? flips[0] : null
}

export function forecastAttribution(input: CashflowInput, base: readonly CashPath[], count = Math.min(base.length, 800)) {
  const spread = (paths: readonly CashPath[]) => {
    const sorted = sortNumbers(paths.map(path => path.minimumMinor))
    return (sortedQuantile(sorted, .95) ?? 0) - (sortedQuantile(sorted, .05) ?? 0)
  }
  const before = spread(base.slice(0, count))
  return (['gap', 'essentials', 'bill', 'income_timing'] as const).map(freeze => ({
    source: freeze, reductionMinor: Math.max(0, before - spread(simulateCashflow(input, { freeze }, { offset: 0, count }))),
  })).sort((a, b) => b.reductionMinor - a.reductionMinor)
}
