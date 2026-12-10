export type Coordinate = { readonly x: number; readonly y: number }
export type Range = { readonly min: number; readonly max: number }
export type Bounds = { readonly x: Range; readonly y: Range }

export type SampledCurve = Range & {
  readonly points: readonly (Coordinate | null)[]
  /** Indices whose incoming segment crosses an undefined value between samples. */
  readonly breaks?: ReadonlySet<number>
}

export const clamp = (value: number, { min, max }: Range) => Math.min(max, Math.max(min, value))
export const width = ({ min, max }: Range) => max - min
export const atFraction = (range: Range, fraction: number) =>
  fraction === 1 ? range.max : range.min + fraction * width(range)

export function sampleCurve(range: Range, samples: number, at: (t: number) => Coordinate | null, bounds?: Bounds): SampledCurve {
  if (!Number.isInteger(samples) || samples < 2 || samples > 2000) throw new RangeError('Expected 2–2000 samples')
  const points = Array.from({ length: samples }, (_, index) => at(atFraction(range, index / (samples - 1))))
  const breaks = new Set<number>()
  const spans = (a: number, b: number, limits: Range) =>
    (a < limits.min && b > limits.max) || (b < limits.min && a > limits.max)
  if (bounds) for (let index = 1; index < samples; index++) {
    const a = points[index - 1]
    const b = points[index]
    // A large jump can be a steep continuous line. Probe it before drawing across the viewport.
    if (a && b && (spans(a.x, b.x, bounds.x) || spans(a.y, b.y, bounds.y)) &&
        at(atFraction(range, (index - 0.5) / (samples - 1))) === null) breaks.add(index)
  }
  return { ...range, points, breaks }
}

export function interpolate(a: Coordinate, b: Coordinate, fraction: number): Coordinate {
  return { x: a.x * (1 - fraction) + b.x * fraction, y: a.y * (1 - fraction) + b.y * fraction }
}

function sampleIndex(curve: SampledCurve, t: number) {
  const index = ((clamp(t, curve) - curve.min) / width(curve)) * (curve.points.length - 1)
  const nearest = Math.round(index)
  return Math.abs(index - nearest) < 1e-10 ? nearest : index
}

function atIndex(curve: SampledCurve, index: number): Coordinate | null {
  const previous = Math.floor(index)
  const a = curve.points[previous]
  if (index === previous) return a
  if (curve.breaks?.has(previous + 1)) return null
  const b = curve.points[previous + 1]
  return a && b ? interpolate(a, b, index - previous) : null
}

export function curvePoint(curve: SampledCurve, t: number): Coordinate | null {
  return atIndex(curve, sampleIndex(curve, t))
}

export function stepAlongCurve(curve: SampledCurve, t: number, direction: number, range: Range): number | null {
  const target = clamp(t, range)
  if (curvePoint(curve, target)) return target
  const index = sampleIndex(curve, target)
  const forward = direction > 0
  for (let n = forward ? Math.ceil(index) : Math.floor(index); n >= 0 && n < curve.points.length; n += forward ? 1 : -1) {
    const value = atFraction(curve, n / (curve.points.length - 1))
    if (value < range.min || value > range.max) break
    if (curve.points[n]) return value
  }
  return null
}

export function closestDefinedParameter(curve: SampledCurve, t: number, range: Range): number | null {
  const target = clamp(t, range)
  if (curvePoint(curve, target)) return target
  const before = stepAlongCurve(curve, target, -1, range)
  const after = stepAlongCurve(curve, target, 1, range)
  if (before === null) return after
  if (after === null) return before
  return target - before <= after - target ? before : after
}

const distance = (a: Coordinate, b: Coordinate) => Math.hypot(a.x - b.x, a.y - b.y)

export function segmentFraction(a: Coordinate, b: Coordinate, target: Coordinate): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length = Math.hypot(dx, dy)
  if (length === 0) return 0
  const projection = ((target.x - a.x) / length) * (dx / length) + ((target.y - a.y) / length) * (dy / length)
  return Number.isNaN(projection) ? 0 : Math.min(1, Math.max(0, projection))
}

export function nearestCurveParameter(curve: SampledCurve, target: Coordinate, range: Range, previous?: number): number | null {
  const start = sampleIndex(curve, range.min)
  const end = sampleIndex(curve, range.max)
  let bestT: number | null = null
  let bestDistance = Infinity
  for (let index = Math.floor(start); index <= Math.floor(end); index++) {
    const a = curve.points[index]
    if (!a) continue
    const b = curve.breaks?.has(index + 1) ? null : curve.points[index + 1]
    if (!b && index < start) continue
    const u = b ? clamp(segmentFraction(a, b, target), {
      min: Math.max(0, start - index), max: Math.min(1, end - index),
    }) : 0
    const candidate = b ? interpolate(a, b, u) : a
    const candidateDistance = distance(candidate, target)
    const t = clamp(atFraction(curve, (index + u) / (curve.points.length - 1)), range)
    if (candidateDistance < bestDistance ||
        (candidateDistance === bestDistance && previous !== undefined && bestT !== null &&
          Math.abs(previous - t) < Math.abs(previous - bestT))) {
      bestDistance = candidateDistance
      bestT = t
    }
  }
  return bestT
}

/** Even-odd containment also gives a single fill and drag rule for concave regions. */
export function insideRegion(vertices: readonly Coordinate[], target: Coordinate): Coordinate {
  let inside = false
  let closest = vertices[0]
  let shortest = Infinity
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const a = vertices[j]
    const b = vertices[i]
    if ((a.y > target.y) !== (b.y > target.y) &&
        target.x < (b.x - a.x) * ((target.y - a.y) / (b.y - a.y)) + a.x) inside = !inside
    const candidate = interpolate(a, b, segmentFraction(a, b, target))
    const delta = distance(candidate, target)
    if (delta < shortest) {
      shortest = delta
      closest = candidate
    }
  }
  return inside ? target : closest
}

/** Signed turns along the sampled curve up to t, with a fractional end segment. */
export function winding(curve: SampledCurve, origin: Coordinate, upto: number): number {
  const end = sampleIndex(curve, upto)
  function angle(point: Coordinate | null) {
    if (!point) throw new RangeError('The curve is discontinuous')
    const dx = point.x - origin.x
    const dy = point.y - origin.y
    if (dx === 0 && dy === 0) throw new RangeError('The point lies on the curve')
    return Math.atan2(dy, dx)
  }

  let previous = angle(curve.points[0])
  let total = 0
  for (let index = 1; index <= Math.ceil(end); index++) {
    if (curve.breaks?.has(index)) throw new RangeError('The curve is discontinuous')
    const next = angle(index <= end ? curve.points[index] : atIndex(curve, end))
    let delta = next - previous
    if (delta > Math.PI) delta -= 2 * Math.PI
    if (delta < -Math.PI) delta += 2 * Math.PI
    if (Math.abs(Math.abs(delta) - Math.PI) < 1e-13) throw new RangeError('The point lies on the curve')
    total += delta
    previous = next
  }
  const turns = total / (2 * Math.PI)
  const nearest = Math.round(turns)
  return Math.abs(turns - nearest) < 1e-12 ? nearest || 0 : turns
}

/** One path per curve, with breaks at undefined samples and optional prefix tracing. */
export function curvePath(curve: SampledCurve, until = curve.max): string {
  const end = sampleIndex(curve, until)
  let path = ''
  let penDown = false
  for (let index = 0; index <= Math.ceil(end); index++) {
    if (curve.breaks?.has(index)) penDown = false
    const point = index <= end ? curve.points[index] : atIndex(curve, end)
    if (point) path += (penDown ? 'L' : 'M') + svgPoint(point)
    penDown = point !== null
  }
  return path
}

export const svgPoint = ({ x, y }: Coordinate) => x + ' ' + -y

function decimalParts(value: number) {
  const [mantissa, exponent = '0'] = String(value).split('e')
  const [whole, fraction = ''] = mantissa.split('.')
  return { units: BigInt(whole + fraction), exponent: Number(exponent) - fraction.length }
}

function decimalUnits(parts: ReturnType<typeof decimalParts>, exponent: number): bigint {
  return parts.units * 10n ** BigInt(parts.exponent - exponent)
}

function divideTicks(origin: number, step: number, value: number) {
  const start = decimalParts(origin)
  const interval = decimalParts(step)
  const target = decimalParts(value)
  const exponent = Math.min(start.exponent, interval.exponent, target.exponent)
  const delta = decimalUnits(target, exponent) - decimalUnits(start, exponent)
  const stride = decimalUnits(interval, exponent)
  return { whole: delta / stride, remainder: delta % stride, stride }
}

function nearestDecimalTickIndex(origin: number, step: number, value: number): bigint {
  const { whole, remainder, stride } = divideTicks(origin, step, value)
  // Match Math.round's tie direction while keeping large decimal indices exact.
  const twiceRemainder = 2n * remainder
  let nearest = whole
  if (twiceRemainder >= stride) nearest++
  if (twiceRemainder < -stride) nearest--
  // A tick can convert to a Number whose shortest decimal representation lies closer to its neighbour.
  const tick = tickValue(origin, step, nearest)
  if (tick === value) return nearest
  const adjacent = nearest + (tick < value ? 1n : -1n)
  return tickValue(origin, step, adjacent) === value ? adjacent : nearest
}

export function nearestTickIndex(origin: number, step: number, value: number): number {
  return Number.isFinite(value) ? Number(nearestDecimalTickIndex(origin, step, value)) : value
}

export function sliderTickCount(range: Range, step: number): number {
  const { min, max } = range
  const { whole, remainder, stride } = divideTicks(min, step, max)
  const index = Number(whole)
  if (remainder === 0n) return index
  if (Number.isSafeInteger(index)) {
    const tick = tickValue(min, step, index)
    if (max === tick || (10_000_000_000n * remainder < stride &&
        isAtTick(max, tick, index, { range, step, origin: min }))) return index
  }
  // A range ending between representable ticks gets a final shorter step.
  return Number(whole + 1n)
}

export function tickValue(origin: number, step: number, index: number | bigint): number {
  const start = decimalParts(origin)
  const interval = decimalParts(step)
  // Add and multiply in common decimal units before converting back to a number.
  const exponent = Math.min(start.exponent, interval.exponent)
  const base = decimalUnits(start, exponent)
  const stride = decimalUnits(interval, exponent)
  return Number(`${base + BigInt(index) * stride}e${exponent}`)
}

type TickGrid = { range: Range; step: number; origin?: number }

function isAtTick(value: number, tick: number, index: number | bigint, { range, step, origin = 0 }: TickGrid): boolean {
  if (value === tick) return true
  // An expression can reach the same tick through a different sequence of operations.
  // Limit the roundoff comparison to a tiny fraction of a step.
  const difference = Math.abs(value - tick)
  if (difference / step > 1e-9) return false
  // Wide ranges must still distinguish values stated to six decimal places.
  if (decimalParts(value).exponent >= -6 && decimalParts(tick).exponent >= -6) return false
  if (value === origin + Number(index) * step) return true
  const scale = Math.max(Math.abs(range.min), Math.abs(range.max), step)
  return difference / scale <= 2 * Number.EPSILON
}

export function nextTickIndex(index: number, tick: number, value: number, direction: number, grid: TickGrid): number {
  // If the value is off-grid, the nearest tick may already be in the pressed direction.
  return (tick - value) * direction > 0 && !isAtTick(value, tick, index, grid) ? index : index + direction
}

/** Find the next distinct Number without visiting every decimal tick that rounds to the same value. */
export function distinctTick(index: bigint, bound: bigint, value: number, at: (index: bigint) => number): bigint {
  if (at(index) !== value) return index
  const direction = index <= bound ? 1n : -1n
  let low = 0n
  let high = (bound - index) * direction
  while (low < high) {
    const middle = (low + high) / 2n
    if (at(index + middle * direction) === value) low = middle + 1n
    else high = middle
  }
  return index + low * direction
}

function snapIndexBounds(range: Range, step: number) {
  const first = nearestDecimalTickIndex(0, step, range.min)
  const last = nearestDecimalTickIndex(0, step, range.max)
  const firstTick = tickValue(0, step, first)
  const lastTick = tickValue(0, step, last)
  const grid = { range, step }
  const min = firstTick < range.min && !isAtTick(range.min, firstTick, first, grid) ? first + 1n : first
  const max = lastTick > range.max && !isAtTick(range.max, lastTick, last, grid) ? last - 1n : last
  if (min <= max) return { min, max }
}

const clampIndex = (index: bigint, { min, max }: { min: bigint; max: bigint }) =>
  index < min ? min : index > max ? max : index

export function snapToBounds(value: number, range: Range, step?: number) {
  const bounded = clamp(value, range)
  if (!step) return bounded
  const indices = snapIndexBounds(range, step)
  if (!indices) return bounded
  const index = nearestDecimalTickIndex(0, step, bounded)
  return clamp(tickValue(0, step, clampIndex(index, indices)), range)
}

export function stepPointAxis(value: number, direction: number, range: Range, snap?: number) {
  if (direction === 0) return value
  if (snap === undefined) return clamp(value + direction * (width(range) / 50), range)
  const indices = snapIndexBounds(range, snap)
  if (!indices) return clamp(value + direction * snap, range)
  const index = nearestDecimalTickIndex(0, snap, value)
  const tick = tickValue(0, snap, index)
  const next = (tick - value) * direction > 0 && !isAtTick(value, tick, index, { range, step: snap })
    ? index : index + BigInt(direction)
  const at = (index: bigint) => clamp(tickValue(0, snap, index), range)
  const distinct = distinctTick(clampIndex(next, indices), direction > 0 ? indices.max : indices.min, value, at)
  const snapped = at(distinct)
  // At an edge between grid lines, the nearest snap point may be behind the current point.
  return direction > 0 ? Math.max(value, snapped) : Math.min(value, snapped)
}
