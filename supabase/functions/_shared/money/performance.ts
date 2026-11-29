import { average, dayNumber, moneyAdd, moneyInt, moneyRound, quantile, stationaryBootstrap, stream, sum, weekday } from './stats.ts'

export interface AssetPrice { on: string; priceMinor: number; source: 'amfi' | 'exchange' | 'broker' | 'manual' | 'proxy' }
const precedence: Record<AssetPrice['source'],number> = { amfi: 4, exchange: 4, broker: 3, manual: 2, proxy: 1 }

export function investmentValue(input: {
  units: number; asOf: string; prices: readonly AssetPrice[]; costMinor?: number; bookMinor?: number; accruedMinor?: number;
  holidays?: ReadonlySet<string>;
}) {
  if (!Number.isFinite(input.units) || input.units < 0 || !Number.isFinite(dayNumber(input.asOf))) throw new RangeError('Invalid valuation basis')
  if (input.bookMinor !== undefined) {
    return { valueMinor: moneyAdd(input.bookMinor, input.accruedMinor ?? 0), source: 'book' as const, on: input.asOf,
      grade: input.accruedMinor ? 'estimated' as const : 'stated' as const, costMinor: input.costMinor ?? null }
  }
  const price = [...input.prices].filter(row => Number.isFinite(dayNumber(row.on)) && row.on <= input.asOf &&
    Number.isFinite(row.priceMinor) && row.priceMinor > 0).sort((a, b) => b.on.localeCompare(a.on) || precedence[b.source] - precedence[a.source])[0]
  if (!price) return { valueMinor: null, on: null, source: null, grade: 'missing' as const, costMinor: input.costMinor ?? null }
  const age = dayNumber(input.asOf) - dayNumber(price.on)
  const days = Math.min(age, 10)
  let tradingDays = 0
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date((dayNumber(input.asOf) - i) * 86400000).toISOString().slice(0, 10)
    if (weekday(day) > 0 && weekday(day) < 6 && !input.holidays?.has(day)) tradingDays++
  }
  return {
    valueMinor: moneyRound(input.units * price.priceMinor), on: price.on, source: price.source,
    grade: tradingDays > 3 || age > 10 ? 'stale' as const :
      price.source === 'amfi' || price.source === 'exchange' ? 'confirmed' as const :
        price.source === 'broker' ? 'provider' as const : price.source === 'manual' ? 'stated' as const : 'estimated' as const,
    costMinor: input.costMinor ?? null,
  }
}

export interface DatedCashFlow { on: string; amountMinor: number }

export function xirr(flows: readonly DatedCashFlow[], bounds: readonly [number, number] = [-.9999, 10]): number | null {
  if (flows.length < 2 || flows.some(row => !moneyInt(row.amountMinor) || !Number.isFinite(dayNumber(row.on))) ||
    !(bounds[0] > -1 && bounds[1] > bounds[0])) return null
  const groups = new Map<string, number>()
  for (const row of flows) groups.set(row.on, moneyAdd(groups.get(row.on) ?? 0, row.amountMinor))
  const dates = [...groups].filter(([, amount]) => amount !== 0).sort(([a], [b]) => a.localeCompare(b))
  if (dates.length < 2 || !dates.some(([, amount]) => amount > 0) || !dates.some(([, amount]) => amount < 0)) return null
  const start = dayNumber(dates[0][0])
  const divisor = Math.max(...dates.map(([, amount]) => Math.abs(amount)))
  const terms = dates.map(([on, amount]) => ({ amount: amount / divisor, years: (dayNumber(on) - start) / 365 }))
  const value = (rate: number) => sum(terms.map(term => term.amount * Math.exp(-term.years * Math.log1p(rate))))
  const derivative = (rate: number) => sum(terms.map(term => -term.years * term.amount * Math.exp((-term.years - 1) * Math.log1p(rate))))
  let lower = bounds[0]
  let upper = bounds[1]
  // Multiple sign changes can produce multiple roots. Report ambiguity when the rate bracket exposes it.
  const changes = dates.slice(1).filter((row, i) => Math.sign(row[1]) !== Math.sign(dates[i][1])).length
  if (changes > 1) {
    const points = Array.from({ length: 257 }, (_, i) => Math.expm1(Math.log1p(lower) + i / 256 * (Math.log1p(upper) - Math.log1p(lower))))
    const brackets = points.slice(1).flatMap((point, i): [number, number][] =>
      value(points[i]) * value(point) < 0 ? [[points[i], point]] : [])
    if (brackets.length !== 1) return null
    const bracket = brackets[0]
    lower = bracket[0]
    upper = bracket[1]
  }
  let rate = Math.min(Math.max(.1, lower), upper)
  for (let step = 0; step < 30; step++) {
    const residual = value(rate)
    if (Math.abs(residual) < 1e-11) return rate
    const next = rate - residual / derivative(rate)
    if (!Number.isFinite(next) || next < lower || next > upper) break
    rate = next
  }
  let a = value(lower)
  let b = value(upper)
  if (a === 0) return lower
  if (b === 0) return upper
  if (Math.sign(a) === Math.sign(b) || Number.isNaN(a + b)) return null
  for (let step = 0; step < 100; step++) {
    const midpoint = (lower + upper) / 2
    const residual = value(midpoint)
    if (Math.abs(residual) < 1e-11 || upper - lower < 1e-10) return midpoint
    if (Math.sign(residual) === Math.sign(a)) { lower = midpoint; a = residual }
    else { upper = midpoint; b = residual }
  }
  return (lower + upper) / 2
}

export interface PortfolioPoint { on: string; valueMinor: number; contributionMinor?: number }
export function timeWeightedReturn(marks: readonly PortfolioPoint[]) {
  const rows = [...marks].sort((a, b) => a.on.localeCompare(b.on))
  if (rows.length < 2 || rows.some((row, i) => !Number.isFinite(dayNumber(row.on)) || !moneyInt(row.valueMinor) ||
    row.valueMinor < 0 || !moneyInt(row.contributionMinor ?? 0) || (i > 0 && rows[i - 1].on === row.on))) return null
  let index = 1
  const daily: { on: string; return: number; index: number }[] = []
  for (let day = 1; day < rows.length; day++) {
    const prior = rows[day - 1].valueMinor
    const adjusted = moneyAdd(rows[day].valueMinor, -(rows[day].contributionMinor ?? 0))
    if (prior <= 0 || adjusted < 0) return null
    const ratio = adjusted / prior
    index *= ratio
    daily.push({ on: rows[day].on, return: ratio - 1, index })
  }
  return { return: index - 1, daily, annualised: false, days: dayNumber(rows[rows.length - 1].on) - dayNumber(rows[0].on) }
}

export function modifiedDietz(input: { startOn: string; endOn: string; startMinor: number; endMinor: number; flows: readonly DatedCashFlow[] }) {
  const start = dayNumber(input.startOn)
  const end = dayNumber(input.endOn)
  if (!(end > start) || !moneyInt(input.startMinor) || !moneyInt(input.endMinor) || input.flows.some(row =>
    !Number.isFinite(dayNumber(row.on)) || dayNumber(row.on) < start || dayNumber(row.on) > end || !moneyInt(row.amountMinor))) return null
  const denominator = input.startMinor + sum(input.flows.map(row => row.amountMinor * (end - dayNumber(row.on)) / (end - start)))
  return denominator > 0 ? moneyAdd(input.endMinor, -input.startMinor, ...input.flows.map(row => -row.amountMinor)) / denominator : null
}

export function indexEquivalent(
  flows: readonly DatedCashFlow[], terminal: { on: string; amountMinor: number }, index: readonly { on: string; level: number }[],
) {
  const levels = [...index].filter(row => Number.isFinite(row.level) && row.level > 0 && Number.isFinite(dayNumber(row.on)))
    .sort((a, b) => a.on.localeCompare(b.on))
  const price = (on: string) => {
    let low = 0
    let high = levels.length
    while (low < high) {
      const pivot = (low + high) >>> 1
      if (levels[pivot].on <= on) low = pivot + 1
      else high = pivot
    }
    return levels[low - 1]?.level
  }
  const final = price(terminal.on)
  if (!final || !moneyInt(terminal.amountMinor) || terminal.amountMinor < 0 ||
    flows.some(row => row.on > terminal.on || !price(row.on) || !moneyInt(row.amountMinor))) return null
  const grown = flows.map(row => ({ on: row.on, amountMinor: moneyRound(row.amountMinor * final / price(row.on)!) }))
  const benchmarkMinor = -moneyAdd(...grown.map(row => row.amountMinor))
  const personal = xirr([...flows, terminal])
  const benchmark = benchmarkMinor >= 0 ? xirr([...flows, { on: terminal.on, amountMinor: benchmarkMinor }]) : null
  const contributionMinor = -sum(grown.filter(row => row.amountMinor < 0).map(row => row.amountMinor))
  const distributionsMinor = sum(grown.filter(row => row.amountMinor > 0).map(row => row.amountMinor))
  const direct = xirr([...grown, terminal])
  return { personal, benchmark, benchmarkMinor, excess: personal !== null && benchmark !== null ? personal - benchmark : null,
    kaplanSchoar: contributionMinor > 0 ? (distributionsMinor + terminal.amountMinor) / contributionMinor : null,
    directAlpha: direct === null ? null : Math.log1p(direct) }
}

export function displayInvestmentReturn(input: {
  flows: readonly DatedCashFlow[]; startOn: string; endOn: string; startMinor: number; endMinor: number; marks?: readonly PortfolioPoint[]
}) {
  const days = dayNumber(input.endOn) - dayNumber(input.startOn)
  if (days < 365) {
    const twr = input.marks ? timeWeightedReturn(input.marks) : null
    return { value: twr?.return ?? modifiedDietz(input), basis: twr ? 'twr' as const : 'modified_dietz' as const, annualised: false }
  }
  const signedFlows = input.flows.map(row => ({ ...row, amountMinor: -row.amountMinor }))
  return { value: xirr([{ on: input.startOn, amountMinor: -input.startMinor }, ...signedFlows,
    { on: input.endOn, amountMinor: input.endMinor }]), basis: 'xirr' as const, annualised: true }
}

export function activeReturnInterval(monthly: readonly number[], seed: string, paths = 2000) {
  if (monthly.length < 12 || monthly.some(value => !Number.isFinite(value)) || paths < 1 || paths > 10000 || !Number.isInteger(paths)) return null
  const annual = (series: readonly number[]) => average(series) * 12
  const random = stream(seed, 'active-returns')
  const results = Array.from({ length: paths }, () => annual(stationaryBootstrap(monthly.length, monthly.length, 6, random).map(index => monthly[index])))
  return { estimate: annual(monthly), low: quantile(results, .05), high: quantile(results, .95), early: monthly.length < 36 }
}

export function feeCompounding(valueMinor: number, grossAnnual: number, directTer: number, regularTer: number, years: number): number {
  if (!moneyInt(valueMinor) || valueMinor < 0 || ![grossAnnual, directTer, regularTer, years].every(Number.isFinite) ||
    years < 0 || directTer < 0 || regularTer < directTer || 1 + grossAnnual - regularTer <= 0) throw new RangeError('Invalid fee assumptions')
  return moneyRound(valueMinor * ((1 + grossAnnual - directTer) ** years - (1 + grossAnnual - regularTer) ** years))
}
