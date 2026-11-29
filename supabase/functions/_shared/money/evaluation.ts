import { average, clamp, dayNumber, logGamma, mad, median, moneyInt, normal, quantile, sortNumbers, stream, sum, updateNormalInverseGamma, variance } from './stats.ts'
import type { NormalInverseGamma } from './stats.ts'

export const pinball = (actual: number, prediction: number, alpha: number) =>
  (alpha - Number(actual < prediction)) * (actual - prediction)
export const brier = (probability: number, happened: boolean) => (probability - Number(happened)) ** 2
export const intervalScore = (actual: number, low: number, high: number, alpha: number) =>
  high - low + 2 / alpha * (Math.max(0, low - actual) + Math.max(0, actual - high))
export const skill = (modelScore: number, simpleScore: number) => simpleScore > 0 ? 1 - modelScore / simpleScore : null

export function crps(samples: readonly number[], actual: number): number | null {
  if (!samples.length || !Number.isFinite(actual)) return null
  const sorted = sortNumbers(samples)
  const n = sorted.length
  const dispersion = sum(sorted.map((value, index) => (2 * index + 1 - n) * value)) / n ** 2
  return Math.max(0, average(sorted.map(value => Math.abs(value - actual))) - dispersion)
}

export function reliability(observations: readonly { probability: number; happened: boolean }[], bins = 10) {
  if (!Number.isInteger(bins) || bins < 1 || bins > 100) throw new RangeError('Invalid reliability bins')
  const grouped = Array.from({ length: bins }, () => ({ count: 0, expected: 0, actual: 0 }))
  for (const row of observations) {
    if (!Number.isFinite(row.probability) || row.probability < 0 || row.probability > 1) continue
    const bin = grouped[Math.min(bins - 1, Math.floor(clamp(row.probability) * bins))]
    bin.count++
    bin.expected += row.probability
    bin.actual += Number(row.happened)
  }
  return grouped.map(({ count, expected, actual }, bin) => ({
    bin, count, meanProbability: count ? expected / count : null, eventRate: count ? actual / count : null,
  }))
}

export function updateForecastMix(input: { weights: readonly number[]; predictions: readonly number[]; actual: number; quantile: number; scale?: number; nativeFloor?: number }) {
  if (!input.weights.length || input.weights.length !== input.predictions.length) return []
  const losses = input.predictions.map(prediction => pinball(input.actual, prediction, input.quantile) / Math.max(1, input.scale ?? 100000))
  const shifted = losses.map(loss => loss - Math.min(...losses))
  const exponentiated = input.weights.map((weight, i) => Math.max(.001, weight) * Math.exp(-.15 * shifted[i] - .015 * shifted[i] ** 2))
  const total = sum(exponentiated)
  const shared = exponentiated.map(weight => .98 * weight / total + .02 / exponentiated.length)
  if (shared.length === 1) return [1]
  const native = Math.max(clamp(input.nativeFloor ?? .5), shared[0])
  return shared.map((weight, i) => i === 0 ? native : weight * (1 - native) / (1 - shared[0]))
}

export interface MoneyHarnessMetrics {
  matchingPrecision: number; matchingRecall: number; duplicateRate: number;
  seriesPrecision: number; nextDateCoverage: number;
  forecastSkillShare: number; forecastCoverage: number; reserveBreachRate: number; timingRobust: boolean;
  supplyCoverage: number; transportReliabilitySlope: number; latencyP95Ms: number; hardViolations: number;
}
export interface MoneyLiveMetrics {
  autoLinks: number; reversedLinks: number; seriesConfirmed: number; seriesSuggested: number;
  forecastOrigins: number; forecastSkillShare: number; forecastCoverage: number;
  safeOrigins: readonly { missed: boolean; on: string }[];
  transportTrips: number; transportReliabilitySlope: number; latencyP95Ms: number;
  shadowWeeks: number; hardViolations: number;
}
export function moneyReleaseGate(harness: MoneyHarnessMetrics | null, live: MoneyLiveMetrics | null, alpha = .05) {
  if (!harness || !live || !Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) return { open: false, reasons: ['Harness and live shadow evidence are required.'] }
  const inRange = (value: number, low: number, high: number) => Number.isFinite(value) && value >= low - 1e-12 && value <= high + 1e-12
  const weekly = new Map<number, { on: string; missed: boolean }>()
  for (const row of live.safeOrigins) {
    const day = dayNumber(row.on)
    if (!Number.isFinite(day)) continue
    const week = Math.floor((day + 3) / 7)
    const previous = weekly.get(week)
    weekly.set(week, { on: !previous || previous.on < row.on ? row.on : previous.on, missed: Boolean(row.missed || previous?.missed) })
  }
  const windows = [...weekly.values()].sort((a, b) => a.on.localeCompare(b.on)).slice(-26)
  const miss = average(windows.map(row => Number(row.missed)))
  const worstEight = Math.max(0, ...windows.slice(7).map((_, i) => sum(windows.slice(i, i + 8).map(row => Number(row.missed)))))
  // A window of eight Bernoulli outcomes cannot express a 10% miss threshold.
  // Use the first attainable event count at or above the specified rate.
  const eightWeekLimit = Math.ceil(8 * (alpha + .05) - 1e-12)
  const checks = [
    ['Matching needs stronger evidence.', harness.matchingPrecision >= .998 && harness.matchingRecall >= .99 && harness.duplicateRate <= .005 &&
      live.autoLinks >= 200 && live.reversedLinks / live.autoLinks <= .005],
    ['Series timing and confirmation must be calibrated.', harness.seriesPrecision >= .9 && inRange(harness.nextDateCoverage, .75, .85) &&
      live.seriesSuggested > 0 && live.seriesConfirmed / live.seriesSuggested >= .85],
    ['Forecasts must beat Simple on enough closed origins.', harness.forecastSkillShare >= .6 && inRange(harness.forecastCoverage, .87, .93) &&
      live.forecastOrigins >= 12 && live.forecastSkillShare >= .6 && inRange(live.forecastCoverage, .87, .93)],
    ['Reserve misses are outside the accepted range.', harness.reserveBreachRate <= alpha + .01 && harness.timingRobust &&
      windows.length >= 26 && inRange(miss, Math.max(0, alpha - .02), alpha + .02) && worstEight <= eightWeekLimit],
    ['Supply run-out coverage is outside its target.', inRange(harness.supplyCoverage, .72, .88)],
    ['Arrival probabilities need more closed trips.', inRange(harness.transportReliabilitySlope, .8, 1.2) &&
      live.transportTrips >= 10 && inRange(live.transportReliabilitySlope, .8, 1.2)],
    ['Latency is outside the engine budget.', harness.latencyP95Ms >= 0 && harness.latencyP95Ms < 300 && live.latencyP95Ms >= 0 && live.latencyP95Ms < 300],
    ['A full shadow period without hard violations is required.', harness.hardViolations === 0 && live.hardViolations === 0 && live.shadowWeeks >= 8],
  ] as const
  const reasons = checks.filter(([, passed]) => !passed).map(([reason]) => reason)
  return { open: !reasons.length, reasons }
}

function logPredictive(value: number, model: NormalInverseGamma) {
  const df = model.shape * 2
  const spread = Math.sqrt(model.scale * (model.weight + 1) / (model.shape * model.weight))
  return logGamma((df + 1) / 2) - logGamma(df / 2) - .5 * Math.log(df * Math.PI) -
    Math.log(spread) - (df + 1) / 2 * Math.log1p(((value - model.mean) / spread) ** 2 / df)
}

export interface RunState { length: number; probability: number; model: NormalInverseGamma }

export function changePointUpdate(
  runs: readonly RunState[], value: number, prior: NormalInverseGamma, hazard = 1 / 26,
): RunState[] {
  if (!Number.isFinite(value) || hazard <= 0 || hazard >= 1) throw new RangeError('Invalid change-point observation')
  if (!runs.length) return [{ length: 0, probability: 1, model: updateNormalInverseGamma(prior, [value]) }]
  const total = sum(runs.map(run => run.probability))
  const weighted = [
    { length: 0, logProbability: Math.log(hazard * total) + logPredictive(value, prior), model: updateNormalInverseGamma(prior, [value]) },
    ...runs.map(run => ({
      length: run.length + 1, logProbability: Math.log(run.probability * (1 - hazard)) + logPredictive(value, run.model),
      model: updateNormalInverseGamma(run.model, [value]),
    })),
  ].sort((a, b) => b.logProbability - a.logProbability).slice(0, 52)
  const maximum = weighted[0].logProbability
  const normalizer = sum(weighted.map(row => Math.exp(row.logProbability - maximum)))
  return weighted.map(row => ({ length: row.length, model: row.model, probability: Math.exp(row.logProbability - maximum) / normalizer }))
}

export interface AnomalyEntry { id: string; amountMinor: number; counterparty: string; reference?: string; observedAt: string; posted: boolean; method?: string }
export function entryAnomalies(entries: readonly AnomalyEntry[], previouslyConfirmedIdentical: ReadonlySet<string> = new Set()) {
  const rows = [...entries].filter(row => row.posted && moneyInt(row.amountMinor) && row.amountMinor > 0 && Number.isFinite(Date.parse(row.observedAt)))
    .sort((a, b) => a.observedAt.localeCompare(b.observedAt))
  const output: { type: 'possible_double_charge' | 'fee' | 'large_unknown'; ids: string[] }[] = []
  const logAmounts: number[] = []
  const seen = new Set<string>()
  const latest = new Map<string, AnomalyEntry>()
  for (const row of rows) {
    const label = row.counterparty.normalize('NFKC').trim().toLowerCase()
    const key = JSON.stringify([label, row.amountMinor])
    const other = latest.get(key)
    if (other && Math.abs(Date.parse(other.observedAt) - Date.parse(row.observedAt)) <= 86400000 &&
      row.reference && other.reference && row.reference !== other.reference && !previouslyConfirmedIdentical.has(key)) {
      output.push({ type: 'possible_double_charge', ids: [other.id, row.id] })
    }
    if (row.method === 'fee') output.push({ type: 'fee', ids: [row.id] })
    if (logAmounts.length >= 12 && label && !seen.has(label) &&
      Math.log(row.amountMinor) > median(logAmounts) + 3.5 * Math.max(.1, mad(logAmounts))) {
      output.push({ type: 'large_unknown', ids: [row.id] })
    }
    latest.set(key, row)
    seen.add(label)
    logAmounts.push(Math.log(row.amountMinor))
  }
  return output
}

export interface CausalObservation { targetMinor: number; controls: readonly number[] }
export function estimatePolicyEffect(before: readonly CausalObservation[], after: readonly CausalObservation[], seed: string) {
  if (before.length < 8 || after.length < 4) return null
  const controls = before[0].controls.length
  if ([...before,...after].some(row => row.controls.length !== controls || !moneyInt(row.targetMinor) ||
    row.controls.some(value => !Number.isFinite(value)))) return null
  const center = Array.from({ length: controls }, (_, index) => average(before.map(row => row.controls[index])))
  const scales = center.map((_, index) => Math.sqrt(variance(before.map(row => row.controls[index]))) || 1)
  const targetCenter = average(before.map(row => row.targetMinor))
  const x = before.map(row => row.controls.map((value, index) => (value - center[index]) / scales[index]))
  const y = before.map(row => row.targetMinor - targetCenter)
  const length = before.length
  const weights = center.map(() => 0)
  // Coordinate descent with a sparse prior and ridge shrinkage on the retained controls.
  for (let step = 0; step < 30; step++) for (let k = 0; k < controls; k++) {
    const cross = sum(x.map((row, i) => row[k] * (y[i] - sum(row.map((value, j) => k === j ? 0 : value * weights[j])))))
    const penalty = Math.sqrt(variance(y)) * Math.sqrt(length) * .35
    weights[k] = Math.sign(cross) * Math.max(0, Math.abs(cross) - penalty) /
      (sum(x.map(row => row[k] ** 2)) + 2)
  }
  const residual = y.map((value, i) => value - sum(x[i].map((covariate, index) => covariate * weights[index])))
  const noise = Math.sqrt(variance(residual))
  let localLevel = 0
  for (const value of residual) localLevel = .8 * localLevel + .2 * value
  const actualMinor = sum(after.map(row => row.targetMinor))
  const expectedMinor = sum(after.map(row => targetCenter + localLevel +
    sum(row.controls.map((value, index) => (value - center[index]) * weights[index] / scales[index]))))
  const random = stream(seed, 'policy-effect')
  const effects = Array.from({ length: 1500 }, () => {
    let local = 0
    let error = 0
    for (const _row of after) { local += .15 * noise * normal(random); error += local + noise * normal(random) }
    return actualMinor - expectedMinor - error
  })
  return {
    estimateMinor: actualMinor - expectedMinor, lowMinor: quantile(effects, .05), highMinor: quantile(effects, .95),
    probabilityReduced: effects.filter(value => value < 0).length / effects.length,
    controlsUsed: weights.map((weight, index) => ({ weight, index })).filter(row => row.weight !== 0),
    design: 'observational_local_level' as const,
  }
}

export function planRuleExperiment(seed: string, weeks = 8): { week: number; enabled: boolean }[] {
  if (!Number.isInteger(weeks) || weeks < 4 || weeks > 52 || weeks % 2) throw new RangeError('Use an even number of experiment weeks')
  const random = stream(seed, 'rule-experiment')
  const first = Array.from({ length: weeks / 2 }, () => random() < .5)
  return Array.from({ length: weeks }, (_, week) => ({ week: week + 1, enabled: week % 2 ? !first[week >> 1] : first[week >> 1] }))
}

export function analyzeRuleExperiment(weeks: readonly { enabled: boolean; targetMinor: number }[]) {
  if (weeks.length < 8 || weeks.some(row => !moneyInt(row.targetMinor))) return null
  const on = weeks.filter(row => row.enabled).map(row => row.targetMinor)
  const off = weeks.filter(row => !row.enabled).map(row => row.targetMinor)
  if (on.length < 4 || off.length < 4) return null
  const estimateMinor = average(on) - average(off)
  const residual = weeks.map(row => row.targetMinor - (row.enabled ? average(on) : average(off)))
  const lag = sum(residual.slice(1).map((value, index) => value * residual[index]))
  const autoregression = clamp(lag / Math.max(1,sumZero(residual)), -.75, .75)
  const error = Math.sqrt((variance(on) / on.length + variance(off) / off.length) * (1 + autoregression) / (1 - autoregression))
  return { estimateMinor, lowMinor: estimateMinor - 1.645 * error, highMinor: estimateMinor + 1.645 * error, autoregression }
}

function sumZero(values: readonly number[]) { return sum(values.slice(0, -1).map(value => value ** 2)) }
