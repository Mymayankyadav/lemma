import { average, clamp, dayNumber, moneyRound, normalCdf, quantile, sortNumbers, stationaryBootstrap, stream, sum, variance } from './stats.ts'

const dot = (left: readonly number[], right: readonly number[]) => sum(left.map((value, index) => value * right[index]))

export function ewmaVolatility(returns: readonly number[], lambda = .94, daysPerMonth = 21) {
  if (!returns.length || returns.some(value => !Number.isFinite(value)) || lambda < 0 || lambda >= 1 || daysPerMonth <= 0) return null
  let squared = returns[0] ** 2
  for (const value of returns) squared = lambda * squared + (1 - lambda) * value ** 2
  return { daily: Math.sqrt(squared), monthly: Math.sqrt(daysPerMonth * squared) }
}

export function drawdown(returns: readonly { on: string; value: number }[]) {
  const rows = [...returns].sort((a,b) => a.on.localeCompare(b.on))
  if (rows.some(row => !Number.isFinite(row.value) || row.value < -1)) return null
  let index = 1
  let peak = 1
  let peakOn: string | null = rows[0]?.on ?? null
  let lostFrom: string | null = null
  let bottomOn: string | null = null
  let recoveryOn: string | null = null
  let target = 1
  let worst = 0
  for (const row of rows) {
    index *= 1 + row.value
    if (bottomOn !== null && recoveryOn === null && index >= target) recoveryOn = row.on
    if (index >= peak) { peak = index; peakOn = row.on }
    const decline = index / peak - 1
    if (decline < worst) { worst = decline; target = peak; lostFrom = peakOn; bottomOn = row.on; recoveryOn = null }
  }
  return { worst, peakOn: lostFrom, bottomOn, recoveryOn }
}

function rectangular(rows: readonly (readonly number[])[]): number {
  const width = rows[0]?.length ?? 0
  return width && rows.every(row => row.length === width && row.every(Number.isFinite)) ? width : 0
}

/** Ledoit–Wolf style diagonal shrinkage with estimated off-diagonal covariance uncertainty. */
export function shrinkageCovariance(returns: readonly (readonly number[])[]) {
  const width = rectangular(returns)
  const length = returns.length
  if (!width || length < 2) return null
  const centers = Array.from({ length: width }, (_, index) => average(returns.map(row => row[index])))
  const centered = returns.map(row => row.map((value, index) => value - centers[index]))
  const covariance = centers.map((_, i) => centers.map((_, j) => average(centered.map(row => row[i] * row[j]))))
  let variation = 0
  let disagreement = 0
  for (let i = 0; i < width; i++) for (let j = i + 1; j < width; j++) {
    const element = covariance[i][j]
    variation += sum(centered.map(row => (row[i] * row[j] - element) ** 2)) / length ** 2
    disagreement += element ** 2
  }
  const shrinkage = disagreement ? clamp(variation / disagreement) : 1
  return {
    shrinkage, sample: covariance,
    covariance: covariance.map((row, i) => row.map((value, j) => value * (i === j ? 1 : 1 - shrinkage))),
  }
}

export function riskContributions(weights: readonly number[], covariance: readonly (readonly number[])[]) {
  if (!weights.length || rectangular(covariance) !== weights.length || covariance.length !== weights.length ||
    weights.some(weight => !Number.isFinite(weight))) return null
  const exposure = covariance.map(row => dot(row, weights))
  const totalVariance = dot(weights, exposure)
  if (totalVariance < 0) return null
  return { totalVariance, fractions: exposure.map((value, index) => totalVariance > 0 ? value * weights[index] / totalVariance : 0) }
}

export function expectedShortfall(
  rows: readonly (readonly number[])[], weights: readonly number[], options: { valueMinor: number; seed: string; paths?: number; periods?: number; tail?: number },
) {
  const N = options.paths ?? 5000
  const periods = options.periods ?? 1
  const tail = options.tail ?? .025
  if (!rows.length || !weights.length || rectangular(rows) !== weights.length ||
    !Number.isSafeInteger(options.valueMinor) || options.valueMinor < 0 || !Number.isInteger(N) || N < 1 || N > 10000 ||
    !Number.isInteger(periods) || periods < 1 || periods > 60 || !(tail > 0 && tail < 1)) return null
  const weightedReturns = rows.map(row => dot(row, weights))
  if (weightedReturns.some(value => value < -1)) return null
  const random = stream(options.seed, 'shortfall')
  const returns = sortNumbers(Array.from({ length: N }, () =>
    stationaryBootstrap(rows.length, periods, 6, random).reduce((value, index) => value * (1 + weightedReturns[index]), 1) - 1))
  const count = Math.max(1, Math.ceil(N * tail))
  const expected = average(returns.slice(0, count))
  return { cutoff: quantile(returns, tail), expected, expectedMinor: moneyRound(expected * options.valueMinor), observations: rows.length }
}

export function stressReplay(rows: readonly (readonly number[])[], weights: readonly number[], valueMinor: number) {
  if (rectangular(rows) !== weights.length || !Number.isSafeInteger(valueMinor) || valueMinor < 0) return null
  let value = 1
  let bottom = 1
  for (const row of rows) {
    const adjustment = 1 + dot(row, weights)
    if (adjustment < 0 || !Number.isFinite(adjustment)) return null
    value *= adjustment
    bottom = Math.min(bottom, value)
  }
  return { minimumChange: bottom - 1, minimumChangeMinor: moneyRound(valueMinor * (bottom - 1)), finalChange: value - 1 }
}

export interface ExposureHolding {
  instrument: string; portfolioWeight: number; disclosureOn?: string; exposures: readonly {
    stockId: string; weight: number; sector?: string; size?: string;
  }[];
}
export function lookThrough(holdings: readonly ExposureHolding[]) {
  const stocks = new Map<string, { stockId: string; weight: number; sector?: string; size?: string }>()
  const sources = new Map<string, Map<string, number>>()
  const visible = holdings.filter(holding => holding.portfolioWeight >= 0 && Number.isFinite(holding.portfolioWeight))
  for (const holding of visible) {
    const source = sources.get(holding.instrument) ?? new Map<string,number>()
    for (const exposure of holding.exposures) {
      if (!exposure.stockId || !Number.isFinite(exposure.weight) || exposure.weight <= 0) continue
      const current = stocks.get(exposure.stockId)
      const mass = (current?.weight ?? 0) + exposure.weight * holding.portfolioWeight
      stocks.set(exposure.stockId, { stockId: exposure.stockId, weight: mass, sector: exposure.sector ?? current?.sector, size: exposure.size ?? current?.size })
      if (!source.has(exposure.stockId)) source.set(exposure.stockId, exposure.weight)
    }
    sources.set(holding.instrument, source)
  }
  const weighted = [...stocks.values()].sort((a,b) => b.weight - a.weight || a.stockId.localeCompare(b.stockId))
  const group = (property: 'sector' | 'size') => {
    const totals = new Map<string,number>()
    for (const row of weighted) if (row[property]) totals.set(row[property]!, (totals.get(row[property]!) ?? 0) + row.weight)
    return [...totals].map(([name, weight]) => ({ name, weight })).sort((a,b) => b.weight - a.weight)
  }
  const overlap = [...sources].flatMap(([a, x], i) => [...sources].slice(i + 1).map(([b, y]) => {
    const weight = sum([...x].map(([stock, portion]) => Math.min(portion, y.get(stock) ?? 0)))
    return { a, b, weight, flagged: weight > .5 }
  }))
  const coveredWeight = sum(weighted.map(row => row.weight))
  const hhi = sum(weighted.map(row => (row.weight / (coveredWeight || 1)) ** 2))
  return { stocks: weighted, sectors: group('sector'), sizes: group('size'), overlap, coveredWeight, effectiveHoldings: hhi ? 1 / hhi : null,
    disclosureDates: visible.flatMap(holding => holding.disclosureOn ? [{ instrument: holding.instrument, on: holding.disclosureOn }] : []) }
}

function projectSimplex(x: readonly number[]) {
  const sorted = [...x].sort((a,b) => b - a)
  let carried = 0
  let cutoff = 0
  for (let k = 0; k < sorted.length; k++) {
    carried += sorted[k]
    const candidate = (carried - 1) / (k + 1)
    if (sorted[k] > candidate) cutoff = candidate
  }
  return x.map(value => Math.max(0, value - cutoff))
}

export function returnsStyle(target: readonly number[], factors: readonly (readonly number[])[]) {
  const width = rectangular(factors)
  if (!width || width > 10 || factors.length !== target.length || target.length < width + 1 || target.some(value => !Number.isFinite(value))) return null
  const gram = Array.from({ length: width }, (_, i) => Array.from({ length: width }, (_, j) => average(factors.map(row => row[i] * row[j]))))
  const projection = Array.from({ length: width }, (_, i) => average(factors.map((row, index) => row[i] * target[index])))
  const rate = 1 / Math.max(1e-12, Math.max(...gram.map(row => sum(row.map(Math.abs)))))
  let weights = Array.from({ length: width }, () => 1 / width)
  for (let step = 0; step < 2000; step++) {
    const next = projectSimplex(weights.map((weight, i) => weight - rate * (dot(weights, gram[i]) - projection[i])))
    if (Math.max(...next.map((weight,i) => Math.abs(weight - weights[i]))) < 1e-8) { weights = next; break }
    weights = next
  }
  const center = average(target)
  const error = sum(factors.map((row, index) => (target[index] - dot(row, weights)) ** 2))
  const total = sum(target.map(value => (value - center) ** 2))
  return { weights, rSquared: total ? 1 - error / total : null, observations: target.length }
}

function solve(system: number[][], solution: number[]) {
  const rows = system.map((row, index) => [...row, solution[index]])
  for (let col = 0; col < rows.length; col++) {
    let pivot = col
    for (let i = col + 1; i < rows.length; i++) if (Math.abs(rows[i][col]) > Math.abs(rows[pivot][col])) pivot = i
    if (Math.abs(rows[pivot][col]) < 1e-12) return null
    const old = rows[col]; rows[col] = rows[pivot]; rows[pivot] = old
    const value = rows[col][col]
    for (let j = col; j <= rows.length; j++) rows[col][j] /= value
    for (let i = 0; i < rows.length; i++) {
      if (i === col) continue
      const multiplier = rows[i][col]
      for (let j = col; j <= rows.length; j++) rows[i][j] -= multiplier * rows[col][j]
    }
  }
  return rows.map(row => row[rows.length])
}

export function BayesianAlpha(observations: readonly number[], factors: readonly (readonly number[])[], options: { periods?: number; priorAnnualSD?: number; lags?: number; candidates?: number } = {}) {
  const width = rectangular(factors)
  const n = observations.length
  if (n < 12 || factors.length !== n || !width || width > 10 || n <= width + 1 || observations.some(value => !Number.isFinite(value))) return null
  const x = factors.map(row => [1, ...row])
  const moment = x[0].map((_, i) => x[0].map((_, j) => sum(x.map(row => row[i] * row[j]))))
  const covariates = solve(moment, x[0].map((_, i) => sum(x.map((row, t) => row[i] * observations[t]))))
  const sensitivity = solve(moment, x[0].map((_, i) => Number(i === 0)))
  if (!covariates || !sensitivity) return null
  const errors = x.map((row, i) => dot(row, sensitivity) * (observations[i] - dot(row, covariates)))
  const lags = Math.min(n - 1, options.lags ?? Math.floor(4 * (n / 100) ** (2 / 9)))
  let error = sum(errors.map(value => value ** 2))
  for (let lag = 1; lag <= lags; lag++) error += 2 * (1 - lag / (lags + 1)) * sum(errors.slice(lag).map((value,index) => value * errors[index]))
  const periods = options.periods ?? 12
  const prior = (options.priorAnnualSD ?? .01) ** 2
  const observed = covariates[0] * periods
  const noise = Math.max(1e-18, error * periods ** 2)
  const alpha = prior / (prior + noise) * observed
  const sd = Math.sqrt(prior * noise / (prior + noise))
  const probabilityPositive = normalCdf(alpha / sd)
  const candidates = Math.max(1, options.candidates ?? 1)
  const observedSharpe = average(observations) / Math.sqrt(variance(observations)) * Math.sqrt(periods)
  const expectedBestByChance = candidates > 1 ? Math.sqrt(2 * Math.log(candidates) * periods / n) : 0
  return { observed, alpha, sd, probabilityPositive, evidence: probabilityPositive > .95 ? 'strong' : probabilityPositive >= .8 ? 'some' : 'none',
    observedSharpe: Number.isFinite(observedSharpe) ? observedSharpe : null, expectedBestByChance, candidates, observations: n }
}

export interface MonthlyFactorRow {
  on: string
  riskFree: number
  market: number
  size: number
  value: number
  momentum: number
}
export interface FundFactorHistory { source:string; release:string; rows:readonly MonthlyFactorRow[] }
const monthOrdinal = (on:string) => Number(on.slice(0,4))*12+Number(on.slice(5,7))-1
const latestIimaHost = 'https://faculty.iima.ac.in/iffm/Indian-Fama-French-Momentum/DATA/'
export const iimaMonthlySource = (release:string) =>
  `${latestIimaHost}${release}_FourFactors_and_Market_Returns_Monthly_SurvivorshipBiasAdjusted.csv`

/** Monthly total returns, aligned with the IIMA market premium, size, value, and momentum series. */
export function fundFactorAlpha(monthlyReturns: readonly { on:string; return:number }[], history: FundFactorHistory) {
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(history.release)||history.source!==iimaMonthlySource(history.release)||
    history.rows.length>120||monthlyReturns.length>120) return null
  const returns = new Map<string,number>()
  for(const row of monthlyReturns) {
    if(!Number.isFinite(dayNumber(row.on))||!Number.isFinite(row.return)||row.return<=-1||returns.has(row.on.slice(0,7))) return null
    returns.set(row.on.slice(0,7),row.return)
  }
  const seen = new Set<string>()
  const matched = []
  for(const row of history.rows) {
    if(!Number.isFinite(dayNumber(row.on))||!row.on.endsWith('-01')||row.on.slice(0,7)>history.release||seen.has(row.on)||
      ![row.riskFree,row.market,row.size,row.value,row.momentum].every(Number.isFinite)) return null
    seen.add(row.on)
    const actual = returns.get(row.on.slice(0,7))
    if(actual!==undefined) matched.push({ on:row.on, target:actual-row.riskFree, factors:[row.market,row.size,row.value,row.momentum] })
  }
  const window = matched.sort((a,b)=>a.on.localeCompare(b.on)).slice(-36)
  if(window.length!==36||window.some((row,index)=>monthOrdinal(row.on)!==monthOrdinal(window[0].on)+index)) return null
  const analysis = BayesianAlpha(window.map(row=>row.target),window.map(row=>row.factors))
  return analysis?{...analysis,from:window[0].on,through:window[35].on,source:history.source,release:history.release}:null
}
