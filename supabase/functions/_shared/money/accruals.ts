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

export type InterestProjection =
  | {
    kind: 'ppf'; openingMinor: number; from: string; through: string; asOf: string;
    movements: readonly AccrualMovement[]; plannedMovements?: readonly AccrualMovement[]; rates: readonly DatedRate[];
    posted?: readonly { on: string; amountMinor: number; source: string }[];
  }
  | {
    kind: 'epf'; from: string; through: string; asOf: string;
    balances: readonly { month: string; employeeMinor: number; employerEpfMinor: number; epsMinor?: number }[];
    projectedBalances?: readonly { month: string; employeeMinor: number; employerEpfMinor: number; epsMinor?: number }[];
    rates: readonly DatedRate[]; posted?: readonly { on: string; amountMinor: number; source: string }[];
  }
  | {
    kind: 'fd'; principalMinor: number; from: string; through: string; asOf: string; annualRate: number;
    compoundsPerYear?: number; termsSource: string; posted?: readonly { on: string; amountMinor: number; source: string }[];
  }

export interface InterestProjectionResult {
  posted: { amountMinor: number; sources: string[] } | null
  accruedMinor: number | null
  projectedMinor: number | null
  grade: 'estimated' | 'missing'
  sources: string[]
  assumptions: string[]
  through: string
}

export function projectInterestAccount(input: InterestProjection): InterestProjectionResult {
  const from=dayNumber(input.from), through=dayNumber(input.through), on=dayNumber(input.asOf)
  if (![from,through,on].every(Number.isFinite)||through<from||on<from) throw new RangeError('Invalid interest projection dates')
  const asOf=input.asOf>input.through?input.through:input.asOf
  const posted=(input.posted??[]).filter(row=>row.on>=input.from&&row.on<=asOf)
  if(posted.some(row=>!moneyInt(row.amountMinor)||!Number.isFinite(dayNumber(row.on))||!row.source.trim())) {
    throw new RangeError('Posted interest needs an amount, date and source')
  }
  const result = (accruedMinor:number|null,projectedMinor:number|null,sources:string[],assumptions:string[]):InterestProjectionResult=>({
    posted:posted.length?{amountMinor:moneyAdd(...posted.map(row=>row.amountMinor)),sources:[...new Set(posted.map(row=>row.source))]}:null,
    accruedMinor,projectedMinor,sources:[...new Set(sources.filter(Boolean))],assumptions,
    grade:accruedMinor===null&&projectedMinor===null?'missing':'estimated',through:input.through,
  })
  if(input.kind==='fd') {
    if(!input.termsSource.trim()) return result(null,null,[],['Enter the fixed-deposit terms and their source.'])
    const maturity=fixedDepositMaturity(input.principalMinor,input.annualRate,(through-from)/365,input.compoundsPerYear)
    const accrued=fixedDepositMaturity(input.principalMinor,input.annualRate,(dayNumber(asOf)-from)/365,input.compoundsPerYear)
    return result(moneyAdd(accrued,-input.principalMinor),moneyAdd(maturity,-input.principalMinor),[input.termsSource],
      ['Accrual uses the stated rate, compounding convention and elapsed days.'])
  }
  if(input.kind==='ppf') {
    const actual=input.movements.filter(row=>row.on<=asOf)
    const planned=(input.plannedMovements??[]).filter(row=>row.on>asOf)
    const run = (until:string,movements:readonly AccrualMovement[]) => ppfInterest({
      openingMinor:input.openingMinor,from:input.from,until,movements,rates:input.rates,
    })
    const closed=run(asOf,actual)
    const projected=run(input.through,[...actual,...planned])
    const needsRate=closed.months.some(row=>!row.rate)
    const known=closed.months.filter(row=>row.interestMinor!==null)
    const accrued=needsRate?null:moneyRound(sum(known.map(row=>row.interestMinor!)))
    return result(accrued,projected.interestMinor,projected.months.flatMap(row=>row.rate?[row.rate.source]:[]),
      ['Uses the lowest monthly balance from the close of the fifth through month end.',
        'Accrued interest counts completed months. Projected interest includes recorded future deposits and dated rates.'])
  }
  const actual=new Map(input.balances.map(row=>[row.month,row]))
  const future=new Map((input.projectedBalances??[]).filter(row=>row.month>asOf.slice(0,7)).map(row=>[row.month,row]))
  const estimate=(until:string,includePlanned:boolean) => {
    const first=fromMonth(input.from)
    const last=fromMonth(until)
    const sources:string[]=[]
    if(last-first>180) throw new RangeError('Interest projection exceeds available monthly history')
    let estimateMinor=0
    let complete=0
    for(let i=first;i<=last;i++) {
      const month=yyyyMonth(i)
      const monthClose=addDays(yyyyMonth(i+1)+'-01',-1)
      if(monthClose>until) continue
      const row=actual.get(month)??(includePlanned?future.get(month):undefined)
      const rate=effectiveRate(input.rates,month+'-01')
      if(!row||!rate) return {amountMinor:null,sources}
      if(!moneyInt(row.employeeMinor)||!moneyInt(row.employerEpfMinor)||row.employeeMinor<0||row.employerEpfMinor<0) {
        throw new RangeError('Invalid EPF balances')
      }
      estimateMinor+=rate.annualRate/12*moneyAdd(row.employeeMinor,row.employerEpfMinor)
      sources.push(rate.source)
      complete++
    }
    return {amountMinor:complete?moneyRound(estimateMinor):0,sources}
  }
  const accrued=estimate(asOf,false)
  const projected=estimate(input.through,true)
  return result(accrued.amountMinor,projected.amountMinor,[...accrued.sources,...projected.sources],
    ['Uses employee and employer EPF balances. EPS pension contributions are excluded.',
      'The passbook provides the credited amount.'])
}
