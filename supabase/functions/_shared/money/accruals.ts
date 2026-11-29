import { addDays, dayNumber, moneyAdd, moneyInt, moneyRound, sum } from './stats.ts'

export interface InterestSlab { lowerMinor: number; upperMinor?: number; annualRate: number }

export function savingsInterest(
  balances: readonly { on: string; closingMinor: number }[], slabs: readonly InterestSlab[], denominator = 365, calibration = 1,
): number {
  if (!(denominator > 0 && calibration > 0) || !Number.isFinite(denominator + calibration) ||
    balances.some(row => !Number.isFinite(dayNumber(row.on)) || !moneyInt(row.closingMinor)) ||
    slabs.some(row => !moneyInt(row.lowerMinor) || row.lowerMinor < 0 || row.annualRate < 0 || !Number.isFinite(row.annualRate) ||
      (row.upperMinor !== undefined && (!moneyInt(row.upperMinor) || row.upperMinor <= row.lowerMinor)))) throw new RangeError('Invalid savings accrual')
  const accrued = sum(balances.map(({ closingMinor }) => sum(slabs.map(slab => {
    const qualifying = Math.min(Math.max(0, closingMinor - slab.lowerMinor), (slab.upperMinor ?? Infinity) - slab.lowerMinor)
    return slab.annualRate * qualifying
  }))))
  return moneyRound(calibration * accrued / denominator)
}

export function fixedDepositMaturity(principalMinor: number, annualRate: number, years: number, compoundsPerYear = 4): number {
  if (!moneyInt(principalMinor) || principalMinor < 0 || !Number.isFinite(annualRate + years + compoundsPerYear) ||
    annualRate < 0 || years < 0 || compoundsPerYear < 0) throw new RangeError('Invalid fixed-deposit terms')
  return moneyRound(principalMinor * (compoundsPerYear ? (1 + annualRate / compoundsPerYear) ** (compoundsPerYear * years)
    : 1 + annualRate * years))
}

export function recurringDepositMaturity(contributions: readonly { amountMinor: number; yearsToMaturity: number }[], annualRate: number, compoundsPerYear = 4): number {
  if (!Number.isFinite(annualRate + compoundsPerYear) || annualRate < 0 || compoundsPerYear < 0 ||
    contributions.some(row => !moneyInt(row.amountMinor) || row.amountMinor < 0 ||
      !Number.isFinite(row.yearsToMaturity) || row.yearsToMaturity < 0)) throw new RangeError('Invalid recurring-deposit terms')
  return moneyRound(sum(contributions.map(row => row.amountMinor * (compoundsPerYear
    ? (1 + annualRate / compoundsPerYear) ** (compoundsPerYear * row.yearsToMaturity) : 1 + annualRate * row.yearsToMaturity))))
}

export interface DatedRate { from: string; until?: string; annualRate: number; source: string }
export interface AccrualMovement { on: string; amountMinor: number }
const yyyyMonth = (index: number) => `${Math.floor(index / 12)}-${String(index % 12 + 1).padStart(2, '0')}`
const fromMonth = (value: string) => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1

export function effectiveRate(rates: readonly DatedRate[], on: string): DatedRate | null {
  return [...rates].filter(row => Number.isFinite(dayNumber(row.from)) && row.from <= on &&
    (!row.until || row.until >= on) && Number.isFinite(row.annualRate) && row.annualRate >= 0)
    .sort((a, b) => b.from.localeCompare(a.from))[0] ?? null
}

export function ppfInterest(input: { openingMinor: number; from: string; until: string; movements: readonly AccrualMovement[]; rates: readonly DatedRate[] }) {
  const { openingMinor, from, until } = input
  const start = fromMonth(from)
  const end = fromMonth(until)
  if (!moneyInt(openingMinor) || openingMinor < 0 || !Number.isFinite(dayNumber(from)) ||
    !Number.isFinite(dayNumber(until)) || from > until || end - start > 180 ||
    input.movements.some(row => !moneyInt(row.amountMinor) || !Number.isFinite(dayNumber(row.on)))) throw new RangeError('Invalid PPF accrual')
  const rows = [...input.movements].filter(row => row.on >= from && row.on <= until).sort((a, b) => a.on.localeCompare(b.on))
  let index = 0
  let balance = openingMinor
  const months = []
  for (let month = start; month <= end; month++) {
    const name = yyyyMonth(month)
    const first = name + '-01'
    const fifth = name + '-05'
    const last = addDays(yyyyMonth(month + 1) + '-01', -1)
    const applyThrough = (on: string) => {
      while (index < rows.length && rows[index].on <= on) {
        const day = rows[index].on
        const daily: number[] = []
        while (index < rows.length && rows[index].on === day) daily.push(rows[index++].amountMinor)
        balance = moneyAdd(balance, ...daily)
        if (balance < 0) throw new RangeError('PPF movements overdraw the account')
      }
    }
    applyThrough(fifth < until ? fifth : until)
    let minimumMinor = balance
    while (index < rows.length && rows[index].on <= last && rows[index].on <= until) {
      applyThrough(rows[index].on)
      minimumMinor = Math.min(minimumMinor, balance)
    }
    const rate = effectiveRate(input.rates, first)
    const complete = from <= fifth && until >= last && Boolean(rate)
    months.push({ month: name, minimumMinor, interestMinor: complete ? minimumMinor * rate!.annualRate / 12 : null, rate })
  }
  const usable = months.every(row => row.interestMinor !== null)
  return {
    interestMinor: usable ? moneyRound(sum(months.map(row => row.interestMinor!))) : null, closingBeforeInterestMinor: balance, months,
  }
}

export function epfInterest(
  monthlyBalances: readonly { employeeMinor: number; employerEpfMinor: number; epsMinor?: number }[],
  annualRate: number,
) {
  if (!Number.isFinite(annualRate) || annualRate < 0 || monthlyBalances.some(row =>
    !moneyInt(row.employeeMinor) || !moneyInt(row.employerEpfMinor) || row.employeeMinor < 0 || row.employerEpfMinor < 0)) {
    throw new RangeError('Invalid EPF accrual')
  }
  return moneyRound(annualRate / 12 * sum(monthlyBalances.map(row => moneyAdd(row.employeeMinor, row.employerEpfMinor))))
}

export function cardRevolvingCost(input: {
  fullyPaidByDue: boolean; dailyBalancesMinor: readonly number[]; monthlyRate: number; lateFeeMinor?: number; taxRate?: number; dayCount?: number;
}) {
  const days = input.dayCount ?? 30
  if (input.dailyBalancesMinor.some(value => !moneyInt(value)) || !Number.isFinite(input.monthlyRate) || input.monthlyRate < 0 ||
    !moneyInt(input.lateFeeMinor ?? 0) || (input.lateFeeMinor ?? 0) < 0 ||
    !Number.isFinite(input.taxRate ?? 0) || (input.taxRate ?? 0) < 0 || !Number.isFinite(days) || days <= 0) {
    throw new RangeError('Invalid card assumptions')
  }
  if (input.fullyPaidByDue) return { interestMinor: 0, feesMinor: 0, taxMinor: 0, totalMinor: 0 }
  const interestMinor = moneyRound(input.monthlyRate * sum(input.dailyBalancesMinor.map(value => Math.max(0, value))) / days)
  const feesMinor = input.lateFeeMinor ?? 0
  const taxMinor = moneyRound(moneyAdd(interestMinor, feesMinor) * (input.taxRate ?? 0))
  return { interestMinor, feesMinor, taxMinor, totalMinor: moneyAdd(interestMinor, feesMinor, taxMinor) }
}

export function loanSchedule(principalMinor: number, annualRate: number, months: number, options: { paymentMinor?: number; prepaymentMinor?: number } = {}) {
  if (!moneyInt(principalMinor) || principalMinor < 0 || !Number.isFinite(annualRate) || annualRate < 0 ||
    !Number.isInteger(months) || months < 1 || months > 1200 ||
    (options.paymentMinor !== undefined && (!moneyInt(options.paymentMinor) || options.paymentMinor <= 0)) ||
    (options.prepaymentMinor !== undefined && (!moneyInt(options.prepaymentMinor) || options.prepaymentMinor < 0))) throw new RangeError('Invalid loan terms')
  const rate = annualRate / 12
  let balance = Math.max(0, principalMinor - (options.prepaymentMinor ?? 0))
  const installmentMinor = options.paymentMinor ?? moneyRound(rate
    ? balance * rate / -Math.expm1(-months * Math.log1p(rate)) : balance / months)
  const schedule = []
  for (let month = 1; month <= months && balance > 0; month++) {
    const interestMinor = moneyRound(rate * balance)
    const due = moneyAdd(balance, interestMinor)
    const paymentMinor = Math.min(due, month === months && options.paymentMinor === undefined ? due : installmentMinor)
    if (paymentMinor <= interestMinor) throw new RangeError('Payment does not reduce the loan balance')
    balance = moneyAdd(due, -paymentMinor)
    schedule.push({ month, paymentMinor, interestMinor, principalMinor: paymentMinor - interestMinor, balanceMinor: balance })
  }
  return { installmentMinor, schedule, interestMinor: moneyAdd(...schedule.map(row => row.interestMinor)), remainingMinor: balance }
}

export function reconcileAccrual(postedMinor: number, expectedMinor: number) {
  const varianceMinor = moneyAdd(postedMinor, -expectedMinor)
  return { postedMinor, expectedMinor, varianceMinor, review: Math.abs(varianceMinor) > 1000 && Math.abs(varianceMinor) > Math.abs(expectedMinor * .05) }
}
