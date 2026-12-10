import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import fixtures from '../../../../contracts/v2/reader-figure.fixtures.json'
import { ReaderFigure, prepareReaderFigure } from '../../../../src/reader/figures'
import { Plot } from '../../../../src/reader/figures/Plot'
import {
  changeValues, drawFigure, formatReadout, initialState, sliderIndex, stepSlider,
} from '../../../../src/reader/figures/model'
import {
  curvePath, curvePoint, nearestCurveParameter, snapToBounds, stepAlongCurve, stepPointAxis, winding,
} from '../../../../src/reader/figures/geometry'

function prepare(spec: unknown) {
  const result = prepareReaderFigure(spec)
  if (!result.ok) throw new Error(result.message)
  return result.figure
}

const pointFixture = fixtures.valid[2]
const precisionRanges = [
  { min: '20000000000', max: '20000000000.001', step: '0.000001' },
  { min: '1', max: '1.000000000000001', step: '0.0000000000000001' },
]

describe('BUG2108 figure hardening', () => {
  it.each(precisionRanges)('steps between distinct slider values when ticks round together at $min', range => {
    const figure = prepare({ ...pointFixture, parameters: [
      { ...range, id: 'amount', label: 'Amount', initial: range.min },
    ] })
    const parameter = figure.parameters[0]
    const visited = [parameter.min]
    for (let n = 0; n < 4; n++) {
      const previous = visited.at(-1)!
      const next = stepSlider(parameter, previous, 1)
      expect(next).toBeGreaterThan(previous)
      expect(next).toBeLessThanOrEqual(parameter.max)
      expect(sliderIndex(parameter, next)).toBeGreaterThan(sliderIndex(parameter, previous))
      visited.push(next)
    }
    for (let n = visited.length - 1; n > 0; n--) {
      expect(stepSlider(parameter, visited[n], -1)).toBe(visited[n - 1])
    }
    expect(stepSlider(parameter, parameter.min, -1)).toBe(parameter.min)
    expect(stepSlider(parameter, parameter.max, 1)).toBe(parameter.max)
  })

  it.each([20000000000, -20000000000])('steps a free point on a zero-based snap grid beyond safe integer indices at %s', min => {
    const range = { min, max: min + 0.001 }
    const snap = 0.000001
    let value = min
    for (let n = 0; n < 4; n++) {
      const next = stepPointAxis(value, 1, range, snap)
      expect(next).toBeGreaterThan(value)
      expect(next).toBeLessThanOrEqual(range.max)
      expect(snapToBounds(next, range, snap)).toBe(next)
      expect(stepPointAxis(next, -1, range, snap)).toBe(value)
      value = next
    }
    expect(stepPointAxis(min, -1, range, snap)).toBe(min)
    expect(stepPointAxis(range.max, 1, range, snap)).toBe(range.max)
  })

  it('does not scan every coincident snap tick when the snap is far below number spacing', () => {
    const range = { min: 1, max: 2 }
    const next = stepPointAxis(range.min, 1, range, 1e-100)
    expect(next).toBe(1 + Number.EPSILON)
    expect(stepPointAxis(next, -1, range, 1e-100)).toBe(range.min)
    expect(snapToBounds(next, range, 1e-100)).toBe(next)
  })

  it('announces distinct dense slider values while keeping ordinary roundoff compact', () => {
    function text(initial: string, min = '-3', max = '1', step = '0.0000000000000005') {
      const root = document.createElement('div')
      root.innerHTML = renderToStaticMarkup(<ReaderFigure spec={{ ...pointFixture, parameters: [
        { id: 'amount', label: 'Amount', initial, min, max, step },
      ] }} />)
      return root.querySelector('input')!.getAttribute('aria-valuetext')
    }
    expect(text('-0.78')).toBe('-0.78')
    expect(text('-0.7799999999999995')).toBe('-0.7799999999999995')
    expect(text('0.1+0.2', '0', '1', '0.1')).toBe('0.3')
    expect(text('20000000000.000004', '20000000000', '20000000000.001', '0.000001'))
      .toBe('20000000000.000004')
  })

  it.each([undefined, 257])('keeps both branches of 1/t disconnected with %s samples', samples => {
    const figure = prepare({
      ...pointFixture, view_box: { x_min: '-1', x_max: '1', y_min: '-10', y_max: '10' },
      elements: [{ kind: 'function', id: 'pole', domain: { min: '-1', max: '1' }, y: '1/t',
        ...(samples === undefined ? {} : { samples }) }],
    })
    const shape = drawFigure(figure, initialState(figure)).elements[0].shape
    if (shape?.kind !== 'curve') throw new Error('Expected the reciprocal curve')
    const { curve } = shape
    expect(curve.points).toHaveLength(samples ?? 256)
    expect(curvePath(curve).match(/M/g)).toHaveLength(2)
    expect(curvePoint(curve, 0)).toBeNull()
    expect(() => winding(curve, { x: 0, y: 0 }, 1)).toThrow('discontinuous')
    expect(Math.abs(nearestCurveParameter(curve, { x: 0, y: 0 }, curve)!)).toBeGreaterThan(0.1)
    expect(stepAlongCurve(curve, 0, 1, curve)).toBeGreaterThan(0)
    expect(stepAlongCurve(curve, 0, -1, curve)).toBeLessThan(0)
  })

  it('does not break a steep continuous line that crosses the viewport between samples', () => {
    const figure = prepare({
      ...pointFixture, view_box: { x_min: '-1', x_max: '1', y_min: '-10', y_max: '10' },
      elements: [{ kind: 'function', id: 'line', domain: { min: '-1', max: '1' }, y: '100000*t' }],
    })
    const shape = drawFigure(figure, initialState(figure)).elements[0].shape
    if (shape?.kind !== 'curve') throw new Error('Expected a continuous line')
    expect(curvePath(shape.curve).match(/M/g)).toHaveLength(1)
    expect(curvePoint(shape.curve, 0)).toEqual({ x: 0, y: 0 })
  })

  it.each(['Move z₀', 'Move along the curve'])('drags the hit handle when the reference handles coincide: %s', label => {
    const figure = prepare(fixtures.valid[0])
    const state = changeValues(initialState(figure), new Map([['progress', 0], ['origin_x', 3], ['origin_y', 0]]))
    const scene = drawFigure(figure, state)
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    const onMove = vi.fn()
    try {
      flushSync(() => root.render(<Plot title="Overlap" description="Coincident reference handles"
        bounds={figure.bounds} elements={scene.elements} onMove={onMove} onDragStart={() => undefined} />))
      const plot = container.querySelector<HTMLDivElement>('.reader-figure__plot')!
      vi.spyOn(plot, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 733, 388))
      plot.setPointerCapture = vi.fn()
      const handle = container.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]')!
      handle.focus()
      function pointer(type: string, x: number, y: number) {
        const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y })
        Object.defineProperty(event, 'pointerId', { value: 1 })
        return event
      }
      handle.dispatchEvent(pointer('pointerdown', 523, 194))
      plot.dispatchEvent(pointer('pointermove', 500, 170))
      expect(onMove).toHaveBeenCalledTimes(1)
      expect(onMove.mock.calls[0][0]).toBe(label === 'Move z₀' ? 'origin' : 'walker')
      expect(document.activeElement).toBe(handle)
    } finally {
      flushSync(() => root.unmount())
      container.remove()
    }
  })

  it.each([
    [0, '0 turns'], [1, '1 turn'], [-1, '-1 turn'], [2, '2 turns'], [1.004, '1 turn'],
  ] as const)('uses the displayed turn count for singular units: %s', (value, expected) => {
    const spec = prepare(fixtures.valid[0]).readouts[0].spec
    expect(formatReadout(value, { ...spec, format: 'decimal', digits: 2 })).toBe(expected)
  })

  it('keeps arbitrary unit labels unchanged', () => {
    const spec = prepare(fixtures.valid[0]).readouts[0].spec
    expect(formatReadout(1, { ...spec, unit: 'ms' })).toBe('1 ms')
    expect(formatReadout(null, spec)).toBe('—')
  })
})
