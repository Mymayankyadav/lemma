import { average, beta, clamp, gamma, median, normal, positiveMoney, quantile, sigmoid, sortNumbers, stream, sum } from './stats.ts'
import type { Random } from './stats.ts'

export interface PreferenceState {
  weights: number[]
  precision: number[]
  observations: number
}

export function preferencePrior(dimensions: number, statedOrder: readonly number[] = []): PreferenceState {
  if (!Number.isInteger(dimensions) || dimensions < 1 || dimensions > 50) throw new RangeError('Invalid preference dimensions')
  return {
    weights: Array.from({ length: dimensions }, (_, i) => {
      const rank = statedOrder.indexOf(i)
      return rank < 0 ? 0 : (statedOrder.length - rank) / (statedOrder.length + 1)
    }),
    precision: Array(dimensions).fill(1), observations: 0,
  }
}
export const validPreferenceOrder = (order: unknown): order is readonly number[] => Array.isArray(order) &&
  (order.length === 0 || order.length === 4 && new Set(order).size === 4 && order.every(value => Number.isInteger(value) && value >= 0 && value < 4))
const product = (first: readonly number[], second: readonly number[]) => sum(first.map((value, index) => value * second[index]))

/** Diagonal Laplace update for a pairwise choice. Feature signs and scales are supplied by the caller. */
export function observePreference(state: PreferenceState, preferred: readonly number[], alternatives: readonly (readonly number[])[]): PreferenceState {
  const weights = [...state.weights]
  const precision = [...state.precision]
  let used = false
  for (const other of alternatives) {
    if (preferred.length !== weights.length || other.length !== weights.length ||
      preferred.some(value => !Number.isFinite(value)) || other.some(value => !Number.isFinite(value))) continue
    const delta = preferred.map((value, index) => value - other[index])
    const win = sigmoid(product(weights, delta))
    for (let index = 0; index < weights.length; index++) {
      precision[index] += win * (1 - win) * delta[index] ** 2
      weights[index] += (1 - win) * delta[index] / precision[index]
    }
    used = true
  }
  return { weights, precision, observations: state.observations + Number(used) }
}

export function preferenceProbability(state: PreferenceState, options: readonly [readonly number[], readonly number[]]): number | null {
  if (options.some(values => values.length !== state.weights.length)) return null
  const features = options[0].map((value, index) => value - options[1][index])
  return sigmoid(product(state.weights, features) / Math.sqrt(1 + Math.PI * sum(features.map((value, i) => value ** 2 / state.precision[i])) / 8))
}

export function samplePreferences(state: PreferenceState, seed: string): number[] {
  const random = stream(seed, 'preferences')
  return state.weights.map((value, index) => value + normal(random) / Math.sqrt(state.precision[index]))
}

export interface MealOption {
  id: string
  type: 'cook' | 'nearby' | 'delivery'
  cashMinor: number
  costPerMealMinor: number
  minutes: number
  wasteAvoidedMinor?: number
  preferenceFit?: number
  stockProbability?: number
  topUps?: number
  blocked?: boolean
}

export function evaluateMeals(
  options: readonly MealOption[],
  context: { safeToSpendMinor: number; minutesAvailable: number; hardEnvelopeRemainingMinor?: number; weights?: { cash: number; time: number; waste: number } },
) {
  const evaluated = options.map(option => {
    const reason = !Number.isSafeInteger(option.cashMinor) || option.cashMinor < 0 || !Number.isFinite(option.minutes) || option.minutes < 0
      ? 'missing_inputs'
      : !Number.isSafeInteger(context.safeToSpendMinor) || option.cashMinor > context.safeToSpendMinor
        ? 'reserve'
        : context.hardEnvelopeRemainingMinor !== undefined && option.cashMinor > context.hardEnvelopeRemainingMinor
          ? 'envelope'
          : option.blocked ? 'policy'
            : option.minutes > context.minutesAvailable ? 'time'
              : option.type === 'cook' && ((option.stockProbability ?? 0) < .8 || (option.topUps ?? 0) > 2) ? 'stock' : null
    const weights = context.weights
    const score = weights ? -weights.cash * option.cashMinor / 100 - weights.time * option.minutes +
      weights.waste * (option.wasteAvoidedMinor ?? 0) / 100 + (option.preferenceFit ?? 0) : -option.cashMinor
    return { option, reason, score }
  })
  const feasible = evaluated.filter(row => !row.reason).sort((a, b) => b.score - a.score || a.option.minutes - b.option.minutes || a.option.id.localeCompare(b.option.id))
  return { recommendation: feasible[0] ?? null, backup: feasible.find(row => row.option.type !== feasible[0]?.option.type) ?? null, evaluated }
}

export type TransportLeg =
  | { type: 'walk' | 'ride'; mean: number; sd: number; delayProbability?: number; delayMean?: number }
  | { type: 'wait'; headway: number; empirical?: readonly number[] }
  | { type: 'pickup' | 'drive'; median: number; logSd: number }

export interface TransportOption { id: string; departureMinute: number; fareMinor: number; legs: readonly TransportLeg[] }

function legDuration(leg: TransportLeg, random: Random) {
  if (leg.type === 'wait') return leg.empirical?.length ? leg.empirical[Math.floor(random() * leg.empirical.length)] : random() * leg.headway
  if (leg.type === 'pickup' || leg.type === 'drive') return leg.median * Math.exp(leg.logSd * normal(random))
  if (!('mean' in leg)) return 0
  return Math.max(0, leg.mean + leg.sd * normal(random) +
    (random() < (leg.delayProbability ?? 0) ? -(leg.delayMean ?? 0) * Math.log(1 - random()) : 0))
}

export function evaluateTransport(
  options: readonly TransportOption[], context: { deadlineMinute: number; deadline: 'hard' | 'soft' | 'flexible'; seed: string;
    risk?: number; penaltyMinor?: number; timeValueMinor?: number; safeToSpendMinor?: number; paths?: number },
) {
  const count = context.paths ?? 5000
  if (!Number.isInteger(count) || count < 1 || count > 50_000 || !Number.isFinite(context.deadlineMinute)) throw new RangeError('Invalid transport inputs')
  const risk = clamp(context.risk ?? .05)
  const estimates = options.map(option => {
    const random = stream(context.seed, 'transport', option.id)
    const durations = sortNumbers(Array.from({ length: count }, () => sum(option.legs.map(leg => legDuration(leg, random)))))
    if (!durations.every(value => Number.isFinite(value) && value >= 0) || !Number.isFinite(option.departureMinute) ||
      (!positiveMoney(option.fareMinor) && option.fareMinor !== 0)) throw new RangeError('Invalid route')
    const late = durations.map(duration => Math.max(0, duration + option.departureMinute - context.deadlineMinute))
    const probabilityLate = late.filter(value => value > 0).length / count
    const expectedMinutesLate = average(late)
    const available = context.safeToSpendMinor === undefined || option.fareMinor <= context.safeToSpendMinor
    const feasible = available && (context.deadline !== 'hard' || probabilityLate <= risk)
    const travelCost = (context.timeValueMinor ?? 0) * average(durations)
    const delayCost = context.deadline === 'soft' ? (context.penaltyMinor ?? 0) * expectedMinutesLate : 0
    return {
      option, probabilityLate, expectedMinutesLate, feasible,
      expectedCostMinor: option.fareMinor + travelCost + delayCost,
      arrival05: option.departureMinute + quantile(durations, .05)!,
      arrival50: option.departureMinute + quantile(durations, .5)!,
      arrival95: option.departureMinute + quantile(durations, .95)!,
      latestSafeDeparture: Math.floor(context.deadlineMinute - quantile(durations, 1 - risk)!),
      durations,
    }
  })
  const feasible = estimates.filter(row => row.feasible)
  const retained = feasible.filter(row => !feasible.some(other => other !== row && other.option.fareMinor <= row.option.fareMinor &&
    other.durations.every((duration, index) => duration + other.option.departureMinute <= row.durations[index] + row.option.departureMinute) &&
    (other.option.fareMinor < row.option.fareMinor ||
      other.durations.some((duration, index) => duration + other.option.departureMinute < row.durations[index] + row.option.departureMinute))))
    .sort((a, b) => a.expectedCostMinor - b.expectedCostMinor || a.arrival95 - b.arrival95 || a.option.id.localeCompare(b.option.id))
  const retainedRoutes = new Set(retained)
  const shift = context.deadline === 'hard' ? estimates.filter(row => !row.feasible &&
    (!retained[0] || row.option.fareMinor < retained[0].option.fareMinor) &&
    (context.safeToSpendMinor === undefined || row.option.fareMinor <= context.safeToSpendMinor))
    .sort((a, b) => a.option.fareMinor - b.option.fareMinor || b.latestSafeDeparture - a.latestSafeDeparture)[0] : undefined
  type Estimate = (typeof estimates)[number]
  const publicEstimate = ({ durations, ...row }: Estimate) => row
  return {
    recommendation: retained[0] ? publicEstimate(retained[0]) : null,
    backup: retained[1] ? publicEstimate(retained[1]) : null,
    earlierDeparture: shift ? { routeId: shift.option.id, leaveByMinute: shift.latestSafeDeparture, fareMinor: shift.option.fareMinor } : null,
    evaluated: estimates.map(row => ({ ...publicEstimate(row), dominated: row.feasible && !retainedRoutes.has(row) })),
  }
}

export function transportHistory(observed: readonly number[], delays: readonly boolean[] = [], prior?: { mean: number; priorTrips: number; sd?: number }) {
  const samples = observed.filter(value => Number.isFinite(value) && value >= 0)
  const effective = prior?.priorTrips ?? 0
  const mean = (sum(samples) + effective * (prior?.mean ?? 0)) / Math.max(1, samples.length + effective)
  const priorVariance = Math.max(0, effective - 1) * (prior?.sd ?? 0) ** 2 + effective * ((prior?.mean ?? 0) - mean) ** 2
  return {
    mean, median: samples.length ? median(samples) : prior?.mean ?? null,
    sd: Math.sqrt((sum(samples.map(value => (value - mean) ** 2)) + priorVariance) / Math.max(1, samples.length + effective - 1)),
    delayProbability: (1 + delays.filter(Boolean).length) / (10 + delays.length),
    trips: samples.length, learning: samples.length < 10,
  }
}
