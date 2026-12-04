import { clamp, cleanText, dayNumber, positiveMoney, moneyInt, median, sum } from './stats.ts'

export type PurchaseVerdict = 'buy' | 'replacement' | 'wait' | 'skip' | 'need_info'
export type PurchaseStrength = 'inform' | 'advise' | 'friction' | 'block_in_lemma'
export interface PurchasePremise { key: string; value: number | boolean | string; passed?: boolean }
export interface PurchaseAssumption { family: string; probability: number; text: string }
export interface PurchaseInput {
  amountMinor: number | null
  safeToSpendMinor: number | null
  envelopeRemainingMinor?: number
  envelopeHard?: boolean
  blocked?: boolean
  blockReason?: string
  replacement?: boolean
  waitingDays?: number
  duplicate?: { minimum: number; probability: number; confidence?: number }
  questionsAvailable?: boolean
  urgency?: 'now' | 'week' | 'whenever'
  affordabilityUnless?: PurchaseAssumption
  desire?: readonly { days: number; survival: number; delayCostMinor: number; expectedPriceRiseMinor?: number }[]
  enjoymentMinor?: number
}
export interface PurchaseResult {
  verdict: PurchaseVerdict
  strength: PurchaseStrength
  reason: string
  waitDays?: number
  unless?: PurchaseAssumption
  question?: string
  premises: PurchasePremise[]
}
type Constraint = { key: string; value: number | string | boolean; passed: boolean }

export function purchaseConstraints(input: PurchaseInput): Constraint[] {
  if (!positiveMoney(input.amountMinor)) return []
  return [
    ...(moneyInt(input.safeToSpendMinor) && input.safeToSpendMinor >= 0
      ? [{ key: 'safe_to_spend', value: input.safeToSpendMinor, passed: input.safeToSpendMinor >= input.amountMinor }]
      : []),
    ...(moneyInt(input.envelopeRemainingMinor)
      ? [{ key: 'envelope', value: input.envelopeRemainingMinor, passed: input.envelopeRemainingMinor >= input.amountMinor }]
      : []),
    { key: 'owner_rule', value: !input.blocked, passed: !input.blocked },
  ]
}

export function evaluatePurchase(input: PurchaseInput): PurchaseResult {
  if (!positiveMoney(input.amountMinor)) return { verdict: 'need_info', strength: 'inform', reason: 'Enter the total price.', premises: [] }
  const premises: PurchasePremise[] = purchaseConstraints(input)
  const finish = (
    verdict: PurchaseVerdict, strength: PurchaseStrength, reason: string, extra: Partial<Omit<PurchaseResult, 'verdict' | 'strength' | 'reason' | 'premises'>> = {},
  ): PurchaseResult => ({ verdict, strength, reason, ...extra, premises: premises.slice(0, 4) })
  if (!moneyInt(input.safeToSpendMinor) || input.safeToSpendMinor < 0) {
    return finish('need_info', 'inform', 'Safe to spend needs a recent balance and essential-spending history.')
  }
  if (input.amountMinor > input.safeToSpendMinor) {
    return finish('skip', 'block_in_lemma', 'This purchase would exceed safe to spend.')
  }
  if (input.envelopeHard && !moneyInt(input.envelopeRemainingMinor)) {
    return finish('need_info', 'inform', 'Confirm the remaining hard envelope.')
  }
  if (input.envelopeHard && input.amountMinor > input.envelopeRemainingMinor!) {
    return finish('wait', 'block_in_lemma', 'Wait until the hard envelope resets.')
  }
  if (input.blocked) return finish('skip', 'block_in_lemma', input.blockReason ? cleanText(input.blockReason) : 'Your rule blocks this purchase.')

  const duplicate = input.duplicate
  const hasStock = !input.replacement && duplicate && duplicate.minimum > 0 &&
    Number.isFinite(duplicate.probability) && duplicate.probability >= (duplicate.confidence ?? .8)
  if (hasStock) {
    const text = `you have fewer than ${duplicate.minimum} usable units`
    const probability = 1 - clamp(duplicate.probability)
    premises.push({ key: 'stock_at_least_minimum', value: duplicate.probability, passed: false })
    const unless = { family: 'supply_count', probability, text }
    if (input.questionsAvailable && probability + 1e-12 >= .2 && probability * input.amountMinor >= 10000) {
      return finish('need_info', 'inform', 'A quick stock check could change the choice.', {
        unless, question: `Do you have at least ${duplicate.minimum} usable units?`,
      })
    }
    const softEnvelope = moneyInt(input.envelopeRemainingMinor) && input.envelopeRemainingMinor < 0
    return finish('wait', 'advise', softEnvelope
      ? 'You likely have enough in stock, and this envelope is already over its limit.'
      : 'You likely have enough in stock.', { waitDays: input.waitingDays || 3, unless })
  }
  if (input.waitingDays && input.waitingDays > 0) {
    premises.push({ key: 'waiting_days', value: input.waitingDays })
    return finish('wait', 'friction', 'Your waiting rule applies.', { waitDays: input.waitingDays, unless: input.affordabilityUnless })
  }
  const insideEnjoyment = moneyInt(input.enjoymentMinor) && input.amountMinor <= input.enjoymentMinor
  const bestWait = input.urgency !== 'now' && !insideEnjoyment ? input.desire?.filter(entry => [1, 3, 7].includes(entry.days))
    .map(entry => ({ ...entry, benefit: input.amountMinor! * (1 - clamp(entry.survival)) -
      entry.delayCostMinor * clamp(entry.survival) - (entry.expectedPriceRiseMinor ?? 0) }))
    .sort((a, b) => b.benefit - a.benefit || a.days - b.days)[0] : undefined
  if (bestWait && bestWait.benefit > 0) {
    return finish('wait', 'advise', 'Your past wishlist checks suggest that waiting could help.', {
      waitDays: bestWait.days, unless: input.affordabilityUnless,
    })
  }
  const warned = input.envelopeRemainingMinor !== undefined && input.amountMinor > input.envelopeRemainingMinor && !insideEnjoyment
  return finish(input.replacement ? 'replacement' : 'buy', warned ? 'advise' : 'inform',
    warned ? 'This fits your reserve and would exceed the soft envelope.' : 'This purchase fits your current limits.',
    { unless: input.affordabilityUnless })
}

export function servePurchase(input: {
  baseline: PurchaseInput
  advanced: PurchaseInput
  preferAdvanced: boolean
  releaseOpen: boolean
}): { served: PurchaseResult; baseline: PurchaseResult; advanced: PurchaseResult; engine: 'simple' | 'advanced'; hardViolations: number } {
  const baseline = evaluatePurchase(input.baseline)
  const advanced = evaluatePurchase(input.advanced)
  const candidateAllowsBuy = advanced.verdict === 'buy' || advanced.verdict === 'replacement'
  const candidateBlockedByBaseline = candidateAllowsBuy && (baseline.strength === 'block_in_lemma' || baseline.verdict === 'need_info')
  const engine = input.preferAdvanced && input.releaseOpen && baseline.verdict !== 'need_info' && !candidateBlockedByBaseline ? 'advanced' : 'simple'
  return { served: engine === 'advanced' ? advanced : baseline, baseline, advanced, engine, hardViolations: Number(candidateBlockedByBaseline) }
}

export const questionHasValue = (probabilityOfFlip: number, stakeMinor: number, askedToday = 0, askedForDecision = 0) =>
  askedToday < 3 && askedForDecision < 1 && probabilityOfFlip >= .2 && probabilityOfFlip * stakeMinor >= 10000

export interface WishlistCheck { elapsedDays: number; stillWanted: boolean | null }

export function desireSurvival(checks: readonly WishlistCheck[], pooled: readonly WishlistCheck[], days: number) {
  let survival = 1
  const times = [...new Set(pooled.filter(check => check.stillWanted === false && check.elapsedDays <= days)
    .map(check => check.elapsedDays))].sort((a, b) => a - b)
  for (const time of times) {
    const atRisk = pooled.filter(check => check.elapsedDays >= time).length
    const dropped = pooled.filter(check => check.elapsedDays === time && check.stillWanted === false).length
    if (atRisk) survival *= 1 - dropped / atRisk
  }
  const pooledPrior = pooled.length ? clamp(survival, .01, .99) : days >= 3 ? .4 : .65
  const observed = checks.filter(check => check.elapsedDays === days && check.stillWanted !== null)
  const wanted = observed.filter(check => check.stillWanted).length
  return {
    days, checks: observed.length, wanted, learning: observed.length < 5,
    probability: (6 * pooledPrior + wanted) / (6 + observed.length),
  }
}

export function reservationPrices(history: readonly { on: string; amountMinor: number }[], deadlineDays: number): number[] | null {
  const valid = [...history].filter(row => positiveMoney(row.amountMinor) && Number.isFinite(dayNumber(row.on))).sort((a, b) => a.on.localeCompare(b.on))
  if (valid.length < 5 || dayNumber(valid[valid.length - 1].on) - dayNumber(valid[0].on) < 30 ||
    !Number.isInteger(deadlineDays) || deadlineDays < 0 || deadlineDays > 90) return null
  const prices = valid.map(row => row.amountMinor)
  const regular = median(prices)
  const sales = prices.filter(price => price < regular * .95)
  const daysObserved = dayNumber(valid[valid.length - 1].on) - dayNumber(valid[0].on) + 1
  const probabilitySale = 1 - Math.exp(-sales.length / daysObserved)
  const averageMin = (ceiling: number) => (1 - probabilitySale) * Math.min(regular, ceiling) +
    probabilitySale * (sales.length ? sum(sales.map(price => Math.min(price, ceiling))) / sales.length : Math.min(regular, ceiling))
  const thresholds = Array.from({ length: deadlineDays + 1 }, () => 0)
  let value = averageMin(Infinity)
  for (let i = deadlineDays; i >= 0; i--) {
    thresholds[i] = Math.floor(value)
    value = averageMin(value)
  }
  return thresholds
}
