import { clamp, gamma, logGamma, median, normal, normalCdf, positiveMoney, quantile, stream, sum } from './stats.ts'

export interface CountStock { units: number; shape: number; rate: number; elapsedDays: number; additions?: number }
export interface CountPosterior { shape: number; rate: number }

export function updateCountPosterior(prior: CountPosterior, previous: number, additions: number, next: number, elapsedDays: number) {
  if (![previous, additions, next, elapsedDays].every(value => Number.isSafeInteger(value) && value >= 0) ||
    prior.shape <= 0 || prior.rate <= 0 || !Number.isFinite(prior.shape + prior.rate)) throw new RangeError('Invalid count interval')
  const consumed = previous + additions - next
  if (consumed < 0) return { posterior: prior, missingAddition: true, consumed: null }
  if (elapsedDays === 0) return { posterior: prior, missingAddition: false, consumed }
  return { posterior: { shape: prior.shape + consumed, rate: prior.rate + elapsedDays }, missingAddition: false, consumed }
}

function betaFraction(a: number, b: number, x: number): number {
  const epsilon = 3e-14
  const nonzero = (value: number) => Math.abs(value) < 1e-300 ? Math.sign(value || 1) * 1e-300 : value
  let c = 1
  let d = 1 / nonzero(1 - (a + b) * x / (a + 1))
  let result = d
  for (let i = 1; i <= 256; i++) {
    const even = 2 * i
    const positive = i * (b - i) * x / ((a + even - 1) * (a + even))
    d = 1 / nonzero(1 + positive * d)
    c = nonzero(1 + positive / c)
    result *= c * d
    const negative = -(a + i) * (a + b + i) * x / ((a + even) * (a + even + 1))
    d = 1 / nonzero(1 + negative * d)
    c = nonzero(1 + negative / c)
    const change = c * d
    result *= change
    if (Math.abs(change - 1) < epsilon) break
  }
  return result
}

/** Negative binomial predictive CDF for a Gamma(shape, rate) Poisson rate. */
export function predictiveCountCdf(atMost: number, shape: number, rate: number, elapsedDays: number): number {
  if (!(shape > 0 && rate > 0 && elapsedDays >= 0) || !Number.isFinite(shape + rate + elapsedDays) || !Number.isFinite(atMost)) {
    throw new RangeError('Invalid stock distribution')
  }
  if (atMost < 0) return 0
  if (!elapsedDays) return 1
  const p = rate / (rate + elapsedDays)
  if (p === 1) return 1
  if (p === 0) return 0
  const b = Math.floor(atMost) + 1
  if (shape >= 1e7) {
    const mean = shape * (1 - p) / p
    const sd = Math.sqrt(mean / p)
    return normalCdf((b - .5 - mean) / sd)
  }
  if (b > 1e7) {
    // At very high counts the conditional Poisson noise is negligible relative to the rate uncertainty.
    const mean = shape * (1 - p) / p
    if (b >= mean * 1000) return 1
  }
  const front = Math.exp(logGamma(shape + b) - logGamma(shape) - logGamma(b) + shape * Math.log(p) + b * Math.log1p(-p))
  return clamp(p < (shape + 1) / (shape + b + 2)
    ? front * betaFraction(shape, b, p) / shape
    : 1 - front * betaFraction(b, shape, 1 - p) / b)
}

export function countStockProbability(stock: CountStock, minimum: number): number {
  if (!Number.isSafeInteger(stock.units) || stock.units < 0 || !Number.isSafeInteger(stock.additions ?? 0) ||
    !Number.isSafeInteger(stock.units + (stock.additions ?? 0)) ||
    (stock.additions ?? 0) < 0 || !Number.isSafeInteger(minimum) || minimum < 0) throw new RangeError('Invalid stock count')
  if (minimum === 0) return 1
  return predictiveCountCdf(stock.units + (stock.additions ?? 0) - minimum, stock.shape, stock.rate, stock.elapsedDays)
}

export function estimateCountStock(stock: CountStock, minimum = 1, horizonDays = 90) {
  const available = stock.units + (stock.additions ?? 0)
  const probability = countStockProbability(stock, minimum)
  if (!Number.isInteger(horizonDays) || horizonDays < 0 || horizonDays > 366) throw new RangeError('Invalid run-out horizon')
  const expectedConsumed = stock.shape * stock.elapsedDays / stock.rate
  let low = 0
  let high = available
  while (low < high) {
    const pivot = low + Math.floor((high - low) / 2)
    if (predictiveCountCdf(pivot, stock.shape, stock.rate, stock.elapsedDays) >= .5) high = pivot
    else low = pivot + 1
  }
  const medianUnits = available - low
  const expectedRemaining = Array.from({ length: Math.min(available, 2000) }, (_, index) => index + 1)
  const usualUnits = available <= 2000 ? Math.round(sum(expectedRemaining.map(minimum => countStockProbability(stock, minimum)))) :
    Math.max(0, Math.round(available - expectedConsumed))
  const runoutAt = (target: number) => {
    for (let day = 0; day <= horizonDays; day++) {
      if (1 - countStockProbability({ ...stock, elapsedDays: stock.elapsedDays + day }, 1) >= target) return day
    }
    return null
  }
  return { expectedConsumed, medianUnits, usualUnits, probability, runout: { low: runoutAt(.1), median: runoutAt(.5), high: runoutAt(.9) } }
}

export interface LevelParticle { level: number; dailyUse: number; weight: number }
export type LevelObservation = { kind: 'count'; level: number } | { kind: 'enough' | 'low' | 'out' }
export type LevelState = readonly LevelParticle[]

const validParticles = (particles: LevelState) => particles.length > 0 && particles.length <= 5000 &&
  particles.every(particle => Number.isFinite(particle.level + particle.dailyUse + particle.weight) &&
    particle.level >= 0 && particle.dailyUse > 0 && particle.weight >= 0)

export function startLevelParticles(level: number, dailyUse: number, seed: string, count = 400): LevelParticle[] {
  if (!Number.isFinite(level + dailyUse) || level < 0 || dailyUse <= 0 || !Number.isInteger(count) || count < 1 || count > 5000) {
    throw new RangeError('Invalid supply level')
  }
  const random = stream(seed, 'supplies')
  return Array.from({ length: count }, () => ({
    level: level * Math.exp(.18 * normal(random)),
    dailyUse: dailyUse * Math.exp(.3 * normal(random)), weight: 1 / count,
  }))
}

export function updateLevelParticles(input: {
  particles: LevelState; days: number; additions?: readonly { day: number; level: number }[];
  observation?: LevelObservation; lowAt: number; seed: string; shape?: number; recordedUseOnLastDay?: boolean
}): LevelParticle[] {
  if (!validParticles(input.particles) || !Number.isInteger(input.days) || input.days < 0 || input.days > 366 || !(input.lowAt > 0)) {
    throw new RangeError('Invalid supply history')
  }
  const random = stream(input.seed, 'level-update')
  const shape = input.shape ?? 4
  if (!Number.isFinite(shape) || shape <= 0) throw new RangeError('Invalid use distribution')
  const additions = new Map<number, number>()
  for (const add of input.additions ?? []) {
    if (!Number.isInteger(add.day) || add.day < 0 || add.day > input.days || !Number.isFinite(add.level) || add.level < 0) {
      throw new RangeError('Invalid addition')
    }
    additions.set(add.day, (additions.get(add.day) ?? 0) + add.level)
  }
  const epsilon = .05 * input.lowAt
  const observed = input.observation
  if (observed?.kind === 'count' && (!Number.isFinite(observed.level) || observed.level < 0)) throw new RangeError('Invalid observed level')
  const bounds = observed?.kind === 'count' ? [observed.level * .8, observed.level * 1.2]
    : observed?.kind === 'low' ? [epsilon, input.lowAt] : observed?.kind === 'enough' ? [input.lowAt, Infinity]
    : observed?.kind === 'out' ? [0, epsilon] : [0, Infinity]
  const logistic = (x: number) => 1 / (1 + Math.exp(-x))
  const particles = input.particles.map(particle => {
    let level = particle.level + (additions.get(0) ?? 0)
    let dailyUse = particle.dailyUse
    for (let day = 1; day <= input.days; day++) {
      dailyUse *= Math.exp(.03 * normal(random))
      const consumed = input.recordedUseOnLastDay && day === input.days ? 0 : gamma(shape, dailyUse / shape, random)
      level = Math.max(0, level + (additions.get(day) ?? 0) - consumed)
    }
    return { level, dailyUse, weight: particle.weight * (observed ?
      Math.max(1e-12, logistic((level - bounds[0]) / epsilon) * logistic((bounds[1] - level) / epsilon)) : 1) }
  })
  const total = sum(particles.map(particle => particle.weight))
  for (const particle of particles) particle.weight = total ? particle.weight / total : 1 / particles.length
  const ess = 1 / sum(particles.map(particle => particle.weight ** 2))
  if (ess >= particles.length / 2) return particles
  const logMean = sum(particles.map(particle => particle.weight * Math.log(particle.dailyUse)))
  const logVariance = sum(particles.map(particle => particle.weight * (Math.log(particle.dailyUse) - logMean) ** 2))
  const retain = .98
  let index = 0
  let cumulative = particles[0].weight
  const start = random()
  return particles.map((_, i) => {
    const cutoff = (i + start) / particles.length
    while (cutoff > cumulative && index < particles.length - 1) cumulative += particles[++index].weight
    const picked = particles[index]
    return {
      level: picked.level, weight: 1 / particles.length,
      dailyUse: Math.exp(retain * Math.log(picked.dailyUse) + (1 - retain) * logMean + Math.sqrt((1 - retain ** 2) * logVariance) * normal(random)),
    }
  })
}

export function levelRunout(particles: LevelState, seed: string, horizon = 90) {
  if (!validParticles(particles) || !Number.isInteger(horizon) || horizon < 0 || horizon > 366) return null
  const samples = particles.map((particle, i) => {
    const random = stream(seed, 'runout', i)
    let level = particle.level
    let dailyUse = particle.dailyUse
    let days = 0
    while (level > 0 && days <= horizon) {
      dailyUse *= Math.exp(.03 * normal(random))
      level -= gamma(4, dailyUse / 4, random)
      days++
    }
    return { days, weight: particle.weight }
  }).sort((a, b) => a.days - b.days)
  const percentile = (p: number) => {
    let covered = 0
    for (const sample of samples) {
      covered += sample.weight
      if (covered >= p) return sample.days <= horizon ? sample.days : null
    }
    return null
  }
  return { low: percentile(.1), median: percentile(.5), high: percentile(.9), beyondHorizon: sum(samples.filter(row => row.days > horizon).map(row => row.weight)) }
}

export function rankShopping<T extends { outBeforeTripProbability: number; importance: 'essential' | 'important' | 'optional'; autoList?: boolean }>(items: readonly T[]) {
  const weights = { essential: 1, important: .6, optional: .3 }
  return items.map(item => {
    const priority = clamp(item.outBeforeTripProbability) * weights[item.importance]
    return { item, priority, autoAdd: Boolean(item.autoList && priority >= .5) }
  }).sort((a, b) => b.priority - a.priority)
}

export function comparePacks(demandSamples: readonly number[], options: readonly { quantity: number; priceMinor: number }[]) {
  if (!demandSamples.length || demandSamples.some(value => !Number.isFinite(value) || value < 0)) return []
  return options.filter(option => Number.isFinite(option.quantity) && option.quantity > 0 && positiveMoney(option.priceMinor)).map(option => {
    const expectedUsed = sum(demandSamples.map(sample => Math.min(option.quantity, sample))) / demandSamples.length
    const expectedWaste = option.quantity - expectedUsed
    return { ...option, expectedUsed, expectedWaste,
      costPerUsedUnitMinor: expectedUsed > 0 ? option.priceMinor / expectedUsed : null,
      estimatedWastedMinor: option.priceMinor * expectedWaste / option.quantity,
    }
  }).sort((a, b) => (a.costPerUsedUnitMinor ?? Infinity) - (b.costPerUsedUnitMinor ?? Infinity))
}

export function newsvendorQuantity(demand: readonly number[], shortCost: number, wasteCost: number): number | null {
  return shortCost + wasteCost > 0 && shortCost >= 0 && wasteCost >= 0 ? quantile(demand, shortCost / (shortCost + wasteCost)) : null
}

export function medianLevel(particles: LevelState): number {
  return levelQuantile(particles, .5)
}

export function levelQuantile(particles: LevelState, probability: number): number {
  const sorted = [...particles].sort((a, b) => a.level - b.level)
  let covered = 0
  for (const particle of sorted) {
    covered += particle.weight
    if (covered >= probability) return particle.level
  }
  return median(sorted.map(particle => particle.level))
}
