import { PdfMatrix, PdfPath, pdfRectangle, pointBounds, scanPath, transformPoint } from './reader-pdf-path.ts'
import type { PaintSpan, Point, Transform } from './reader-pdf-path.ts'

// PDF.js interprets the PDF and supplies paths, glyphs and decoded images.
// The renderer below is its bounded 2-D drawing target on Supabase Edge.
type Color = readonly [number, number, number, number]
type Span = [left: number, right: number]
type Clip = Map<number, Span[]>
type PixelImage = { width: number; height: number; data: Uint8ClampedArray }
type Paint = string | PdfGradient | PdfPattern

const CLEAR: Color = [0, 0, 0, 0]
const MAX_PIXELS = 4_000_000
const MAX_WORK = 35_000_000
const MAX_ALLOCATED = 64 * 1024 * 1024
const MAX_CLIP_SPANS = 200_000
const MAX_STROKE_POINTS = 100_000

class PdfBudget {
  private work = 0
  private clipSpans = 0
  allocated = 0
  spend(amount: number) {
    this.work += amount
    if (this.work > MAX_WORK) throw Error('PDF page exceeds the rendering work limit.')
  }
  addClipSpan() {
    if (++this.clipSpans > MAX_CLIP_SPANS) throw Error('PDF page exceeds the clipping limit.')
  }
}

function positiveImageSize(width: number, height: number) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width * height > MAX_PIXELS
  ) {
    throw Error('PDF image exceeds the rendering size limit.')
  }
}

function color(css: string): Color {
  if (css === 'transparent') return CLEAR
  if (css === 'black') return [0, 0, 0, 255]
  if (css === 'white') return [255, 255, 255, 255]
  if (/^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(css)) {
    return [
      parseInt(css.slice(1, 3), 16),
      parseInt(css.slice(3, 5), 16),
      parseInt(css.slice(5, 7), 16),
      css.length === 9 ? parseInt(css.slice(7, 9), 16) : 255,
    ]
  }
  const rgb = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/i.exec(css)
  if (rgb)
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 255 : Number(rgb[4]) * 255]
  throw Error('Unsupported PDF paint color.')
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t

class PdfGradient {
  private stops: { at: number; color: Color }[] = []
  private inverse: PdfMatrix
  constructor(
    matrix: PdfMatrix,
    private start: Point,
    private end: Point,
    private radii?: Point,
  ) {
    this.inverse = matrix.copy().invertSelf()
  }

  addColorStop(at: number, value: string) {
    if (!Number.isFinite(at) || at < 0 || at > 1 || this.stops.length >= 1024) throw Error('Invalid PDF gradient.')
    this.stops.push({ at, color: color(value) })
    this.stops.sort((a, b) => a.at - b.at)
  }

  sample(x: number, y: number): Color {
    if (!this.stops.length) return CLEAR
    const point = transformPoint(this.inverse, x, y)
    const px = point[0] - this.start[0],
      py = point[1] - this.start[1]
    const dx = this.end[0] - this.start[0],
      dy = this.end[1] - this.start[1]
    const length = dx * dx + dy * dy
    let t = (px * dx + py * dy) / length
    if (this.radii) {
      const [r0, r1] = this.radii,
        dr = r1 - r0
      const a = length - dr * dr,
        b = -2 * (px * dx + py * dy + r0 * dr),
        c = px * px + py * py - r0 * r0
      if (Math.abs(a) < 1e-10) t = -c / b
      else {
        const discriminant = b * b - 4 * a * c
        if (discriminant < 0) return CLEAR
        const root = Math.sqrt(discriminant)
        const roots = [(-b - root) / (2 * a), (-b + root) / (2 * a)].filter((value) => r0 + value * dr >= 0)
        if (!roots.length) return CLEAR
        t = Math.max(...roots)
      }
    }
    if (!Number.isFinite(t)) return CLEAR
    let first = 0,
      last = this.stops.length
    while (first < last) {
      const middle = (first + last) >>> 1
      if (this.stops[middle].at < t) first = middle + 1
      else last = middle
    }
    if (first === this.stops.length) return this.stops[first - 1].color
    if (first === 0) return this.stops[0].color
    const a = this.stops[first - 1],
      b = this.stops[first]
    const f = (t - a.at) / (b.at - a.at)
    return [
      mix(a.color[0], b.color[0], f),
      mix(a.color[1], b.color[1], f),
      mix(a.color[2], b.color[2], f),
      mix(a.color[3], b.color[3], f),
    ]
  }
}

class PdfPattern {
  private matrix = new PdfMatrix()
  constructor(
    private image: PixelImage,
    private repeat: string,
  ) {}
  setTransform(matrix: Transform) {
    this.matrix = new PdfMatrix().multiplySelf(matrix)
  }

  painter(matrix: PdfMatrix): (x: number, y: number) => Color {
    const inverse = matrix.copy().multiplySelf(this.matrix).invertSelf()
    const { width, height, data } = this.image
    return (x, y) => {
      const point = transformPoint(inverse, x, y)
      let col = Math.floor(point[0]),
        row = Math.floor(point[1])
      if (this.repeat === 'repeat' || this.repeat === 'repeat-x') col = ((col % width) + width) % width
      if (this.repeat === 'repeat' || this.repeat === 'repeat-y') row = ((row % height) + height) % height
      return pixel(data, width, height, col, row)
    }
  }
}

function pixel(data: Uint8ClampedArray, width: number, height: number, x: number, y: number): Color {
  if (!(x >= 0 && y >= 0 && x < width && y < height)) return CLEAR
  const offset = (y * width + x) * 4
  return [data[offset], data[offset + 1], data[offset + 2], data[offset + 3]]
}

const alphaOperators: Record<string, (a: number, b: number) => [number, number]> = {
  'source-over': (a) => [1, 1 - a],
  'source-in': (_, b) => [b, 0],
  'source-out': (_, b) => [1 - b, 0],
  'source-atop': (a, b) => [b, 1 - a],
  'destination-over': (_, b) => [1 - b, 1],
  'destination-in': (a) => [0, a],
  'destination-out': (a) => [0, 1 - a],
  'destination-atop': (a, b) => [1 - b, a],
  copy: () => [1, 0],
  xor: (a, b) => [1 - b, 1 - a],
  lighter: () => [1, 1],
}
const blends: Partial<Record<string, (a: number, b: number) => number>> = {
  multiply: (a, b) => a * b,
  screen: (a, b) => a + b - a * b,
  darken: Math.min,
  lighten: Math.max,
  difference: (a, b) => Math.abs(a - b),
  exclusion: (a, b) => a + b - 2 * a * b,
  overlay: (a, b) => (b < 0.5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b)),
  'hard-light': (a, b) => (a < 0.5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b)),
  'color-dodge': (a, b) => (b === 0 ? 0 : Math.min(1, b / (1 - a))),
  'color-burn': (a, b) => (b === 1 ? 1 : 1 - Math.min(1, (1 - b) / a)),
  'soft-light': (a, b) =>
    a <= 0.5
      ? b - (1 - 2 * a) * b * (1 - b)
      : b + (2 * a - 1) * (b <= 0.25 ? ((16 * b - 12) * b + 4) * b - b : Math.sqrt(b) - b),
}

// PDF Hue takes hue from the source and saturation and luminosity from the backdrop.
// Scaling deviations from source luminosity applies SetSat and SetLum together.
function hueBlend(source: Color, data: Uint8ClampedArray, offset: number): readonly number[] {
  const [r, g, b] = source
  const lum = 0.3 * r + 0.59 * g + 0.11 * b
  const low = Math.min(r, g, b), high = Math.max(r, g, b)
  const dr = data[offset], dg = data[offset + 1], db = data[offset + 2]
  const backdropLum = 0.3 * dr + 0.59 * dg + 0.11 * db
  if (high === low) return [backdropLum, backdropLum, backdropLum]
  const saturation = Math.max(dr, dg, db) - Math.min(dr, dg, db)
  // Clip to the output gamut around the same luminosity.
  const scale = Math.min(saturation / (high - low), backdropLum / (lum - low), (255 - backdropLum) / (high - lum))
  return [backdropLum + (r - lum) * scale, backdropLum + (g - lum) * scale, backdropLum + (b - lum) * scale]
}

function composite(data: Uint8ClampedArray, offset: number, rgba: Color, opacity: number, op: string) {
  const src = (rgba[3] / 255) * opacity
  if (op === 'source-over') {
    if (src === 0) return
    if (src === 1) {
      data[offset] = rgba[0]
      data[offset + 1] = rgba[1]
      data[offset + 2] = rgba[2]
      data[offset + 3] = 255
      return
    }
  }
  const dst = data[offset + 3] / 255
  const mode = blends[op]
  const hue = op === 'hue' ? hueBlend(rgba, data, offset) : null
  const factors = mode || hue ? alphaOperators['source-over'] : alphaOperators[op]
  if (!factors) throw Error('Unsupported PDF blend mode.')
  const [f, g] = factors(src, dst),
    sa = src * f,
    da = dst * g,
    alpha = sa + da
  for (let i = 0; i < 3; i++) {
    const blended = hue ? hue[i] : mode ? 255 * mode(rgba[i] / 255, data[offset + i] / 255) : rgba[i]
    const channel = mix(rgba[i], blended, dst)
    data[offset + i] = alpha ? (channel * sa + data[offset + i] * da) / alpha : 0
  }
  data[offset + 3] = alpha * 255
}

export class PdfCanvas implements PixelImage {
  data: Uint8ClampedArray
  context: PdfContext
  constructor(
    public width: number,
    public height: number,
    budget: PdfBudget,
  ) {
    this.data = new Uint8ClampedArray(width * height * 4)
    this.context = new PdfContext(this, budget)
  }
  getContext(kind: string) {
    return kind === '2d' ? this.context : null
  }
}

function intersectSpans(a: Span[], b: Span[], budget: PdfBudget): Span[] {
  const matches: Span[] = []
  let i = 0,
    j = 0
  while (i < a.length && j < b.length) {
    const left = Math.max(a[i][0], b[j][0]),
      right = Math.min(a[i][1], b[j][1])
    if (left < right) {
      budget.addClipSpan()
      matches.push([left, right])
    }
    if (a[i][1] < b[j][1]) i++
    else j++
  }
  return matches
}

const initialState = () => ({
  fillStyle: '#000000' as Paint,
  strokeStyle: '#000000' as Paint,
  globalAlpha: 1,
  globalCompositeOperation: 'source-over',
  lineWidth: 1,
  lineCap: 'butt',
  lineJoin: 'miter',
  miterLimit: 10,
  lineDashOffset: 0,
  dash: [] as number[],
  font: '10px sans-serif',
  imageSmoothingEnabled: true,
  filter: 'none',
})

// Keep Canvas state snapshots shallow. Clips are immutable row spans and the
// current path is in canvas coordinates, so save/restore cannot move it.
class PdfContext {
  private matrix = new PdfMatrix()
  private clipping: Clip | null = null
  private stack: { matrix: PdfMatrix; clip: Clip | null; state: ReturnType<typeof initialState> }[] = []
  private path = new PdfPath()
  private state = initialState()

  constructor(
    readonly canvas: PdfCanvas,
    private budget: PdfBudget,
  ) {}
  get fillStyle() {
    return this.state.fillStyle
  }
  set fillStyle(value: Paint) {
    this.state.fillStyle = value
  }
  get strokeStyle() {
    return this.state.strokeStyle
  }
  set strokeStyle(value: Paint) {
    this.state.strokeStyle = value
  }
  get globalAlpha() {
    return this.state.globalAlpha
  }
  set globalAlpha(value: number) {
    this.state.globalAlpha = value
  }
  get globalCompositeOperation() {
    return this.state.globalCompositeOperation
  }
  set globalCompositeOperation(value: string) {
    this.state.globalCompositeOperation = value
  }
  get lineWidth() {
    return this.state.lineWidth
  }
  set lineWidth(value: number) {
    this.state.lineWidth = value
  }
  get lineCap() {
    return this.state.lineCap
  }
  set lineCap(value: string) {
    this.state.lineCap = value
  }
  get lineJoin() {
    return this.state.lineJoin
  }
  set lineJoin(value: string) {
    this.state.lineJoin = value
  }
  get miterLimit() {
    return this.state.miterLimit
  }
  set miterLimit(value: number) {
    this.state.miterLimit = value
  }
  get lineDashOffset() {
    return this.state.lineDashOffset
  }
  set lineDashOffset(value: number) {
    this.state.lineDashOffset = value
  }
  get imageSmoothingEnabled() {
    return this.state.imageSmoothingEnabled
  }
  set imageSmoothingEnabled(value: boolean) {
    this.state.imageSmoothingEnabled = value
  }
  get font() {
    return this.state.font
  }
  set font(value: string) {
    this.state.font = value
  }
  get filter() {
    return this.state.filter
  }
  set filter(value: string) {
    if (value !== 'none' && value !== '') throw Error('Unsupported PDF canvas filter.')
    this.state.filter = value
  }
  setLineDash(values: readonly number[]) {
    if (values.length > 4096) throw Error('PDF dash pattern exceeds the drawing limit.')
    this.state.dash = values.length % 2 ? [...values, ...values] : [...values]
  }
  getLineDash() {
    return [...this.state.dash]
  }

  getTransform() {
    return this.matrix.copy()
  }
  setTransform(matrix: Transform | number, b?: number, c?: number, d?: number, e?: number, f?: number) {
    this.matrix =
      typeof matrix === 'number'
        ? new PdfMatrix([matrix, b!, c!, d!, e!, f!])
        : new PdfMatrix().multiplySelf(matrix)
  }
  transform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.matrix.multiplySelf(new PdfMatrix([a, b, c, d, e, f]))
  }
  translate(x: number, y: number) {
    this.matrix = this.matrix.translate(x, y)
  }
  scale(x: number, y: number) {
    this.matrix = this.matrix.scale(x, y)
  }
  save() {
    if (this.stack.length >= 128) throw Error('PDF drawing state exceeds the nesting limit.')
    this.stack.push({ matrix: this.matrix.copy(), clip: this.clipping, state: { ...this.state } })
  }
  restore() {
    const top = this.stack.pop()
    if (top) {
      this.matrix = top.matrix
      this.clipping = top.clip
      this.state = top.state
    }
  }

  beginPath() {
    this.path = new PdfPath()
  }
  closePath() {
    this.path.closePath()
  }
  rect(x: number, y: number, w: number, h: number) {
    const [a, b, c, d] = pdfRectangle(this.matrix, x, y, w, h)
    this.path.moveTo(...a)
    this.path.lineTo(...b)
    this.path.lineTo(...c)
    this.path.lineTo(...d)
    this.path.closePath()
  }

  private points(path?: PdfPath): Point[][] {
    return (path ?? this.path).contours(path ? this.matrix : new PdfMatrix()).map((contour) => contour.points)
  }

  private spans(row: number, left: number, right: number, run: (first: number, last: number) => void) {
    if (left >= right) return
    if (!this.clipping) {
      run(left, right)
      return
    }
    for (const [start, end] of this.clipping.get(row) ?? []) {
      const first = Math.max(left, start),
        last = Math.min(right, end)
      if (first < last) run(first, last)
    }
  }

  private painter(style: Paint, forceCopy = false) {
    const { data, width } = this.canvas
    const operation = forceCopy ? 'copy' : this.state.globalCompositeOperation
    const opacity = forceCopy ? 1 : this.state.globalAlpha
    const solid = typeof style === 'string' ? color(style) : null
    const pattern = style instanceof PdfPattern ? style.painter(this.matrix) : null
    const paint = (x: number, y: number) =>
      solid ?? (pattern ? pattern(x, y) : (style as PdfGradient).sample(x, y))
    return (row: number, left: number, right: number, coverage: number) =>
      this.spans(row, left, right, (first, last) => {
        this.budget.spend(last - first)
        let offset = (row * width + first) * 4
        for (let x = first; x < last; x++, offset += 4)
          composite(data, offset, paint(x + 0.5, row + 0.5), opacity * coverage, operation)
      })
  }

  private scan(contours: Point[][], evenOdd: boolean, visit: PaintSpan, antialias = true) {
    scanPath(
      contours,
      this.canvas.width,
      this.canvas.height,
      evenOdd,
      visit,
      (count) => this.budget.spend(count),
      antialias,
    )
  }

  fill(path?: PdfPath | string, rule?: string) {
    this.scan(
      this.points(path instanceof PdfPath ? path : undefined),
      (rule ?? path) === 'evenodd',
      this.painter(this.fillStyle),
    )
  }
  fillRect(x: number, y: number, w: number, h: number) {
    this.scan([pdfRectangle(this.matrix, x, y, w, h)], false, this.painter(this.fillStyle))
  }
  clearRect(x: number, y: number, w: number, h: number) {
    this.scan([pdfRectangle(this.matrix, x, y, w, h)], false, this.painter('transparent', true), false)
  }
  clip(path?: PdfPath | string, rule?: string) {
    const clip: Clip = new Map()
    this.scan(
      this.points(path instanceof PdfPath ? path : undefined),
      (rule ?? path) === 'evenodd',
      (y, left, right) => {
        this.budget.addClipSpan()
        const spans = clip.get(y)
        if (spans) spans.push([left, right])
        else clip.set(y, [[left, right]])
      },
      false,
    )
    if (this.clipping) {
      for (const [row, spans] of clip) {
        const intersection = intersectSpans(this.clipping.get(row) ?? [], spans, this.budget)
        if (intersection.length) clip.set(row, intersection)
        else clip.delete(row)
      }
    }
    this.clipping = clip
  }

  stroke(path?: PdfPath) {
    const matrix = path ? this.matrix : new PdfMatrix()
    const scale = Math.max(Math.hypot(matrix.a, matrix.b), Math.hypot(matrix.c, matrix.d))
    const paths = (path ?? this.path).contours(new PdfMatrix(), scale)
    const outlines: Point[][] = []
    let outlinePoints = 0
    const half = this.state.lineWidth / 2
    const toCanvas = (points: Point[]) => {
      outlinePoints += points.length
      if (outlinePoints > MAX_STROKE_POINTS) throw Error('PDF outline exceeds the stroke limit.')
      outlines.push(points.map(([x, y]) => transformPoint(matrix, x, y)))
    }
    const disk = ([x, y]: Point) =>
      toCanvas(
        Array.from({ length: 12 }, (_, i) => {
          const angle = (-2 * Math.PI * i) / 12
          return [x + half * Math.cos(angle), y + half * Math.sin(angle)]
        }),
      )
    const segment = (a: Point, b: Point, ux: number, uy: number, capStart: boolean, capEnd: boolean) => {
      const padStart = capStart && this.state.lineCap === 'square' ? half : 0
      const padEnd = capEnd && this.state.lineCap === 'square' ? half : 0
      const ax = a[0] - ux * padStart,
        ay = a[1] - uy * padStart,
        bx = b[0] + ux * padEnd,
        by = b[1] + uy * padEnd
      const nx = -uy * half,
        ny = ux * half
      toCanvas([
        [ax + nx, ay + ny],
        [bx + nx, by + ny],
        [bx - nx, by - ny],
        [ax - nx, ay - ny],
      ])
      if (this.state.lineCap === 'round') {
        if (capStart) disk(a)
        if (capEnd) disk(b)
      }
    }
    const join = (b: Point, following: Point, ux: number, uy: number) => {
      const length = Math.hypot(following[0] - b[0], following[1] - b[1])
      if (!length) return
      const vx = (following[0] - b[0]) / length,
        vy = (following[1] - b[1]) / length
      const cross = ux * vy - uy * vx
      if (Math.abs(cross) < 1e-8) return
      if (this.state.lineJoin === 'round') {
        disk(b)
        return
      }
      const side = cross > 0 ? -half : half
      const p: Point = [b[0] - uy * side, b[1] + ux * side]
      const q: Point = [b[0] - vy * side, b[1] + vx * side]
      const step = ((q[0] - p[0]) * vy - (q[1] - p[1]) * vx) / cross
      const tip: Point = [p[0] + step * ux, p[1] + step * uy]
      const points =
        this.state.lineJoin === 'miter' && Math.hypot(tip[0] - b[0], tip[1] - b[1]) <= this.state.miterLimit * half
          ? [b, p, tip, q]
          : [b, p, q]
      toCanvas(cross > 0 ? points.reverse() : points)
    }
    const dash = this.state.dash,
      period = dash.reduce((a, b) => a + b, 0)
    if (dash.some((value) => !Number.isFinite(value) || value < 0)) throw Error('Invalid PDF dash pattern.')
    for (const { points, closed } of paths) {
      if (points.length < 2) continue
      const end = closed ? points.length : points.length - 1
      let phase = period ? ((this.state.lineDashOffset % period) + period) % period : 0
      let index = 0
      for (let i = 0; i < end; i++) {
        const a = points[i],
          b = points[(i + 1) % points.length]
        const length = Math.hypot(b[0] - a[0], b[1] - a[1])
        if (length === 0) continue
        const ux = (b[0] - a[0]) / length,
          uy = (b[1] - a[1]) / length
        if (!period) {
          segment(a, b, ux, uy, !closed && i === 0, !closed && i + 1 === end)
          if (closed || i + 1 !== end) join(b, points[(i + 2) % points.length], ux, uy)
          continue
        }
        let used = 0
        while (used < length) {
          this.budget.spend(1)
          const remaining = dash[index] - phase
          if (remaining <= 0) {
            if (dash[index] === 0 && phase === 0 && index % 2 === 0) {
              const point: Point = [a[0] + ux * used, a[1] + uy * used]
              if (this.state.lineCap === 'round') disk(point)
              else if (this.state.lineCap === 'square') segment(point, point, ux, uy, true, true)
            }
            phase -= dash[index]
            index = (index + 1) % dash.length
            continue
          }
          const stop = Math.min(used + remaining, length)
          if (stop <= used) throw Error('PDF dash pattern is too fine.')
          if (index % 2 === 0)
            segment([a[0] + ux * used, a[1] + uy * used], [a[0] + ux * stop, a[1] + uy * stop], ux, uy, true, true)
          phase += stop - used
          used = stop
        }
      }
    }
    this.scan(outlines, false, this.painter(this.strokeStyle))
  }

  createLinearGradient(x0: number, y0: number, x1: number, y1: number) {
    return new PdfGradient(this.matrix, [x0, y0], [x1, y1])
  }
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number) {
    return new PdfGradient(this.matrix, [x0, y0], [x1, y1], [r0, r1])
  }
  createPattern(image: PdfCanvas, repeat: string) {
    if (!(image instanceof PdfCanvas)) throw Error('Unsupported PDF pattern source.')
    this.budget.spend(image.width * image.height)
    return new PdfPattern({ width: image.width, height: image.height, data: image.data.slice() }, repeat)
  }

  createImageData(width: number, height: number): PixelImage {
    positiveImageSize(width, height)
    return { width, height, data: new Uint8ClampedArray(width * height * 4) }
  }
  getImageData(x: number, y: number, width: number, height: number): PixelImage {
    const image = this.createImageData(width, height)
    this.budget.spend(width * height)
    for (let row = 0; row < height; row++) {
      const src = y + row,
        left = Math.max(0, x),
        right = Math.min(this.canvas.width, x + width)
      if (src >= 0 && src < this.canvas.height && left < right) {
        const offset = src * this.canvas.width * 4
        image.data.set(
          this.canvas.data.subarray(offset + left * 4, offset + right * 4),
          (row * width + left - x) * 4,
        )
      }
    }
    return image
  }
  putImageData(image: PixelImage, x: number, y: number) {
    this.budget.spend(image.width * image.height)
    for (let row = 0; row < image.height; row++) {
      const dest = y + row,
        left = Math.max(0, x),
        right = Math.min(this.canvas.width, x + image.width)
      if (dest >= 0 && dest < this.canvas.height && left < right) {
        const offset = row * image.width * 4
        this.canvas.data.set(
          image.data.subarray(offset + (left - x) * 4, offset + (right - x) * 4),
          (dest * this.canvas.width + left) * 4,
        )
      }
    }
  }

  drawImage(source: PdfCanvas, ...args: number[]) {
    if (!(source instanceof PdfCanvas)) throw Error('Unsupported PDF bitmap.')
    const { width: sourceWidth, height: sourceHeight } = source
    const [sx, sy, sw, sh, x, y, w, h] =
      args.length === 8
        ? args
        : [0, 0, sourceWidth, sourceHeight, args[0], args[1], args[2] ?? sourceWidth, args[3] ?? sourceHeight]
    if (!sw || !sh || !w || !h) return
    const { data, width, height } = this.canvas
    const original = source === this.canvas ? source.data.slice() : source.data
    const quad = pdfRectangle(this.matrix, x, y, w, h)
    const [left, top, right, bottom] = pointBounds(quad)
    const inverse = this.matrix.copy().invertSelf()
    const operation = this.state.globalCompositeOperation,
      opacity = this.state.globalAlpha
    for (let row = Math.max(0, Math.floor(top)); row < Math.min(height, Math.ceil(bottom)); row++) {
      this.spans(row, Math.max(0, Math.floor(left)), Math.min(width, Math.ceil(right)), (first, last) => {
        this.budget.spend(last - first)
        for (let col = first; col < last; col++) {
          const [u, v] = transformPoint(inverse, col + 0.5, row + 0.5)
          const s = (u - x) / w,
            t = (v - y) / h
          if (s >= 0 && t >= 0 && s < 1 && t < 1) {
            const rgba = pixel(
              original,
              sourceWidth,
              sourceHeight,
              Math.floor(sx + s * sw),
              Math.floor(sy + t * sh),
            )
            composite(data, (row * width + col) * 4, rgba, opacity, operation)
          }
        }
      })
    }
  }

  fillText(): never {
    throw Error('PDF font outlines are unavailable.')
  }
  strokeText(): never {
    throw Error('PDF font outlines are unavailable.')
  }
  measureText(): never {
    throw Error('PDF font outlines are unavailable.')
  }
}

type CanvasEntry = { canvas: PdfCanvas; context: PdfContext }

export class PdfCanvasFactory {
  private budget = new PdfBudget()
  create(width: number, height: number): CanvasEntry {
    positiveImageSize(width, height)
    const size = width * height * 4
    if (size + this.budget.allocated > MAX_ALLOCATED) throw Error('PDF page exceeds the canvas memory limit.')
    this.budget.allocated += size
    const canvas = new PdfCanvas(width, height, this.budget)
    return { canvas, context: canvas.context }
  }
  reset(entry: CanvasEntry, width: number, height: number) {
    if (entry.canvas.width === width && entry.canvas.height === height) {
      entry.canvas.data.fill(0)
      entry.canvas.context = entry.context = new PdfContext(entry.canvas, this.budget)
      return
    }
    this.destroy(entry)
    Object.assign(entry, this.create(width, height))
  }
  destroy(entry: CanvasEntry) {
    this.budget.allocated -= entry.canvas.data.byteLength
    entry.canvas.data = new Uint8ClampedArray(0)
    entry.canvas.width = 0
    entry.canvas.height = 0
  }
}

export function installPdfGeometry() {
  // PDF.js constructs these globals when replaying its safe drawing operators.
  const runtime = globalThis as unknown as { DOMMatrix?: unknown; Path2D?: unknown }
  runtime.DOMMatrix ??= PdfMatrix
  runtime.Path2D ??= PdfPath
  if (runtime.Path2D !== PdfPath) throw Error('PDF worker has an incompatible path implementation.')
}
