export type Coordinate = { readonly x: number; readonly y: number }
export type Range = { readonly min: number; readonly max: number }
export type Bounds = { readonly x: Range; readonly y: Range }

export type SampledCurve = Range & {
  readonly points: readonly (Coordinate | null)[]
}

export const clamp = (value: number, { min, max }: Range) => Math.min(max, Math.max(min, value))
export const width = ({ min, max }: Range) => max - min
export const atFraction = (range: Range, fraction: number) =>
  fraction === 1 ? range.max : range.min + fraction * width(range)

export function sampleCurve(range: Range, samples: number, at: (t: number) => Coordinate | null): SampledCurve {
  if (!Number.isInteger(samples) || samples < 2 || samples > 2000) throw new RangeError('Expected 2–2000 samples')
  return { ...range, points: Array.from({ length: samples }, (_, index) => at(atFraction(range, index / (samples - 1)))) }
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
    const b = curve.points[index + 1]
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
    const point = index <= end ? curve.points[index] : atIndex(curve, end)
    if (point) path += (penDown ? 'L' : 'M') + svgPoint(point)
    penDown = point !== null
  }
  return path
}

export const svgPoint = ({ x, y }: Coordinate) => x + ' ' + -y

function roundedBoundaryIndex(index: number) {
  // A decimal edge such as 0.3 / 0.1 can fall just short of a grid point.
  const nearest = Math.round(index)
  const tolerance = Math.min(0.25, Math.abs(index) * Number.EPSILON)
  return Math.abs(index - nearest) <= tolerance ? nearest : index
}

export function snapToBounds(value: number, range: Range, step?: number) {
  const bounded = clamp(value, range)
  if (!step) return bounded
  const index = bounded / step
  const min = Math.ceil(roundedBoundaryIndex(range.min / step))
  const max = Math.floor(roundedBoundaryIndex(range.max / step))
  if (min > max || !Number.isFinite(index)) return bounded
  return clamp(clamp(Math.round(index), { min, max }) * step, range)
}

export function stepPointAxis(value: number, direction: number, range: Range, snap?: number) {
  if (direction === 0) return value
  if (snap === undefined) return clamp(value + direction * (width(range) / 50), range)
  const index = roundedBoundaryIndex(value / snap)
  const next = direction > 0 ? Math.floor(index) + 1 : Math.ceil(index) - 1
  const snapped = snapToBounds(Number.isFinite(next) ? next * snap : value, range, snap)
  // At an edge between grid lines, the nearest snap point may be behind the current point.
  return direction > 0 ? Math.max(value, snapped) : Math.min(value, snapped)
}
