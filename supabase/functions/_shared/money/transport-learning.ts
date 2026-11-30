import { transportHistory } from './options.ts'
import type { TransportLeg } from './options.ts'
import { average, median, variance } from './stats.ts'

const minimumTrips = 10
const templateTrips = 3
type LegReading = { minutes: number; delay: number | null }
export interface RouteArrivalCalibration {
  trips: number
  predictedLateRate: number
  observedLateRate: number
  brier: number
  byDecile: { decile: number; trips: number; predictedLateRate: number; observedLateRate: number }[]
}

function readLeg(trip: unknown, index: number): LegReading | null {
  if (!trip || typeof trip !== 'object' || !('legs' in trip) || !Array.isArray(trip.legs) || trip.legs.length > 12) return null
  const matches = trip.legs.filter(row => row && typeof row === 'object' && row.index === index)
  if (matches.length !== 1) return null
  const { minutes, delayed, delayMinutes } = matches[0]
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0 || minutes > 720) return null
  if (delayMinutes !== undefined) {
    if (typeof delayMinutes !== 'number' || !Number.isFinite(delayMinutes) || delayMinutes < 0 || delayMinutes > minutes ||
      delayed === false && delayMinutes > 0 || delayed === true && delayMinutes === 0) return null
    return { minutes, delay: delayMinutes }
  }
  return { minutes, delay: delayed === false ? 0 : null }
}

function adaptLeg(leg: TransportLeg, readings: readonly LegReading[]): TransportLeg {
  const durations = readings.map(row => row.minutes)
  if (durations.length < minimumTrips) return leg
  if (leg.type === 'wait') return { ...leg, empirical: durations }
  if (leg.type === 'pickup' || leg.type === 'drive') {
    const logs = durations.filter(duration => duration > 0).map(Math.log)
    if (logs.length < minimumTrips) return leg
    const observedSpread = Math.sqrt(variance(logs))
    const pooledSpread = Math.sqrt((observedSpread ** 2 * (logs.length - 1) + leg.logSd ** 2 * templateTrips) /
      (logs.length - 1 + templateTrips))
    return { ...leg, median: Math.exp(median(logs)), logSd: Math.min(2, pooledSpread) }
  }
  if (!('mean' in leg)) return leg
  const prior = { mean: leg.mean, sd: leg.sd, priorTrips: templateTrips }
  if (leg.type === 'walk') {
    const fitted = transportHistory(durations, [], prior)
    return { ...leg, mean: fitted.mean, sd: fitted.sd }
  }
  const attributed = readings.filter((row): row is { minutes: number; delay: number } => row.delay !== null)
  const delayed = attributed.filter(row => row.delay > 0)
  if (attributed.length >= minimumTrips && delayed.length >= 2 && attributed.length - delayed.length >= 2) {
    const fitted = transportHistory(attributed.map(row => row.minutes - row.delay), attributed.map(row => row.delay > 0), prior)
    return { ...leg, mean: fitted.mean, sd: fitted.sd, delayProbability: fitted.delayProbability,
      delayMean: average(delayed.map(row => row.delay)) }
  }
  // Unattributed measurements describe whole ride durations, including any delays.
  const probability = leg.delayProbability ?? 0, extra = leg.delayMean ?? 0
  const total = transportHistory(durations, [], { ...prior, mean: leg.mean + probability * extra,
    sd: Math.sqrt(leg.sd ** 2 + (2 * probability - probability ** 2) * extra ** 2) })
  return { type: 'ride', mean: total.mean, sd: total.sd }
}

/** Only per-leg measurements from the current saved route version may adapt its template. */
export function learnTransportLegs(template: readonly TransportLeg[], samples: unknown) {
  if (!Array.isArray(samples) || samples.length > 40) return { legs: template, learnedCount: 0 }
  let learnedCount = 0
  const legs = template.map((leg, index) => {
    const readings = samples.flatMap(trip => {
      const observed = readLeg(trip, index)
      return observed ? [observed] : []
    })
    const fitted = adaptLeg(leg, readings)
    if (fitted !== leg) learnedCount++
    return fitted
  })
  return { legs, learnedCount }
}

/** Included predictions were logged before the owner reported the arrival at the evaluated departure time. */
export function summarizeRouteArrivalCalibration(samples: unknown): RouteArrivalCalibration | null {
  if (!Array.isArray(samples) || samples.length > 40) return null
  const paired = samples.flatMap(trip => {
    if (!trip || typeof trip !== 'object' || !('predictedLate' in trip) || !('arrivedLate' in trip)) return []
    const { predictedLate, arrivedLate } = trip
    return typeof predictedLate === 'number' && Number.isFinite(predictedLate) && predictedLate >= 0 && predictedLate <= 1 &&
      typeof arrivedLate === 'boolean' ? [{ prediction: predictedLate, observed: Number(arrivedLate) }] : []
  })
  if (!paired.length) return null
  const byDecile = Array.from({ length: 10 }, (_, decile) => decile).flatMap(decile => {
    const rows = paired.filter(row => Math.min(9, Math.floor(row.prediction * 10)) === decile)
    return rows.length ? [{ decile, trips: rows.length, predictedLateRate: average(rows.map(row => row.prediction)),
      observedLateRate: average(rows.map(row => row.observed)) }] : []
  })
  return { trips: paired.length, predictedLateRate: average(paired.map(row => row.prediction)),
    observedLateRate: average(paired.map(row => row.observed)), brier: average(paired.map(row => (row.prediction - row.observed) ** 2)), byDecile }
}
