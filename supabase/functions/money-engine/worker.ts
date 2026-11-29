import { fitEssentialSpend, simpleCashflow, simulateCashflow, summarizeCashflow } from '../_shared/money/forecast.ts'
import type { CashEvent, CashPath, CashflowInput, CoverageGap, ForecastSummary } from '../_shared/money/forecast.ts'
import { moneyInt, moneyRound } from '../_shared/money/stats.ts'

export interface ForecastPayload {
  owner: string
  watermark: string
  startOn: string
  startingMinor: number | null
  startingGrade: string
  reserveMinor: number
  countExpectedIncome: boolean
  nominalHorizonDays: number
  days: number
  events: CashEvent[]
  history: { id: string; days: { on: string; amountsMinor: number[] }[] }[]
  gaps: CoverageGap[]
  historyDays: number
}

export interface ForecastCursor { paths: CashPath[] }

const nativeVersion = 'money-native-1'
const advancedVersion = 'money-prob-1'
const pathCount = 4000

function readModel(engine: 'simple' | 'advanced', summary: ForecastSummary, payload: ForecastPayload, modelCount: number) {
  return {
    engine, policyVersion: engine === 'simple' ? nativeVersion : advancedVersion,
    horizonOn: summary.horizonEnd, seed: summary.seed, grade: 'estimated',
    points: summary.daily.map(day => ({
      date: day.on, p05: day.q05, p25: day.q25, p50: day.q50, p75: day.q75, p95: day.q95,
      reserveMinor: payload.reserveMinor, breachProbability: day.breachProbability,
    })),
    safeToSpend: ([90,95,99] as const).map((certainty, i) => ({
      certainty, amountMinor: summary.safeToSpend[(['0.90','0.95','0.99'] as const)[i]],
    })),
    calibration: { periods: 0, breaches: 0, status: 'learning', note: 'Live calibration needs closed weekly origins.',
      sampleCount: summary.sampleCount, minima: summary.minima, lowestPoint: summary.lowestPoint, historyDays: payload.historyDays ?? 0 },
    assumptions: [
      'Scheduled bills and SIPs. Card dues and reservations are already in starting cash.',
      modelCount > 0 ? 'Essential spend uses classified history, including days with no expense.' : 'Material essential spend history is required.',
      payload.historyDays < 90 ? 'Learning from a short transaction history.' : 'Up to 90 days of categorized essentials.',
      ...(engine === 'advanced' ? ['Shadow only while calibration evidence accumulates.'] : []),
      ...(payload.startingGrade === 'stale' ? ['Starting balances are stale and the gap model widens the range.'] : []),
    ],
  }
}

export function runForecastSlice(payload: ForecastPayload, cursor: ForecastCursor | null, budgetMs = 450) {
  if (!moneyInt(payload.startingMinor) || payload.startingGrade === 'missing' || !payload.history.length) {
    return { cursor: null, runs: [] }
  }
  if (payload.events.length > 500 || payload.history.length > 8 || payload.history.some(row => !Array.isArray(row.days) || row.days.length > 90) ||
    (cursor && (!Array.isArray(cursor.paths) || cursor.paths.length > pathCount))) throw new RangeError('Invalid forecast job resource budget')
  const models = payload.history.map(row => {
    const amounts = row.days.flatMap(day => day.amountsMinor)
    const total = amounts.reduce((sum,value) => sum + value,0)
    return fitEssentialSpend(row.id,row.days,{
      rate: Math.max(.05,amounts.length / Math.max(1,row.days.length)),
      meanMinor: amounts.length ? moneyRound(total / amounts.length) : 0,
    })
  })
  const input: CashflowInput = {
    owner: payload.owner, watermark: payload.watermark, policyVersion: advancedVersion,
    startOn: payload.startOn, days: payload.days, startingMinor: payload.startingMinor,
    reserveMinor: payload.reserveMinor, countExpectedIncome: payload.countExpectedIncome,
    nominalHorizonDays: payload.nominalHorizonDays, events: payload.events, paths: pathCount,
    gaps: payload.gaps.map(gap => ({ ...gap, meanOutflowMinor: moneyRound(gap.meanOutflowMinor) })),
    essentials: models,
  }
  const paths = [...(cursor?.paths ?? [])]
  const started = performance.now()
  do {
    paths.push(...simulateCashflow(input, {}, { offset: paths.length, count: Math.min(pathCount - paths.length, 100) }))
  } while (paths.length < pathCount && performance.now() - started < budgetMs)
  if (paths.length < pathCount) return { cursor: { paths }, runs: null }
  const baseline: CashflowInput = { ...input, policyVersion: nativeVersion }
  return { cursor: null, runs: [
    readModel('simple', summarizeCashflow(baseline,[simpleCashflow(baseline)]), payload, models.length),
    readModel('advanced', summarizeCashflow(input,paths), payload, models.length),
  ] }
}
