import { addDays, average, clamp, dayNumber, mad, median, moneyInt, moneyRound, quantile, sigmoid, sum, updateNormalInverseGamma, variance, weekday } from './stats.ts'
import type { NormalInverseGamma } from './stats.ts'
import { normaliseMerchant } from './matching.ts'

export interface SeriesOccurrence {
  id: string
  on: string
  amountMinor: number
  direction: 'debit' | 'credit'
  counterpartyId?: string
  merchant?: string
  vpa?: string
  ifscPrefix?: string
  accountMask?: string
  mandate?: boolean
}

export type SeriesPeriod = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'half_yearly' | 'yearly' | 'every_n_days'
export type SeriesAnchor = { kind: 'last_working_day' } | { kind: 'day_of_month'; day: number } | { kind: 'day_of_week'; day: number } | { kind: 'first_occurrence'; on: string }
export interface SeriesProposal {
  key: string
  direction: SeriesOccurrence['direction']
  period: SeriesPeriod
  days: number
  anchor: SeriesAnchor
  status: 'suggested' | 'confirmed'
  confidence: number
  suggestedOn: string
  occurrences: string[]
  timing: { value: number; weight: number }[]
  skipProbability: number
  amount: { kind: 'fixed' | 'stepped' | 'empirical' | 'variable'; centerMinor: number; p90Minor: number; model?: NormalInverseGamma }
  annualisedMinor: number
  incomeKind?: 'salary' | 'renewal'
}

const year = (date: string) => Number(date.slice(0, 4))
const month = (date: string) => Number(date.slice(5, 7))
const dayOfMonth = (date: string) => Number(date.slice(8, 10))
const monthIndex = (date: string) => year(date) * 12 + month(date) - 1
const monthStart = (index: number) => `${String(Math.floor(index / 12)).padStart(4, '0')}-${String(index % 12 + 1).padStart(2, '0')}-01`
const monthEnd = (index: number) => addDays(monthStart(index + 1), -1)
const workday = (date: string, holidays: ReadonlySet<string>) => weekday(date) !== 0 && weekday(date) !== 6 && !holidays.has(date)
const DAY_OFFSETS = Array.from({ length: 11 }, (_, index) => index - 3)

function lastWorkingDay(index: number, holidays: ReadonlySet<string>): string {
  let date = monthEnd(index)
  while (!workday(date, holidays)) date = addDays(date, -1)
  return date
}

function businessOffset(anchor: string, actual: string, holidays: ReadonlySet<string>) {
  if (actual === anchor) return 0
  const sign = actual > anchor ? 1 : -1
  let count = 0
  for (let date = addDays(anchor, sign); sign > 0 ? date <= actual : date >= actual; date = addDays(date, sign)) {
    if (workday(date, holidays)) count += sign
  }
  return count
}

function groupingKey(entry: SeriesOccurrence) {
  const key = entry.counterpartyId || entry.vpa?.toLowerCase().split('@')[0] ||
    (entry.ifscPrefix && entry.accountMask ? `${entry.ifscPrefix.toUpperCase()}:${entry.accountMask}`
      : normaliseMerchant(entry.merchant ?? ''))
  return key && `${entry.direction}:${key}`
}

function amountInference(rows: readonly SeriesOccurrence[]): SeriesProposal['amount'] {
  const amounts = rows.map(row => row.amountMinor)
  const center = median(amounts)
  const last = amounts[amounts.length - 1]
  const near = (samples: number[]) => Math.max(...samples) - Math.min(...samples) <= Math.max(100, .02 * average(samples))
  if (near(amounts)) return { kind: 'fixed', centerMinor: last, p90Minor: last }
  const current = amounts.slice(-2)
  const old = amounts.slice(0, -2)
  if (old.length >= 2 && near(old) && near(current) && Math.abs(median(old) - median(current)) > .06 * center) {
    return { kind: 'stepped', centerMinor: last, p90Minor: last }
  }
  if (rows.length < 4) return { kind: 'empirical', centerMinor: moneyRound(center),
    p90Minor: Math.ceil(Math.max(1.3 * (quantile(amounts, .9)! - center) + center, center * 1.15)) }
  return { kind: 'variable', centerMinor: moneyRound(center), p90Minor: quantile(amounts, .9)!,
    model: updateNormalInverseGamma({ mean: Math.log(Math.max(1, center)), weight: 2, shape: 3, scale: .6 }, amounts.map(Math.log)) }
}

const calendarPeriods: readonly { period: SeriesPeriod; months: number }[] = [
  { period: 'monthly', months: 1 }, { period: 'quarterly', months: 3 },
  { period: 'half_yearly', months: 6 }, { period: 'yearly', months: 12 },
]

export function detectRecurringSeries(history: readonly SeriesOccurrence[], holidays: ReadonlySet<string> = new Set()): SeriesProposal[] {
  const groups = new Map<string, SeriesOccurrence[]>()
  const valid = history.filter(row => Number.isFinite(dayNumber(row.on)) && moneyInt(row.amountMinor) && row.amountMinor > 0)
  for (const row of valid) {
    const key = groupingKey(row)
    if (!key) continue
    const group = groups.get(key) ?? []
    group.push(row)
    groups.set(key, group)
  }
  const incomes = new Map<number, number>()
  for (const row of valid) if (row.direction === 'credit') {
    const index = monthIndex(row.on)
    incomes.set(index, (incomes.get(index) ?? 0) + row.amountMinor)
  }
  return [...groups].flatMap(([key, raw]): SeriesProposal[] => {
    const rows = [...raw].sort((a, b) => a.on.localeCompare(b.on) || a.id.localeCompare(b.id))
    if (rows.length < 3) return []
    const dates = rows.map(row => row.on)
    const intervals = dates.slice(1).map((date, i) => dayNumber(date) - dayNumber(dates[i]))
    const indexes = dates.map(monthIndex)
    const monthIntervals = indexes.slice(1).map((value, i) => value - indexes[i])
    const phases = dates.map((date, index) => 2 * Math.PI * (dayOfMonth(date) - 1) / dayOfMonth(monthEnd(indexes[index])))
    const concentration = Math.hypot(average(phases.map(Math.cos)), average(phases.map(Math.sin)))
    const z = rows.length * concentration ** 2
    const rayleigh = clamp(Math.exp(-z) * (1 + (2 * z - z ** 2) / (4 * rows.length)
      - (24 * z - 132 * z ** 2 + 76 * z ** 3 - 9 * z ** 4) / (288 * rows.length ** 2)))
    const calendar = calendarPeriods.find(candidate => monthIntervals.filter(period =>
      period >= candidate.months && period % candidate.months === 0).length >= .9 * monthIntervals.length &&
      monthIntervals.includes(candidate.months))
    const anchorDay = Math.round(median(dates.map(dayOfMonth)))
    const lastWorkTight = dates.filter((date, i) => Math.abs(dayNumber(date) - dayNumber(lastWorkingDay(indexes[i], holidays))) <= 1).length >= .8 * dates.length
    let period: SeriesPeriod
    let days: number
    let anchor: SeriesAnchor
    let expectedDates: string[]
    let nextOn: string
    let skips: number
    let regularity: number
    const lastOn = dates[dates.length - 1]
    if (calendar && (lastWorkTight || (concentration >= .85 && (rayleigh < .01 || (rows.length < 6 && mad(dates.map(dayOfMonth)) <= 1))))) {
      period = calendar.period
      days = moneyRound(365.25 * calendar.months / 12)
      anchor = lastWorkTight ? { kind: 'last_working_day' } : { kind: 'day_of_month', day: anchorDay }
      const dateAt = (index: number) => lastWorkTight ? lastWorkingDay(index, holidays)
        : addDays(monthStart(index), Math.min(dayOfMonth(monthEnd(index)), anchorDay) - 1)
      expectedDates = indexes.map(dateAt)
      nextOn = dateAt(indexes[indexes.length - 1] + calendar.months)
      skips = sum(monthIntervals.map(gap => Math.max(0, Math.round(gap / calendar.months) - 1)))
      regularity = Math.max(concentration, lastWorkTight ? .98 : 0)
    } else {
      const middle = Math.round(median(intervals))
      const standard = [7, 14, 28, 91, 182, 365].find(candidate => Math.abs(middle - candidate) <= Math.max(1, candidate * .08))
      days = standard ?? middle
      const errors = intervals.map(gap => Math.abs(gap - Math.max(1, Math.round(gap / days)) * days))
      if (days < 3 || days > 366 || intervals.some(gap => gap < 2) ||
        median(errors) > days * .08 || errors.filter(error => error > Math.max(1, days * .1)).length > intervals.length * .25) return []
      period = days === 7 ? 'weekly' : days === 14 ? 'biweekly' : days === 91 ? 'quarterly'
        : days === 182 ? 'half_yearly' : days === 365 ? 'yearly' : 'every_n_days'
      anchor = period === 'weekly' ? { kind: 'day_of_week', day: weekday(dates[0]) } : { kind: 'first_occurrence', on: dates[0] }
      expectedDates = dates.map(date => addDays(dates[0], Math.round((dayNumber(date) - dayNumber(dates[0])) / days) * days))
      nextOn = addDays(lastOn, days)
      skips = sum(intervals.map(gap => Math.max(0, Math.round(gap / days) - 1)))
      regularity = 1 - Math.min(1, average(errors) / days)
    }
    const timing = DAY_OFFSETS.map(value => ({ value, weight: value === 0 ? 4 : Math.abs(value) === 1 ? 1 : .25 }))
    for (const [i, date] of dates.entries()) timing[clamp(businessOffset(expectedDates[i], date, holidays), -3, 7) + 3].weight++
    const mandate = rows.some(row => row.mandate)
    const amount = amountInference(rows)
    const cv = Math.sqrt(variance(rows.map(row => row.amountMinor))) / Math.max(1, amount.centerMinor)
    const confidence = sigmoid(-2.6 + .8 * Math.log(rows.length) + 2.8 * regularity + 1.5 * Number(mandate) - .4 * cv)
    if (confidence < .7) return []
    const direction = rows[0].direction
    const ratio = average(rows.map(row => row.amountMinor / (incomes.get(monthIndex(row.on)) ?? row.amountMinor)))
    return [{
      key, direction, period, days, anchor, confidence, status: mandate && confidence >= .9 ? 'confirmed' : 'suggested',
      suggestedOn: nextOn, occurrences: rows.map(row => row.id), timing, skipProbability: (1 + skips) / (10 + skips + rows.length),
      amount, annualisedMinor: moneyRound(amount.centerMinor * (calendar && period === calendar.period ? 12 / calendar.months : 365.25 / days)),
      incomeKind: direction === 'credit' ? period === 'monthly' && ratio >= .3 ? 'salary' : 'renewal' : undefined,
    }]
  }).sort((a, b) => b.confidence - a.confidence || a.key.localeCompare(b.key))
}

export function fitIncomeRenewal(occurrences: readonly { on: string; amountMinor: number }[]) {
  const rows = [...occurrences].filter(row => Number.isFinite(dayNumber(row.on)) && moneyInt(row.amountMinor) && row.amountMinor > 0)
    .sort((a, b) => a.on.localeCompare(b.on))
  if (rows.length < 3) return null
  const dates = rows.map(row => dayNumber(row.on))
  const gaps = dates.slice(1).map((date, i) => date - dates[i]).filter(gap => gap > 0)
  const amounts = rows.map(row => row.amountMinor)
  return {
    earliest: quantile(gaps, .1), typical: quantile(gaps, .5), latest: quantile(gaps, .9),
    amountMinor: quantile(amounts, .5), amountRangeMinor: [quantile(amounts, .1), quantile(amounts, .9)],
    observations: rows.length,
  }
}
