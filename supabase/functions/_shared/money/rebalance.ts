import { addDays, dayNumber, moneyAdd, moneyInt, moneyRound, sum, weekday } from './stats.ts'

export type AssetClass = 'equity' | 'debt' | 'gold' | 'cash' | 'other'
export interface Allocation { asset: AssetClass; valueMinor: number; target: number; lockedMinor?: number }
const TOLERANCE = 1e-9

export function allocationDrift(input: readonly Allocation[], includeLocked = true) {
  if (input.some(row => !moneyInt(row.valueMinor) || row.valueMinor < 0 || !Number.isFinite(row.target) || row.target < 0 || row.target > 1 ||
    !moneyInt(row.lockedMinor ?? 0) || (row.lockedMinor ?? 0) < 0 || (row.lockedMinor ?? 0) > row.valueMinor)) throw new RangeError('Invalid allocation')
  const rows = input.map(row => ({ ...row, valueMinor: row.valueMinor - (includeLocked ? 0 : row.lockedMinor ?? 0) }))
  const valueMinor = moneyAdd(...rows.map(row => row.valueMinor))
  return rows.map(row => {
    const weight = valueMinor ? row.valueMinor / valueMinor : 0
    const band = Math.min(.05, row.target * .25)
    const lower = Math.max(0, row.target - band)
    const upper = Math.min(1, row.target + band)
    const state = weight < lower - TOLERANCE ? 'below' : weight > upper + TOLERANCE ? 'above' : 'inside'
    return { ...row, weight, band, lower, upper, state }
  })
}

export function allocateCashflow(input: readonly Allocation[], newMinor: number, includeLocked = true) {
  if (!moneyInt(newMinor) || newMinor < 0 || !input.length || new Set(input.map(row => row.asset)).size !== input.length ||
    Math.abs(sum(input.map(row => row.target)) - 1) > 1e-7) throw new RangeError('Targets must sum to one')
  const rows = allocationDrift(input, includeLocked)
  const valueMinor = moneyAdd(...rows.map(row => row.valueMinor), newMinor)
  const deficits = rows.map((row, index) => ({ index, gap: row.target * valueMinor - row.valueMinor })).sort((a, b) => b.gap - a.gap)
  if (!newMinor) return rows.map(row => ({ asset: row.asset, addMinor: 0, weightBefore: row.weight, weightAfter: row.weight }))
  let remaining = newMinor
  let threshold = deficits[0].gap
  for (let included = 1; included <= deficits.length; included++) {
    const next = deficits[included]?.gap ?? -Infinity
    const toEqual = (threshold - next) * included
    if (remaining <= toEqual) { threshold -= remaining / included; break }
    threshold = next
    remaining -= toEqual
  }
  const distribution = rows.map((_, i) => Math.max(0, deficits.find(row => row.index === i)!.gap - threshold))
  const integer = distribution.map(Math.floor)
  const fractions = distribution.map((amount, index) => ({ index, residual: amount - integer[index] }))
    .sort((a,b) => b.residual - a.residual || a.index - b.index)
  const outstanding = newMinor - sum(integer)
  for (let extra = 0; extra < outstanding; extra++) integer[fractions[extra % fractions.length].index]++
  if (outstanding < 0) {
    let extra = 0
    let count = -outstanding
    while (count > 0) {
      const bucket = fractions[fractions.length - 1 - extra++ % fractions.length].index
      if (integer[bucket] > 0) { integer[bucket]--; count-- }
    }
  }
  return rows.map((row, index) => ({
    asset: row.asset, addMinor: integer[index], weightBefore: row.weight,
    weightAfter: valueMinor ? (row.valueMinor + integer[index]) / valueMinor : 0,
  }))
}

export function monthlyContributionToBand(input: {
  classMinor: number; totalMinor: number; otherMonthlyMinor: number; lowerBand: number; months: number;
}): number | null {
  if (![input.classMinor,input.totalMinor,input.otherMonthlyMinor].every(value => moneyInt(value) && value >= 0) ||
    input.classMinor > input.totalMinor || !Number.isInteger(input.months) || input.months <= 0 || input.months > 1200 ||
    !(input.lowerBand > 0 && input.lowerBand < 1)) return null
  const amount = Math.ceil((input.lowerBand * (input.totalMinor + input.otherMonthlyMinor * input.months) - input.classMinor) /
    ((1 - input.lowerBand) * input.months))
  return moneyInt(amount) ? Math.max(0, amount) : null
}

export type TaxClass = 'equity_stt' | 'specified_debt' | 'listed_other' | 'unlisted_other' | 'slab'
export interface CapitalGainRule {
  taxClass: TaxClass; effectiveFrom: string; effectiveTo?: string; source: string; section: string;
  longMonths: number; shortRate: number | 'slab'; longRate: number | 'slab'; exemptionMinor: number;
  shortSinceAcquiredOn?: string; surchargeCap?: number; longSurchargeCap?: number; grandfatheredBefore?: string;
}
const law2025 = 'https://www.incometaxindia.gov.in/documents/d/guest/income_tax_act_2025_as_amended_by_fa_act_2026-pdf'
export const fifoOfficialSource = 'https://wmstatic-prd.incometaxindia.gov.in/web/guest/w/768-circular-no.-768-dated-24-6-1998-1'
const historicalDepartment = 'https://www.incometaxindia.gov.in/en/sale-of-shares'
const updated = { effectiveFrom: '2026-04-01', source: law2025, section: 'Income-tax Act 2025 §§2(101), 196–198' }
// Finance Act 2026, First Schedule: surcharge on gains under §§196–198 is capped
// at 15%. Slab-taxed short-term gains do not inherit the §197 long-term cap.
// https://www.incometaxindia.gov.in/documents/d/guest/finance-act-2026-pdf-1

export const indiaCapitalGainRules: readonly CapitalGainRule[] = [
  { taxClass: 'equity_stt', effectiveFrom: '2024-07-23', effectiveTo: '2026-03-31', source: historicalDepartment,
    section: 'Income-tax Act 1961 §§111A, 112A', longMonths: 12, shortRate: .20, longRate: .125, exemptionMinor: 12500000,
    surchargeCap: .15, grandfatheredBefore: '2018-02-01' },
  { ...updated, taxClass: 'equity_stt', longMonths: 12, shortRate: .20, longRate: .125, exemptionMinor: 12500000,
    surchargeCap: .15, grandfatheredBefore: '2018-02-01' },
  { ...updated, taxClass: 'specified_debt', longMonths: 24, shortRate: 'slab', longRate: .125, exemptionMinor: 0,
    shortSinceAcquiredOn: '2023-04-01', longSurchargeCap: .15, section: 'Income-tax Act 2025 §§76, 197' },
  { ...updated, taxClass: 'listed_other', longMonths: 12, shortRate: 'slab', longRate: .125, exemptionMinor: 0, longSurchargeCap: .15 },
  { ...updated, taxClass: 'unlisted_other', longMonths: 24, shortRate: 'slab', longRate: .125, exemptionMinor: 0, longSurchargeCap: .15 },
  { ...updated, taxClass: 'slab', longMonths: 24, shortRate: 'slab', longRate: 'slab', exemptionMinor: 0 },
]

export function applicableTaxRule(taxClass: TaxClass, saleOn: string, rules = indiaCapitalGainRules): CapitalGainRule | null {
  return [...rules].filter(rule => rule.taxClass === taxClass && rule.effectiveFrom <= saleOn &&
    (!rule.effectiveTo || saleOn <= rule.effectiveTo)).sort((a,b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0] ?? null
}

export interface FifoLot {
  id: string; account: string; instrument: string; acquiredOn: string; creditedOn?: string; units: number; costMinor: number;
  taxClass: TaxClass; lockedUntil?: string; fairValue2018MinorPerUnit?: number; exitLoad?: { until: string; rate: number };
}
export interface DisposalInput {
  instrument: string; account: string; units: number; priceMinorPerUnit: number; saleOn: string;
  deductibleFeeMinor?: number; nonDeductibleFeeMinor?: number; rules?: readonly CapitalGainRule[];
}

const scaleUnits = (units: number) => moneyRound(units * 1_000_000)
function addMonths(on: string, months: number) {
  const year = Number(on.slice(0,4))
  const month = Number(on.slice(5,7)) - 1
  const day = Number(on.slice(8,10))
  const next = new Date(Date.UTC(year, month + months + 1, 0))
  const actual = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth(), Math.min(day, next.getUTCDate())))
  return actual.toISOString().slice(0,10)
}
const fifo = (a: FifoLot, b: FifoLot) =>
  (a.creditedOn ?? a.acquiredOn).localeCompare(b.creditedOn ?? b.acquiredOn) || a.acquiredOn.localeCompare(b.acquiredOn) || a.id.localeCompare(b.id)

export function disposeFifo(lots: readonly FifoLot[], input: DisposalInput) {
  if (!Number.isFinite(input.units) || input.units <= 0 || !Number.isFinite(input.priceMinorPerUnit) || input.priceMinorPerUnit <= 0 ||
    !Number.isFinite(dayNumber(input.saleOn)) || ![input.deductibleFeeMinor ?? 0,input.nonDeductibleFeeMinor ?? 0].every(value => moneyInt(value) && value >= 0)) return null
  const requested = scaleUnits(input.units)
  if (!requested) return null
  let outstanding = requested
  const sold = []
  let allocatedProceeds = 0
  let allocatedFees = 0
  const totalFees = input.deductibleFeeMinor ?? 0
  for (const lot of [...lots].filter(lot => lot.account === input.account && lot.instrument === input.instrument && lot.units > 0).sort(fifo)) {
    if (!outstanding) break
    if (!Number.isFinite(dayNumber(lot.acquiredOn)) || !moneyInt(lot.costMinor) || lot.costMinor < 0 ||
      (lot.creditedOn ?? lot.acquiredOn) > input.saleOn || (lot.lockedUntil && lot.lockedUntil > input.saleOn)) break
    const amount = Math.min(outstanding, scaleUnits(lot.units))
    if (amount <= 0) continue
    const priorOutstanding = outstanding
    outstanding -= amount
    const units = amount / 1_000_000
    const rule = applicableTaxRule(lot.taxClass, input.saleOn, input.rules)
    const longTerm = Boolean(rule && !(rule.shortSinceAcquiredOn && lot.acquiredOn >= rule.shortSinceAcquiredOn) &&
      input.saleOn > addMonths(lot.acquiredOn, rule.longMonths))
    const proceedsMinor = moneyRound((requested - outstanding) / 1_000_000 * input.priceMinorPerUnit) - allocatedProceeds
    allocatedProceeds += proceedsMinor
    const feeMinor = moneyRound((requested - outstanding) / requested * totalFees) - allocatedFees
    allocatedFees += feeMinor
    const unadjustedCostMinor = moneyRound(lot.costMinor * amount / scaleUnits(lot.units))
    const needsFmv = Boolean(longTerm && rule?.grandfatheredBefore && lot.acquiredOn < rule.grandfatheredBefore)
    const fairValueMissing = needsFmv && (!Number.isFinite(lot.fairValue2018MinorPerUnit) || lot.fairValue2018MinorPerUnit! <= 0)
    const costMinor = needsFmv && !fairValueMissing
      ? Math.max(unadjustedCostMinor, Math.min(moneyRound(units * lot.fairValue2018MinorPerUnit!), proceedsMinor)) : unadjustedCostMinor
    const exitLoadMinor = lot.exitLoad && lot.exitLoad.until > input.saleOn && lot.exitLoad.rate > 0 ? moneyRound(proceedsMinor * lot.exitLoad.rate) : 0
    sold.push({
      lotId: lot.id, units, acquiredOn: lot.acquiredOn, term: !rule ? null : longTerm ? 'long' as const : 'short' as const,
      proceedsMinor, unadjustedCostMinor, costMinor, feeMinor, exitLoadMinor, rule, fairValueMissing,
      gainMinor: rule && !fairValueMissing ? moneyAdd(proceedsMinor, -costMinor, -feeMinor, -exitLoadMinor) : null,
      unitsAfter: (scaleUnits(lot.units) - (priorOutstanding - outstanding)) / 1_000_000,
      basisAfterMinor: lot.costMinor - unadjustedCostMinor,
    })
  }
  if (outstanding) return null
  return { input, sold, proceedsMinor: allocatedProceeds,
    cashBeforeTaxMinor: moneyAdd(allocatedProceeds, -totalFees, -(input.nonDeductibleFeeMinor ?? 0), ...sold.map(row => -row.exitLoadMinor)),
    estimatedGainMinor: sold.every(row => row.gainMinor !== null) ? moneyAdd(...sold.map(row => row.gainMinor!)) : null }
}
type Sale = NonNullable<ReturnType<typeof disposeFifo>>

export function estimateCapitalTax(sales: readonly Sale[], context: {
  marginalRate?: number; surchargeRate?: number; cessRate?: number; priorQualifiedLongGainMinor?: number;
  carriedShortLossMinor?: number; carriedLongLossMinor?: number; unusedBasicExemptionMinor?: number;
} = {}) {
  const disposals = sales.flatMap(row => row.sold)
  const assumptions = [context.marginalRate,context.surchargeRate,context.cessRate]
  const amounts = [context.priorQualifiedLongGainMinor,context.carriedShortLossMinor,context.carriedLongLossMinor,context.unusedBasicExemptionMinor]
  if (disposals.some(row => row.gainMinor === null || row.term === null || !row.rule) ||
    assumptions.some(rate => rate !== undefined && (!Number.isFinite(rate) || rate < 0 || rate > 1)) ||
    amounts.some(amount => amount !== undefined && (!moneyInt(amount) || amount < 0))) return null
  const groups = new Map<string, { rule: CapitalGainRule; term: 'short' | 'long'; minor: number; rate: number | null }>()
  for (const row of disposals) {
    const rate = row.term === 'long' ? row.rule!.longRate : row.rule!.shortRate
    const key = JSON.stringify([row.rule!.taxClass,row.term,row.rule!.effectiveFrom])
    const current = groups.get(key) ?? { rule: row.rule!, term: row.term!, minor: 0, rate: rate === 'slab' ? context.marginalRate ?? null : rate }
    current.minor = moneyAdd(current.minor, row.gainMinor!)
    groups.set(key,current)
  }
  let shortLoss = moneyAdd(context.carriedShortLossMinor ?? 0, ...[...groups.values()].filter(row => row.term === 'short' && row.minor < 0).map(row => -row.minor))
  let longLoss = moneyAdd(context.carriedLongLossMinor ?? 0, ...[...groups.values()].filter(row => row.term === 'long' && row.minor < 0).map(row => -row.minor))
  let basic = context.unusedBasicExemptionMinor ?? 0
  const lastRule = [...groups.values()].map(row => row.rule).filter(rule => rule.taxClass === 'equity_stt')
    .sort((a,b)=>b.effectiveFrom.localeCompare(a.effectiveFrom))[0]
  let room = Math.max(0, (lastRule?.exemptionMinor ?? 0) - (context.priorQualifiedLongGainMinor ?? 0))
  const rows = [...groups.values()].sort((a,b) => (b.rate ?? 0) - (a.rate ?? 0)).map(row => {
    let taxableMinor = Math.max(0,row.minor)
    const qualifiedExemptionMinor = row.term === 'long' && row.rule.taxClass === 'equity_stt' ? Math.min(room, taxableMinor) : 0
    if (row.term === 'long') {
      const offset = Math.min(taxableMinor, longLoss)
      taxableMinor -= offset
      longLoss -= offset
    }
    const offset = Math.min(taxableMinor, shortLoss)
    taxableMinor -= offset
    shortLoss -= offset
    const basicOffset = Math.min(taxableMinor,basic)
    basic -= basicOffset
    taxableMinor -= basicOffset
    const exemptionMinor = Math.min(qualifiedExemptionMinor, taxableMinor)
    taxableMinor -= exemptionMinor
    room -= exemptionMinor
    const surchargeCap = row.term === 'long' ? row.rule.longSurchargeCap ?? row.rule.surchargeCap : row.rule.surchargeCap
    const surcharge = Math.min(context.surchargeRate ?? 0, surchargeCap ?? Infinity)
    const taxMinor = row.rate === null && taxableMinor > 0 ? null : moneyRound(taxableMinor * (row.rate ?? 0) * (1 + surcharge) * (1 + (context.cessRate ?? .04)))
    return { taxClass: row.rule.taxClass, term: row.term, gainMinor: row.minor, taxableMinor, taxMinor, source: row.rule.source, exemptMinor: exemptionMinor }
  })
  return { rows, totalMinor: rows.every(row=>row.taxMinor!==null) ? moneyAdd(...rows.map(row=>row.taxMinor!)) : null, remainingEquityExemptionMinor: room,
    shortLossCarryMinor: shortLoss, longLossCarryMinor: longLoss, estimate: true }
}

export function nextTradingDay(on: string, holidays: ReadonlySet<string> = new Set()): string {
  if (!Number.isFinite(dayNumber(on))) throw new RangeError('Invalid trade date')
  let next = addDays(on,1)
  for (let day = 0; day < 31; day++) {
    if (weekday(next) > 0 && weekday(next) < 6 && !holidays.has(next)) return next
    next = addDays(next,1)
  }
  throw new RangeError('No trading day in the supplied calendar')
}

export function harvestEquityGain(lots: readonly FifoLot[], input: {
  account: string; instrument: string; saleOn: string; priceMinorPerUnit: number; roomMinor: number; unitStep?: number;
  sellChargeRate?: number; rebuyChargeRate?: number; fixedFeeMinor?: number; exchangeTraded?: boolean;
  holidays?: ReadonlySet<string>;
}) {
  if (!moneyInt(input.roomMinor) || input.roomMinor <= 0 || !Number.isFinite(dayNumber(input.saleOn)) ||
    !Number.isFinite(input.priceMinorPerUnit) || input.priceMinorPerUnit <= 0 ||
    [input.sellChargeRate,input.rebuyChargeRate].some(value => value !== undefined && (!Number.isFinite(value) || value < 0)) ||
    !moneyInt(input.fixedFeeMinor ?? 0) || (input.fixedFeeMinor ?? 0) < 0) return null
  const step = input.unitStep ?? (input.exchangeTraded ? 1 : .001)
  if (!Number.isFinite(step) || step < .000001) return null
  const prefix = [...lots].filter(lot => lot.account === input.account && lot.instrument === input.instrument).sort(fifo)
  let gain = 0
  let quantity = 0
  for (const lot of prefix) {
    const rule = applicableTaxRule(lot.taxClass,input.saleOn)
    if (lot.taxClass !== 'equity_stt' || !rule || lot.lockedUntil && input.saleOn < lot.lockedUntil ||
      input.saleOn <= addMonths(lot.acquiredOn,rule.longMonths) || lot.units <= 0) break
    const actual = lot.costMinor / lot.units
    if (rule.grandfatheredBefore && lot.acquiredOn < rule.grandfatheredBefore && !lot.fairValue2018MinorPerUnit) break
    const prior = rule.grandfatheredBefore && lot.acquiredOn < rule.grandfatheredBefore
      ? Math.max(actual,Math.min(lot.fairValue2018MinorPerUnit!,input.priceMinorPerUnit)) : actual
    const gainPerUnit = input.priceMinorPerUnit - prior
    if (gainPerUnit <= 0) break
    const allowable = Math.floor((Math.min(lot.units,(input.roomMinor - gain) / gainPerUnit) + 1e-12) / step) * step
    if (!allowable) break
    quantity += allowable
    gain += gainPerUnit * allowable
    if (allowable + 1e-9 < lot.units) break
  }
  if (!quantity) return null
  const sale = disposeFifo(lots,{ instrument: input.instrument, account: input.account, units: quantity,
    saleOn: input.saleOn, priceMinorPerUnit: input.priceMinorPerUnit })
  if (!sale || sale.estimatedGainMinor === null || sale.estimatedGainMinor > input.roomMinor) return null
  return { quantity: scaleUnits(quantity) / 1_000_000, gainMinor: sale.estimatedGainMinor, proceedsMinor: sale.proceedsMinor,
    costMinor: moneyAdd(moneyRound(sale.proceedsMinor * ((input.sellChargeRate ?? 0) + (input.rebuyChargeRate ?? 0))), input.fixedFeeMinor ?? 0),
    rebuyOn: input.exchangeTraded ? nextTradingDay(input.saleOn,input.holidays) : null,
    outOfMarketDays: [1, 2] as const, estimatesOnly: true,
    source: sale.sold[0].rule!.source }
}

export function rankTaxLossCandidates(sales: readonly Sale[], gains: { shortMinor: number; longMinor: number }) {
  const currentGainsMinor = moneyAdd(gains.shortMinor,gains.longMinor)
  return sales.filter(sale => sale.estimatedGainMinor !== null && sale.estimatedGainMinor < 0).map(sale => {
    const shortGainMinor = moneyAdd(...sale.sold.filter(row => row.term === 'short').map(row => row.gainMinor!))
    const longGainMinor = moneyAdd(...sale.sold.filter(row => row.term === 'long').map(row => row.gainMinor!))
    const shortNetMinor = moneyAdd(gains.shortMinor,shortGainMinor)
    const longNetMinor = moneyAdd(gains.longMinor,longGainMinor)
    // Section 108 of the Income-tax Act 2025 restricts long-term losses to long-term gains.
    const remainingGainsMinor = Math.max(0,moneyAdd(shortNetMinor,Math.max(0,longNetMinor)))
    return { sale, shortLossMinor: Math.max(0,-shortGainMinor), longLossMinor: Math.max(0,-longGainMinor),
      offsetsMinor: Math.max(0,currentGainsMinor - remainingGainsMinor) }
  }).sort((a,b)=>b.offsetsMinor-a.offsetsMinor)
}

export function rankSaleCosts(candidates: readonly Sale[], tax: Parameters<typeof estimateCapitalTax>[1]) {
  return candidates.flatMap(sale => {
    const estimatedTax = estimateCapitalTax([sale],tax)
    if (estimatedTax?.totalMinor === null || estimatedTax === null || sale.proceedsMinor <= 0) return []
    const costMinor = moneyAdd(sale.proceedsMinor,-sale.cashBeforeTaxMinor,estimatedTax.totalMinor)
    return [{ sale, estimatedTax, costMinor, marginalCost: costMinor / sale.proceedsMinor }]
  }).sort((a,b)=>a.marginalCost-b.marginalCost)
}
