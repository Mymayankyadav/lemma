// The two-dimensional geometry used by PDF.js on workers without Canvas.
export type Point = readonly [number, number]
export type Transform = Pick<PdfMatrix, 'a' | 'b' | 'c' | 'd' | 'e' | 'f'>

export class PdfMatrix {
  a = 1
  b = 0
  c = 0
  d = 1
  e = 0
  f = 0

  constructor(values?: ArrayLike<number>) {
    if (values) [this.a, this.b, this.c, this.d, this.e, this.f] = Array.from(values)
  }

  values(): [number, number, number, number, number, number] {
    return [this.a, this.b, this.c, this.d, this.e, this.f]
  }

  copy() {
    return new PdfMatrix(this.values())
  }

  multiplySelf({ a, b, c, d, e, f }: Transform) {
    const [u, v, x, y, i, j] = this.values()
    ;[this.a, this.b, this.c, this.d, this.e, this.f] = [
      u * a + x * b,
      v * a + y * b,
      u * c + x * d,
      v * c + y * d,
      u * e + x * f + i,
      v * e + y * f + j,
    ]
    return this
  }

  preMultiplySelf(other: Transform) {
    const product = new PdfMatrix([other.a, other.b, other.c, other.d, other.e, other.f]).multiplySelf(this)
    ;[this.a, this.b, this.c, this.d, this.e, this.f] = product.values()
    return this
  }

  translate(x: number, y: number) {
    return this.copy().multiplySelf(new PdfMatrix([1, 0, 0, 1, x, y]))
  }
  scale(x: number, y = x) {
    return this.copy().multiplySelf(new PdfMatrix([x, 0, 0, y, 0, 0]))
  }

  invertSelf() {
    const [a, b, c, d, e, f] = this.values(),
      det = a * d - b * c
    ;[this.a, this.b, this.c, this.d, this.e, this.f] = [
      d / det,
      -b / det,
      -c / det,
      a / det,
      (c * f - d * e) / det,
      (b * e - a * f) / det,
    ]
    return this
  }
}

export const transformPoint = ({ a, b, c, d, e, f }: Transform, x: number, y: number): Point => [
  a * x + c * y + e,
  b * x + d * y + f,
]

export function pointBounds(points: readonly Point[]): [number, number, number, number] {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  for (const [x, y] of points) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  return [left, top, right, bottom]
}

const MAX_PATH_COMMANDS = 50_000
const MAX_PATH_POINTS = 100_000

type PathCommand = { kind: 'move' | 'line' | 'cubic' | 'quadratic' | 'close'; points: Point[] }
type Contour = { points: Point[]; closed: boolean }

export class PdfPath {
  private commands: PathCommand[] = []

  private push(command: PathCommand) {
    if (this.commands.length >= MAX_PATH_COMMANDS) throw Error('PDF path is too complex.')
    this.commands.push(command)
  }

  moveTo(x: number, y: number) {
    this.push({ kind: 'move', points: [[x, y]] })
  }
  lineTo(x: number, y: number) {
    this.push({ kind: 'line', points: [[x, y]] })
  }
  bezierCurveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number) {
    this.push({
      kind: 'cubic',
      points: [
        [x1, y1],
        [x2, y2],
        [x, y],
      ],
    })
  }
  quadraticCurveTo(x1: number, y1: number, x: number, y: number) {
    this.push({
      kind: 'quadratic',
      points: [
        [x1, y1],
        [x, y],
      ],
    })
  }
  closePath() {
    this.push({ kind: 'close', points: [] })
  }
  rect(x: number, y: number, width: number, height: number) {
    this.moveTo(x, y)
    this.lineTo(x + width, y)
    this.lineTo(x + width, y + height)
    this.lineTo(x, y + height)
    this.closePath()
  }
  addPath(path: PdfPath, matrix: Transform = new PdfMatrix()) {
    if (!(path instanceof PdfPath) || path === this) throw Error('Unsupported PDF path.')
    for (const { kind, points } of path.commands)
      this.push({ kind, points: points.map(([x, y]) => transformPoint(matrix, x, y)) })
  }

  contours(matrix: Transform, scale = 1): Contour[] {
    const output: Contour[] = []
    let contour: Contour | undefined
    let last: Point | undefined
    let count = 0
    for (const { kind, points } of this.commands) {
      if (kind === 'close') {
        if (contour) {
          contour.closed = true
          last = contour.points[0]
          contour = undefined
        }
        continue
      }
      const transformed = points.map(([x, y]) => transformPoint(matrix, x, y))
      if (transformed.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y)))
        throw Error('Invalid PDF coordinates.')
      const end = transformed[transformed.length - 1]
      if (kind === 'move' || !last) {
        contour = { points: [kind === 'move' ? end : transformed[0]], closed: false }
        output.push(contour)
        last = contour.points[0]
        if (kind === 'move') continue
      } else if (!contour) {
        contour = { points: [last], closed: false }
        output.push(contour)
      }
      if (kind === 'line') {
        contour.points.push(end)
        count++
      } else {
        const control = transformed.slice(0, -1)
        const distance =
          control.reduce((length, point, i) => {
            const previous = i ? control[i - 1] : last!
            return length + Math.hypot(point[0] - previous[0], point[1] - previous[1])
          }, 0) + Math.hypot(end[0] - control.at(-1)![0], end[1] - control.at(-1)![1])
        const steps = Math.max(3, Math.min(32, Math.ceil(Math.sqrt(distance * scale) * 2)))
        const start = last
        for (let i = 1; i <= steps; i++) {
          const t = i / steps,
            s = 1 - t
          const [a, b] = control
          contour.points.push(
            kind === 'cubic'
              ? [
                  s ** 3 * start[0] + 3 * s * s * t * a[0] + 3 * s * t * t * b[0] + t ** 3 * end[0],
                  s ** 3 * start[1] + 3 * s * s * t * a[1] + 3 * s * t * t * b[1] + t ** 3 * end[1],
                ]
              : [
                  s * s * start[0] + 2 * s * t * a[0] + t * t * end[0],
                  s * s * start[1] + 2 * s * t * a[1] + t * t * end[1],
                ],
          )
        }
        count += steps
      }
      if (count > MAX_PATH_POINTS) throw Error('PDF curve is too complex.')
      last = end
    }
    return output
  }
}

type Edge = { x: number; slope: number; end: number; winding: number }
export type PaintSpan = (row: number, left: number, right: number, coverage: number) => void

/** Rasterize nonzero or even-odd subpaths into spans of equal pixel coverage. */
export function scanPath(
  contours: readonly (readonly Point[])[],
  width: number,
  height: number,
  evenOdd: boolean,
  span: PaintSpan,
  step: (cost: number) => void,
  antialias: boolean,
) {
  const samples = antialias ? 4 : 1
  const rows = new Map<number, Edge[]>()
  let first = height * samples,
    last = 0
  for (const points of contours) {
    step(points.length)
    if (points.length < 3) continue
    let previous = points[points.length - 1]
    for (const next of points) {
      if (previous[1] !== next[1]) {
        const down = previous[1] < next[1],
          a = down ? previous : next,
          b = down ? next : previous
        const start = Math.max(0, Math.ceil(a[1] * samples - 0.5)),
          end = Math.min(height * samples, Math.ceil(b[1] * samples - 0.5))
        if (start < end) {
          const slope = (b[0] - a[0]) / (b[1] - a[1])
          const edge = {
            x: a[0] + ((start + 0.5) / samples - a[1]) * slope,
            slope: slope / samples,
            end,
            winding: down ? 1 : -1,
          }
          const bucket = rows.get(start)
          if (bucket) bucket.push(edge)
          else rows.set(start, [edge])
          first = Math.min(first, start)
          last = Math.max(last, end)
        }
      }
      previous = next
    }
  }
  if (first >= last) return

  // Add horizontal overlap at each subrow, then composite each pixel once.
  // A difference array records a span with just two updates, regardless of width.
  const changes = antialias ? new Float32Array(width + 1) : null
  let changedFrom = width
  let changedTo = 0
  const addCoverage = (left: number, right: number, amount: number) => {
    if (!changes || left >= right) return
    changes[left] += amount / samples
    changes[right] -= amount / samples
  }

  let active: Edge[] = []
  for (let subrow = first; subrow < last; subrow++) {
    const row = Math.floor(subrow / samples)
    active = active.filter((edge) => edge.end > subrow)
    const entering = rows.get(subrow)
    if (entering) for (const edge of entering) active.push(edge)
    step(active.length)
    active.sort((a, b) => a.x - b.x)
    let balance = 0,
      left = 0
    for (const edge of active) {
      const x = Math.max(0, Math.min(width, changes ? edge.x : Math.ceil(edge.x - 0.5)))
      if ((evenOdd ? balance % 2 !== 0 : balance !== 0) && left < x) {
        if (changes) {
          const firstCol = Math.floor(left)
          const lastCol = Math.ceil(x) - 1
          changedFrom = Math.min(changedFrom, firstCol)
          changedTo = Math.max(changedTo, lastCol + 1)
          if (firstCol === lastCol) addCoverage(firstCol, firstCol + 1, x - left)
          else {
            addCoverage(firstCol, firstCol + 1, firstCol + 1 - left)
            addCoverage(firstCol + 1, lastCol, 1)
            addCoverage(lastCol, lastCol + 1, x - lastCol)
          }
        } else span(row, left, x, 1)
      }
      balance += edge.winding
      left = x
      edge.x += edge.slope
    }
    if (changes && changedFrom < changedTo && ((subrow + 1) % samples === 0 || subrow + 1 === last)) {
      step(changedTo - changedFrom)
      let start = changedFrom
      let amount = 0
      let coverage = 0
      for (let col = changedFrom; col <= changedTo; col++) {
        amount += changes[col]
        changes[col] = 0
        const next = col === changedTo ? 0 : Math.round(Math.min(1, Math.max(0, amount)) * 255)
        if (next !== coverage) {
          if (coverage) span(row, start, col, coverage / 255)
          start = col
          coverage = next
        }
      }
      changedFrom = width
      changedTo = 0
    }
  }
}

export const pdfRectangle = (matrix: Transform, x: number, y: number, w: number, h: number): Point[] => [
  transformPoint(matrix, x, y),
  transformPoint(matrix, x + w, y),
  transformPoint(matrix, x + w, y + h),
  transformPoint(matrix, x, y + h),
]
