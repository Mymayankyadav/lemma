import { clamp, DAY, hash, normalCdf, seeded, sigmoid } from '../adaptive/math.ts'

export { clamp, normalCdf, sigmoid }
export type Random = () => number

export const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)
export const average = (values: readonly number[]) => values.length ? sum(values) / values.length : 0
export const sortNumbers = (values: readonly number[]) => [...values].sort((a, b) => a - b)
export const sortedQuantile = (sorted: readonly number[], probability: number) =>
  sorted.length ? sorted[Math.max(0, Math.ceil(sorted.length * clamp(probability) - 1e-10) - 1)] : null
export const quantile = (values: readonly number[], probability: number) =>
  sortedQuantile(sortNumbers(values), probability)
export const median = (values: readonly number[]) => {
  const sorted = sortNumbers(values)
  const index = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[index] : sorted.length ? (sorted[index - 1] + sorted[index]) / 2 : 0
}
export const mad = (values: readonly number[]) => {
  const center = median(values)
  return median(values.map(value => Math.abs(value - center)))
}
export const variance = (values: readonly number[]) => {
  const mean = average(values)
  return values.length > 1 ? sum(values.map(value => (value - mean) ** 2)) / (values.length - 1) : 0
}
export const moneyInt = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value)
export function moneyRound(value: number): number {
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) throw new RangeError('Amount exceeds safe integer range')
  const absolute = Math.abs(value)
  const lower = Math.floor(absolute)
  const fraction = absolute - lower
  const rounded = fraction > .5 || (fraction === .5 && lower % 2 === 1) ? lower + 1 : lower
  return rounded === 0 ? 0 : Math.sign(value) * rounded
}

export function moneyAdd(...amounts: number[]): number {
  if (amounts.some(amount => !moneyInt(amount))) throw new RangeError('Amount is outside the safe integer range')
  const total = amounts.reduce((value, amount) => value + BigInt(amount), 0n)
  if (total > BigInt(Number.MAX_SAFE_INTEGER) || total < -BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Total exceeds safe integer range')
  return Number(total)
}
export const positiveMoney = (value: unknown): value is number => moneyInt(value) && value > 0
export const stream = (...parts: (string | number)[]): Random => seeded(hash(JSON.stringify(parts)))
export const seedFor = (...parts: (string | number)[]): number => hash(JSON.stringify(parts))

export function dayNumber(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN
  const time = Date.parse(date)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date ? time / DAY : NaN
}

export function addDays(date: string, days: number): string {
  return new Date((dayNumber(date) + days) * DAY).toISOString().slice(0, 10)
}

export const weekday = (date: string) => (dayNumber(date) + 4) % 7

export function isBusinessDay(date: string, holidays?: ReadonlySet<string>): boolean {
  const day = (weekday(date) + 7) % 7
  return day > 0 && day < 6 && !holidays?.has(date)
}

export function addBusinessDays(date: string, days: number): string {
  const step = Math.sign(days)
  let remaining = Math.abs(days)
  while (remaining > 0) {
    date = addDays(date, step)
    if (isBusinessDay(date)) remaining--
  }
  return date
}

export function cleanText(value: string, maxLength = 240): string {
  return value.normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength)
}

export function normal(random: Random): number {
  return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
}

/** Gamma parameterised by shape and scale. */
export function gamma(shape: number, scale: number, random: Random): number {
  if (!(shape > 0 && scale > 0) || !Number.isFinite(shape + scale)) return 0
  if (shape < 1) return gamma(shape + 1, scale, random) * (1 - random()) ** (1 / shape)
  const d = shape - 1 / 3
  const c = 1 / Math.sqrt(9 * d)
  while (true) {
    const x = normal(random)
    const v = (1 + c * x) ** 3
    if (v <= 0) continue
    const u = random()
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x ** 2 + d * (1 - v + Math.log(v))) return d * v * scale
  }
}

export function poisson(rate: number, random: Random): number {
  if (!Number.isFinite(rate) || rate <= 0) return 0
  // Independent Poisson increments sum exactly. Each small-rate loop stays numerically stable.
  const chunks = Math.ceil(rate / 24)
  const stop = Math.exp(-rate / chunks)
  let count = 0
  for (let part = 0; part < chunks; part++) {
    let product = 1
    while ((product *= random()) > stop) count++
  }
  return count
}

export function beta(alpha: number, betaShape: number, random: Random): number {
  const left = gamma(alpha, 1, random)
  const right = gamma(betaShape, 1, random)
  return left + right > 0 ? left / (left + right) : 0.5
}

export function studentT(df: number, random: Random): number {
  return normal(random) / Math.sqrt(gamma(df / 2, 2, random) / df)
}

export function pickWeighted<T>(values: readonly { value: T; weight: number }[], draw: number): T | undefined {
  let cutoff = draw * sum(values.map(value => Math.max(0, value.weight)))
  let fallback: T | undefined
  for (const item of values) {
    if (item.weight <= 0) continue
    if (cutoff < item.weight) return item.value
    cutoff -= item.weight
    fallback = item.value
  }
  return fallback
}

export interface NormalInverseGamma { mean: number; weight: number; shape: number; scale: number }

export function updateNormalInverseGamma(prior: NormalInverseGamma, values: readonly number[]): NormalInverseGamma {
  if (!values.length) return prior
  const sampleMean = average(values)
  const weight = prior.weight + values.length
  return {
    mean: (prior.mean * prior.weight + sampleMean * values.length) / weight,
    weight,
    shape: prior.shape + values.length / 2,
    scale: prior.scale + variance(values) * (values.length - 1) / 2 +
      prior.weight * values.length * (sampleMean - prior.mean) ** 2 / (2 * weight),
  }
}

export function drawLogAmount(model: NormalInverseGamma, random: Random): number {
  const scale = Math.sqrt(model.scale * (model.weight + 1) / (model.shape * model.weight))
  return Math.exp(model.mean + scale * studentT(2 * model.shape, random))
}

export function stationaryBootstrap(length: number, sampleSize: number, blockLength: number, random: Random): number[] {
  if (length < 1 || sampleSize < 0 || blockLength < 1) return []
  let index = Math.floor(random() * length)
  return Array.from({ length: sampleSize }, (_, i) => {
    if (i && random() < 1 / blockLength) index = Math.floor(random() * length)
    else if (i) index = (index + 1) % length
    return index
  })
}

const logGammaCoefficients = [676.5203681218851,-1259.1392167224028,771.3234287776531,-176.6150291621406,12.5073432786869,-.1385710952657,9.984369578019572e-6,1.5056327351493116e-7]
export function logGamma(value: number): number {
  if (value < .5) return Math.log(Math.PI) - Math.log(Math.sin(Math.PI * value)) - logGamma(1 - value)
  const shifted = value - 1
  const denominator = shifted + logGammaCoefficients.length - .5
  const sum = logGammaCoefficients.reduce((total, coefficient, index) => total + coefficient / (shifted + index + 1), .9999999999998099)
  return .5 * Math.log(2 * Math.PI) + (shifted + .5) * Math.log(denominator) - denominator + Math.log(sum)
}
