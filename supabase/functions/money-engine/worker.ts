import { cashForecastScenarios, fitEssentialSpend, forecastIncome, reserveBounds, scheduledForecastEvents, simpleCashflow, simulateCashflow, summarizeCashflow } from '../_shared/money/forecast.ts'
import type { CashBreakdown, CashEvent, CashPath, CashflowInput, CoverageGap, ForecastSummary } from '../_shared/money/forecast.ts'
import { addDays, moneyInt, moneyRound } from '../_shared/money/stats.ts'
import { moneyEngineCodeSha256 } from './source.ts'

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
  capturedAt?: string
  targetAlpha?: number
}

export interface ForecastCursor { paths: CashPath[]; sourceSha256?: string }

export interface ForecastQualification {
  sourceSha256?: string
  alpha?: number
  periods?: number
  breaches?: number
}

const nativeVersion = 'money-native-1'
const advancedVersion = 'money-prob-1'
const pathCount = 4000

function forecastEvent(event: CashEvent): CashEvent {
  const { offsets, offsetUnit, skipProbability, amountModel, ...scheduled } = event
  const validTiming = Array.isArray(offsets) && offsets.length <= 30 && offsets.every(row =>
    row && Number.isSafeInteger(row.value) && Number.isFinite(row.weight) && row.weight >= 0 &&
    (offsetUnit !== 'business_days' || row.value >= -3 && row.value <= 7))
  const validAmount = amountModel && Number.isFinite(amountModel.mean) &&
    [amountModel.weight, amountModel.shape, amountModel.scale].every(value => Number.isFinite(value) && value > 0)
  return {
    ...scheduled,
    ...(validTiming ? { offsets, offsetUnit } : {}),
    ...(skipProbability !== undefined && Number.isFinite(skipProbability) && skipProbability >= 0 && skipProbability <= 1 ? { skipProbability } : {}),
    ...(validAmount ? { amountModel } : {}),
  }
}

function readModel(
  engine: 'simple' | 'advanced', summary: ForecastSummary, payload: ForecastPayload, modelCount: number,
  input: CashflowInput, baseline: CashPath, breakdown: CashBreakdown | null,
  paths: readonly CashPath[], qualification: ForecastQualification, started: number,
) {
  const isAdvanced = engine === 'advanced'
  const targetAlpha = payload.targetAlpha ?? .05
  const scenarios = cashForecastScenarios(input, baseline, summary.horizonEnd, isAdvanced ? paths : undefined)
  const bounds = isAdvanced ? reserveBounds(input, paths, summary.calibratedBound.appliedAlpha, targetAlpha) : undefined
  const explanation = { baseline: breakdown, bounds, income: scenarios.income, events: scheduledForecastEvents(input, summary.horizonEnd) }
  const prelog = isAdvanced && payload.capturedAt ? {
    capturedAt:payload.capturedAt,startOn:payload.startOn, targetAlpha, appliedAlpha:summary.calibratedBound.appliedAlpha, openingMinor:payload.startingMinor,
    startingGrade:payload.startingGrade,reserveMinor:payload.reserveMinor,
    predictedMinimum:summary.calibratedBound.minimumMinor,
  } : undefined
  return {
    engine, policyVersion: engine === 'simple' ? nativeVersion : advancedVersion,
    horizonOn: summary.horizonEnd, seed: summary.seed, grade: 'estimated',
    points: summary.daily.map((day,index) => ({
      date: day.on, p05: day.q05, p25: day.q25, p50: day.q50, p75: day.q75, p95: day.q95,
      reserveMinor: payload.reserveMinor, breachProbability: day.breachProbability,
      expected: scenarios.expected[index], delayed: scenarios.delayed[index],
      ...(index === 0 ? { explanation } : {}),
      ...(isAdvanced && index<14 ? {sample:paths.slice(0,64).map(path=>path.cashMinor[index])} : {}),
    })),
    safeToSpend: ([90,95,99] as const).map((certainty, i) => ({
      certainty, amountMinor: summary.safeToSpend[(['0.90','0.95','0.99'] as const)[i]],
    })),
    calibration: { periods: qualification.periods ?? 0, breaches: qualification.breaches ?? 0,
      status: 'learning', note: 'Live calibration needs closed weekly origins.',
      sampleCount: summary.sampleCount, minima: summary.minima, lowestPoint: summary.lowestPoint, historyDays: payload.historyDays ?? 0,
      ...(isAdvanced ? { prelog, sourceSha256:qualification.sourceSha256,lastSliceElapsedMs:Math.ceil(performance.now()-started) } : {}),
    },
    assumptions: [
      'Scheduled bills and SIPs. Card dues and reservations are already in starting cash.',
      modelCount > 0 ? 'Essential spend uses classified history, including days with no expense.' : 'Material essential spend history is required.',
      payload.historyDays < 90 ? 'Learning from a short transaction history.' : 'Up to 90 days of categorized essentials.',
      ...(isAdvanced && payload.events.some(event => event.offsetUnit === 'business_days') ?
        ['Recurring timing uses Monday to Friday. Dates may shift around bank holidays.'] : []),
      ...(payload.startingGrade === 'stale' ? ['Starting balances are stale and the gap model widens the range.'] : []),
    ],
  }
}

export function runForecastSlice(
  payload: ForecastPayload, cursor: ForecastCursor | null, budgetMs = 450, qualification: ForecastQualification = {},
) {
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
    nominalHorizonDays: payload.nominalHorizonDays, events: payload.events.map(forecastEvent), paths: pathCount,
    gaps: payload.gaps.map(gap => ({ ...gap, meanOutflowMinor: moneyRound(gap.meanOutflowMinor) })),
    essentials: models,
  }
  input.scenarioIncomeId = forecastIncome(input, addDays(input.startOn, input.days - 1))?.id
  const paths = cursor?.sourceSha256 === moneyEngineCodeSha256 ? [...cursor.paths] : []
  const started = performance.now()
  do {
    paths.push(...simulateCashflow(input, {}, { offset: paths.length, count: Math.min(pathCount - paths.length, 100) }))
  } while (paths.length < pathCount && performance.now() - started < budgetMs)
  if (paths.length < pathCount) return { cursor: { paths, sourceSha256: moneyEngineCodeSha256 }, runs: null }
  const baseline: CashflowInput = { ...input, policyVersion: nativeVersion }
  let breakdown: CashBreakdown | null = null
  const basePath = simpleCashflow(baseline, {}, value => { breakdown = value })
  return { cursor: null, runs: [
    readModel('simple', summarizeCashflow(baseline,[basePath]), payload, models.length,
      baseline,basePath,breakdown,[],qualification,started),
    readModel('advanced', summarizeCashflow(input,paths,qualification.alpha,payload.targetAlpha), payload, models.length,
      input,basePath,breakdown,paths,qualification,started),
  ] }
}
