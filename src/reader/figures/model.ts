import type {
  ReaderFigureChip, ReaderFigureColor, ReaderFigureDrag, ReaderFigureElement, ReaderFigureParameter,
  ReaderFigurePoint, ReaderFigurePosition, ReaderFigureReadout, ReaderFigureSpecV1,
} from '../../contracts'
import { im, re, real } from './complex'
import type { MathValue } from './complex'
import { compileExpression, isReservedName } from './expression'
import type { CompiledExpression } from './expression'
import {
  atFraction, clamp, closestDefinedParameter, curvePoint, distinctTick, insideRegion, interpolate, nearestCurveParameter, nearestTickIndex,
  nextTickIndex, sampleCurve, segmentFraction, sliderTickCount, snapToBounds, stepAlongCurve, stepPointAxis, tickValue, width, winding,
} from './geometry'
import type { Bounds, Coordinate, Range, SampledCurve } from './geometry'
import { decodeFigureSpec, FigureSpecError } from './schema'

type Values = ReadonlyMap<string, number>
type PointMove = Coordinate | number

export type FigureState = {
  readonly values: Values
  readonly moves: ReadonlyMap<string, PointMove>
}

export type Parameter = Range & {
  readonly id: string
  readonly label: string
  readonly step: number
  readonly initial: number
  readonly ticks: number
  readonly slider: boolean
}

type Control =
  | { kind: 'free'; bounds: Bounds; snap?: number; bind?: { x: Parameter; y: Parameter } }
  | { kind: 'curve'; curve: SampledCurve; limits: Range; at: number; parameter?: Parameter }
  | { kind: 'segment'; from: Coordinate; to: Coordinate; at: number }
  | { kind: 'region'; vertices: readonly Coordinate[] }

export type Geometry =
  | { kind: 'curve'; curve: SampledCurve; until: number }
  | { kind: 'point'; position: Coordinate; label: string; control?: Control }
  | { kind: 'segment' | 'vector'; from: Coordinate; to: Coordinate }
  | { kind: 'circle'; center: Coordinate; radius: number }
  | { kind: 'polygon' | 'region'; vertices: readonly Coordinate[] }
  | { kind: 'label'; position: Coordinate; text: string; tex: boolean }

type LocatedGeometry<K extends Geometry['kind']> = Geometry extends infer G
  ? G extends { kind: infer Kind } ? K extends Kind ? G : never : never
  : never

type Frame = FigureState & { geometry: Map<string, Geometry | null> }
type PositionResolver = (frame: Frame) => Coordinate | null
type Dependency = { id: string; field: string }
type PreparedElement = {
  id: string
  color: ReaderFigureColor
  dependencies: readonly Dependency[]
  resolve(frame: Frame): Geometry | null
}
type Readout = { spec: ReaderFigureReadout; expression: CompiledExpression }
type Chip = { label: string; values: Values }
type CurveSpec = Extract<ReaderFigureElement, { kind: 'function' | 'parametric' | 'complex' }>

export type PreparedFigure = {
  readonly spec: ReaderFigureSpecV1
  readonly bounds: Bounds
  readonly grid?: Coordinate
  readonly parameters: readonly Parameter[]
  readonly play?: { parameter: Parameter; duration: number }
  readonly chips: readonly Chip[]
  readonly readouts: readonly Readout[]
  readonly elements: readonly PreparedElement[]
  readonly evaluationOrder: readonly PreparedElement[]
}

const EMPTY = new Map<string, number>()
const isCurve = (element: ReaderFigureElement): element is CurveSpec =>
  element.kind === 'function' || element.kind === 'parametric' || element.kind === 'complex'

function checked<T>(field: string, action: () => T): T {
  try {
    return action()
  } catch (error) {
    if (error instanceof FigureSpecError) throw error
    if (error instanceof SyntaxError || error instanceof RangeError) throw new FigureSpecError(field, error.message)
    throw error
  }
}

function optionalValue<T>(action: () => T): T | null {
  try {
    return action()
  } catch (error) {
    if (error instanceof RangeError) return null
    throw error
  }
}

function constant(source: string, field: string) {
  return checked(field, () => real(compileExpression(source).evaluate(EMPTY)))
}

function positive(source: string, field: string) {
  const value = constant(source, field)
  if (value <= 0) throw new FigureSpecError(field, 'Expected a positive number')
  return value
}

function range(min: number, max: number, field: string): Range {
  if (max <= min || !Number.isFinite(max - min)) throw new FigureSpecError(field, 'Expected a finite range with max > min')
  return { min, max }
}

function inRange(value: number, limits: Range, field: string) {
  if (value < limits.min || value > limits.max) throw new FigureSpecError(field, 'Value is outside the parameter range')
  return value
}

function prepareParameter(spec: ReaderFigureParameter, field: string): Parameter {
  if (isReservedName(spec.id)) throw new FigureSpecError(field + '.id', 'Reserved name')
  const limits = range(constant(spec.min, field + '.min'), constant(spec.max, field + '.max'), field + '.max')
  const step = positive(spec.step, field + '.step')
  const initial = inRange(constant(spec.initial, field + '.initial'), limits, field + '.initial')
  const ticks = Math.max(1, sliderTickCount(limits, step))
  if (!Number.isSafeInteger(ticks)) throw new FigureSpecError(field + '.step', 'Step is too small for this range')
  return { ...limits, id: spec.id, label: spec.label, step, initial, ticks, slider: spec.slider ?? true }
}

export function sliderValue(parameter: Parameter, index: number) {
  return index >= parameter.ticks ? parameter.max : tickValue(parameter.min, parameter.step, index)
}

export function sliderIndex(parameter: Parameter, value: number) {
  const nearest = nearestTickIndex(parameter.min, parameter.step, value)
  const index = clamp(nearest, { min: 0, max: parameter.ticks - 1 })
  return parameter.max - value <= Math.abs(sliderValue(parameter, index) - value) ? parameter.ticks : index
}

export function stepSlider(parameter: Parameter, value: number, direction: number) {
  const index = sliderIndex(parameter, value)
  const next = nextTickIndex(index, sliderValue(parameter, index), value, direction, {
    range: parameter, step: parameter.step, origin: parameter.min,
  })
  const distinct = distinctTick(BigInt(clamp(next, { min: 0, max: parameter.ticks })),
    BigInt(direction > 0 ? parameter.ticks : 0), value, index => sliderValue(parameter, Number(index)))
  return sliderValue(parameter, Number(distinct))
}

function geometryAt<K extends Geometry['kind']>(frame: Frame, id: string, kind: K): LocatedGeometry<K> | undefined {
  const member = frame.geometry.get(id)
  return member?.kind === kind ? member as LocatedGeometry<K> : undefined
}

function orderElements(elements: readonly PreparedElement[]) {
  const lookup = new Map(elements.map(element => [element.id, element]))
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const ordered: PreparedElement[] = []
  function visit(element: PreparedElement) {
    if (visited.has(element.id)) return
    visiting.add(element.id)
    for (const { id, field } of element.dependencies) {
      if (visiting.has(id)) throw new FigureSpecError(field, 'Cyclic element reference')
      visit(lookup.get(id)!)
    }
    visiting.delete(element.id)
    visited.add(element.id)
    ordered.push(element)
  }
  for (const element of elements) visit(element)
  return ordered
}

function compileFigure(spec: ReaderFigureSpecV1): PreparedFigure {
  const box = spec.view_box
  const bounds = {
    x: range(constant(box.x_min, '$.view_box.x_min'), constant(box.x_max, '$.view_box.x_max'), '$.view_box.x_max'),
    y: range(constant(box.y_min, '$.view_box.y_min'), constant(box.y_max, '$.view_box.y_max'), '$.view_box.y_max'),
  }
  const grid = spec.grid && { x: positive(spec.grid.x_step, '$.grid.x_step'), y: positive(spec.grid.y_step, '$.grid.y_step') }
  const parameters = new Map<string, Parameter>()
  for (const [index, parameter] of (spec.parameters ?? []).entries()) {
    const field = '$.parameters[' + index + ']'
    if (parameters.has(parameter.id)) throw new FigureSpecError(field + '.id', 'Duplicate parameter')
    parameters.set(parameter.id, prepareParameter(parameter, field))
  }

  const names = new Set(parameters.keys())
  const sourceElements = new Map<string, ReaderFigureElement>()
  const curveDomains = new Map<string, Range>()
  for (const [index, element] of spec.elements.entries()) {
    const field = '$.elements[' + index + ']'
    if (sourceElements.has(element.id)) throw new FigureSpecError(field + '.id', 'Duplicate element')
    sourceElements.set(element.id, element)
    if (isCurve(element)) {
      const min = constant(element.domain.min, field + '.domain.min')
      const max = constant(element.domain.max, field + '.domain.max')
      curveDomains.set(element.id, range(min, max, field + '.domain.max'))
    }
  }

  function parameterAt(id: string, field: string) {
    const parameter = parameters.get(id)
    if (!parameter) throw new FigureSpecError(field, 'Unknown parameter ' + id)
    return parameter
  }

  function expectElement(id: string, field: string, kind: 'curve' | 'point' | 'segment' | 'region') {
    const member = sourceElements.get(id)
    const correct = member && (kind === 'curve' ? isCurve(member) :
      kind === 'region' ? member.kind === 'polygon' || member.kind === 'region' : member.kind === kind)
    if (!correct) throw new FigureSpecError(field, 'Expected a ' + kind + ' reference, got ' + id)
  }

  function expression(source: string, field: string, allowT = false) {
    return checked(field, () => compileExpression(source, { names, allowT }))
  }

  function prepareElement(element: ReaderFigureElement, index: number): PreparedElement {
    const base = '$.elements[' + index + ']'
    const dependencies: Dependency[] = []
    const prepared = { id: element.id, color: element.color ?? 'ink', dependencies } as const

    function reference(id: string, field: string, kind: 'curve' | 'point' | 'segment' | 'region') {
      expectElement(id, field, kind)
      dependencies.push({ id, field })
    }

    function position(spec: ReaderFigurePosition, field: string): PositionResolver {
      switch (spec.kind) {
        case 'xy': {
          const x = expression(spec.x, field + '.x')
          const y = expression(spec.y, field + '.y')
          return frame => ({ x: real(x.evaluate(frame.values)), y: real(y.evaluate(frame.values)) })
        }
        case 'point':
          reference(spec.point, field + '.point', 'point')
          return frame => geometryAt(frame, spec.point, 'point')?.position ?? null
        case 'on_curve': {
          reference(spec.curve, field + '.curve', 'curve')
          const at = expression(spec.at, field + '.at')
          return frame => {
            const member = geometryAt(frame, spec.curve, 'curve')
            return member ? curvePoint(member.curve, real(at.evaluate(frame.values))) : null
          }
        }
      }
    }

    function freeControl(drag: Extract<ReaderFigureDrag, { kind: 'free' }>, point: ReaderFigurePoint): Extract<Control, { kind: 'free' }> {
      const snap = drag.snap === undefined ? undefined : positive(drag.snap, base + '.drag.snap')
      if (!drag.bind) return { kind: 'free', bounds, snap }
      const x = parameterAt(drag.bind.x, base + '.drag.bind.x')
      const y = parameterAt(drag.bind.y, base + '.drag.bind.y')
      if (x === y || point.position.kind !== 'xy' || point.position.x.trim() !== x.id || point.position.y.trim() !== y.id) {
        throw new FigureSpecError(base + '.drag.bind', 'Bind two distinct parameters used as the point’s x and y')
      }
      const field = base + '.drag.bind'
      return {
        kind: 'free', snap, bind: { x, y },
        bounds: {
          x: range(Math.max(bounds.x.min, x.min), Math.min(bounds.x.max, x.max), field + '.x'),
          y: range(Math.max(bounds.y.min, y.min), Math.min(bounds.y.max, y.max), field + '.y'),
        },
      }
    }

    switch (element.kind) {
      case 'function':
      case 'parametric':
      case 'complex': {
        const domain = curveDomains.get(element.id)!
        const until = element.until === undefined ? undefined : expression(element.until, base + '.until')
        const z = element.kind === 'complex' ? expression(element.z, base + '.z', true) : undefined
        const x = element.kind === 'parametric' ? expression(element.x, base + '.x', true) : undefined
        const y = element.kind === 'complex' ? undefined : expression(element.y, base + '.y', true)
        const dependent = [...new Set([...(z?.parameters ?? []), ...(x?.parameters ?? []), ...(y?.parameters ?? [])])]
        let cache: { values: (number | undefined)[]; curve: SampledCurve } | undefined
        return { ...prepared, resolve({ values }) {
          if (!cache || dependent.some((name, n) => values.get(name) !== cache!.values[n])) {
            const curve = sampleCurve(domain, element.samples ?? 256, t => optionalValue(() => {
              if (z) {
                const value = z.evaluate(values, t)
                return { x: re(value), y: im(value) }
              }
              return { x: x ? real(x.evaluate(values, t)) : t, y: real(y!.evaluate(values, t)) }
            }), bounds)
            cache = { values: dependent.map(name => values.get(name)), curve }
          }
          const end = until ? clamp(real(until.evaluate(values)), domain) : domain.max
          return { kind: 'curve', curve: cache.curve, until: end }
        } }
      }
      case 'point': {
        const start = position(element.position, base + '.position')
        const { drag, label, id } = element
        if (!drag) return { ...prepared, resolve(frame) {
          const position = start(frame)
          return position ? { kind: 'point', position, label } : null
        } }
        if (drag.kind === 'free') {
          const control = freeControl(drag, element)
          return { ...prepared, resolve(frame) {
            const move = frame.moves.get(id)
            const position = typeof move === 'object' ? move : start(frame)
            return position ? {
              kind: 'point', label, control,
              position: { x: clamp(position.x, control.bounds.x), y: clamp(position.y, control.bounds.y) },
            } : null
          } }
        }

        reference(drag.target, base + '.drag.target', drag.kind)
        if (drag.kind === 'curve') {
          const bound = drag.parameter === undefined ? undefined : parameterAt(drag.parameter, base + '.drag.parameter')
          const original = element.position.kind === 'on_curve' && element.position.curve === drag.target
            ? expression(element.position.at, base + '.position.at')
            : undefined
          if (bound && (!original || element.position.kind !== 'on_curve' || element.position.at.trim() !== bound.id)) {
            throw new FigureSpecError(base + '.drag.parameter', 'Use this parameter as the point’s position on the drag curve')
          }
          const domain = curveDomains.get(drag.target)!
          const limits = bound
            ? { min: Math.max(domain.min, bound.min), max: Math.min(domain.max, bound.max) }
            : domain
          if (limits.max <= limits.min) {
            throw new FigureSpecError(base + '.drag.parameter', 'The parameter and the curve need an overlapping range')
          }
          return { ...prepared, resolve(frame) {
            const curve = geometryAt(frame, drag.target, 'curve')?.curve
            if (!curve) return null
            const move = frame.moves.get(id)
            let at: number | null = null
            if (typeof move === 'number') at = move
            else if (original) at = real(original.evaluate(frame.values))
            else {
              const initial = start(frame)
              if (initial) at = nearestCurveParameter(curve, initial, limits)
            }
            if (at === null) return null
            at = closestDefinedParameter(curve, at, limits)
            if (at === null) return null
            const position = curvePoint(curve, at)
            return position ? { kind: 'point', position, label, control: { kind: 'curve', at, curve, limits, parameter: bound } } : null
          } }
        }
        if (drag.kind === 'segment') {
          return { ...prepared, resolve(frame) {
            const line = geometryAt(frame, drag.target, 'segment')
            if (!line) return null
            const move = frame.moves.get(id)
            const initial = typeof move === 'number' ? null : start(frame)
            const at = typeof move === 'number' ? move : initial ? segmentFraction(line.from, line.to, initial) : null
            if (at === null) return null
            return {
              kind: 'point', label, position: interpolate(line.from, line.to, at),
              control: { kind: 'segment', from: line.from, to: line.to, at },
            }
          } }
        }
        return { ...prepared, resolve(frame) {
          const area = geometryAt(frame, drag.target, 'region') ?? geometryAt(frame, drag.target, 'polygon')
          const move = frame.moves.get(id)
          const initial = typeof move === 'object' ? move : start(frame)
          return area && initial ? {
            kind: 'point', label, position: insideRegion(area.vertices, initial),
            control: { kind: 'region', vertices: area.vertices },
          } : null
        } }
      }
      case 'segment':
      case 'vector': {
        const from = position(element.from, base + '.from')
        const to = position(element.to, base + '.to')
        return { ...prepared, resolve(frame) {
          const a = from(frame)
          const b = to(frame)
          return a && b ? { kind: element.kind, from: a, to: b } : null
        } }
      }
      case 'circle': {
        const center = position(element.center, base + '.center')
        const radius = expression(element.radius, base + '.radius')
        return { ...prepared, resolve(frame) {
          const origin = center(frame)
          const length = real(radius.evaluate(frame.values))
          return origin && length >= 0 ? { kind: 'circle', center: origin, radius: length } : null
        } }
      }
      case 'polygon':
      case 'region': {
        const vertices = element.vertices.map((vertex, n) => position(vertex, base + '.vertices[' + n + ']'))
        return { ...prepared, resolve(frame) {
          const points = vertices.map(vertex => vertex(frame))
          return points.every(point => point !== null) ? { kind: element.kind, vertices: points } : null
        } }
      }
      case 'label': {
        const anchor = position(element.position, base + '.position')
        return { ...prepared, resolve(frame) {
          const position = anchor(frame)
          return position ? { kind: 'label', position, text: element.text, tex: element.tex ?? false } : null
        } }
      }
    }
  }

  function prepareChip(chip: ReaderFigureChip, index: number): Chip {
    const values = new Map<string, number>()
    for (const [n, setting] of chip.values.entries()) {
      const field = '$.chips[' + index + '].values[' + n + ']'
      const parameter = parameterAt(setting.parameter, field + '.parameter')
      if (values.has(parameter.id)) throw new FigureSpecError(field + '.parameter', 'Duplicate chip value')
      values.set(parameter.id, inRange(constant(setting.value, field + '.value'), parameter, field + '.value'))
    }
    return { label: chip.label, values }
  }

  const elements = spec.elements.map(prepareElement)
  const readouts = (spec.readouts ?? []).map((readout, index) => {
    const field = '$.readouts[' + index + '].expression'
    return { spec: readout, expression: checked(field, () => compileExpression(readout.expression, {
      names, checkWinding(curve, point) {
        expectElement(curve, field, 'curve')
        expectElement(point, field, 'point')
      },
    })) }
  })
  const play = spec.play && { parameter: parameterAt(spec.play.parameter, '$.play.parameter'), duration: spec.play.duration_ms }
  return {
    spec, bounds, grid, elements, evaluationOrder: orderElements(elements), readouts, play,
    parameters: [...parameters.values()], chips: (spec.chips ?? []).map(prepareChip),
  }
}

export function prepareReaderFigure(data: unknown) {
  try {
    return { ok: true, figure: compileFigure(decodeFigureSpec(data)) } as const
  } catch (error) {
    if (!(error instanceof FigureSpecError)) throw error
    return { ok: false, field: error.field, message: error.message } as const
  }
}

export function initialState(figure: PreparedFigure): FigureState {
  return { values: new Map(figure.parameters.map(parameter => [parameter.id, parameter.initial])), moves: new Map() }
}

export function changeValues(state: FigureState, updates: Values): FigureState {
  if ([...updates].every(([id, value]) => state.values.get(id) === value)) return state
  return { ...state, values: new Map([...state.values, ...updates]) }
}

export function drawFigure(figure: PreparedFigure, state: FigureState) {
  const frame: Frame = { ...state, geometry: new Map() }
  for (const element of figure.evaluationOrder) {
    frame.geometry.set(element.id, optionalValue(() => element.resolve(frame)))
  }
  const turns = (curveId: string, pointId: string, upto: number) => {
    const curve = geometryAt(frame, curveId, 'curve')
    const point = geometryAt(frame, pointId, 'point')
    if (!curve || !point) throw new RangeError('Curve or point is undefined')
    return winding(curve.curve, point.position, upto)
  }
  return {
    elements: figure.elements.map(({ id, color }) => ({ id, color, shape: frame.geometry.get(id) ?? null })),
    readouts: figure.readouts.map(({ expression }) =>
      optionalValue(() => expression.evaluate(state.values, undefined, turns))),
  }
}

export function movePoint(
  state: FigureState, id: string, point: Extract<Geometry, { kind: 'point' }>,
  target: Coordinate | { dx: number; dy: number }, bounds: Bounds,
): FigureState {
  const control = point.control
  if (!control) return state
  const arrows = 'dx' in target ? target : undefined
  const direction = arrows ? arrows.dx || arrows.dy : 0
  const move = (value: PointMove) => ({ ...state, moves: new Map([...state.moves, [id, value]]) })
  const pointer = 'x' in target ? target : point.position

  if (control.kind === 'curve') {
    const at = arrows
      ? stepAlongCurve(control.curve, control.at + direction * (control.parameter?.step ?? width(control.limits) / 100),
        direction, control.limits)
      : nearestCurveParameter(control.curve, pointer, control.limits, control.at)
    if (at === null) return state
    return control.parameter
      ? changeValues(state, new Map([[control.parameter.id, at]]))
      : move(at)
  }
  if (control.kind === 'segment') {
    return move(arrows ? clamp(control.at + direction / 50, { min: 0, max: 1 })
      : segmentFraction(control.from, control.to, pointer))
  }

  if (control.kind === 'region') {
    const next = arrows ? {
      x: point.position.x + arrows.dx * (width(bounds.x) / 50),
      y: point.position.y + arrows.dy * (width(bounds.y) / 50),
    } : pointer
    return move(insideRegion(control.vertices, next))
  }

  const { bounds: limits, snap, bind } = control
  const x = arrows ? stepPointAxis(point.position.x, arrows.dx, limits.x, snap) : snapToBounds(pointer.x, limits.x, snap)
  const y = arrows ? stepPointAxis(point.position.y, arrows.dy, limits.y, snap) : snapToBounds(pointer.y, limits.y, snap)
  if (!bind) return arrows && x === point.position.x && y === point.position.y ? state : move({ x, y })

  const updates = new Map<string, number>()
  if (!arrows || x !== point.position.x) updates.set(bind.x.id, x)
  if (!arrows || y !== point.position.y) updates.set(bind.y.id, y)
  return changeValues(state, updates)
}

export function formatReadout(value: MathValue | null, spec: ReaderFigureReadout): string {
  if (value === null) return '—'
  const digits = spec.digits ?? 2
  // Suppress negative zero and trailing decimal zeroes in a moving readout.
  const format = (number: number) => String(Number(number.toFixed(digits)))
  let text: string
  if (spec.format === 'complex') {
    const imaginary = im(value)
    text = typeof value === 'number' ? format(value) :
      format(re(value)) + (imaginary < 0 ? ' − ' : ' + ') + format(Math.abs(imaginary)) + 'i'
  } else {
    if (typeof value !== 'number') return '—'
    text = spec.format === 'scientific' ? value.toExponential(digits)
      : spec.format === 'integer' ? String(Math.round(value)) : format(value)
  }
  const unit = spec.unit === 'turns' && Math.abs(Number(text)) === 1 ? 'turn' : spec.unit
  return unit ? text + ' ' + unit : text
}
