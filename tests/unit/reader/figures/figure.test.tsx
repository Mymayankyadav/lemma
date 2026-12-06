import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import fixtures from '../../../../contracts/v2/reader-figure.fixtures.json'
import { ReaderFigure, prepareReaderFigure } from '../../../../src/reader/figures'
import { changeValues, drawFigure, initialState, movePoint, sliderIndex, sliderValue, stepSlider } from '../../../../src/reader/figures/model'
import { curvePath, sampleCurve, snapToBounds, stepAlongCurve, stepPointAxis, winding } from '../../../../src/reader/figures/geometry'

function prepare(data: unknown) {
  const result = prepareReaderFigure(data)
  if (!result.ok) throw new Error(result.message)
  return result.figure
}

function render(spec: unknown) {
  const root = document.createElement('div')
  root.innerHTML = renderToStaticMarkup(<ReaderFigure spec={spec} />)
  return root
}

describe('reader figure contract and renderer', () => {
  it.each(fixtures.valid)('renders the valid fixture $title as a described image', spec => {
    expect(prepareReaderFigure(spec).ok).toBe(true)
    const root = render(spec)
    const svg = root.querySelector('svg[role="img"]')
    expect(svg?.getAttribute('viewBox')).toBeTruthy()
    expect(svg?.querySelector('title')?.textContent).toBe(spec.title)
    expect(svg?.querySelector('desc')?.textContent).toBe(spec.description)
    expect(svg?.getAttribute('aria-describedby')).toBe(svg?.querySelector('desc')?.id)
    expect(root.querySelector('figcaption')?.textContent).toBe(spec.description)
    expect(root.querySelector('svg button')).toBeNull()
  })

  it('draws TeX and plain labels, axes, grid, curves, arrow, points, circle and region', () => {
    const reference = render(fixtures.valid[0])
    expect(reference.querySelector('foreignObject .katex math')).toBeTruthy()
    const shapes = render(fixtures.valid[1])
    expect(shapes.querySelector('.reader-figure__axes')).toBeTruthy()
    expect(shapes.querySelector('.reader-figure__grid')).toBeTruthy()
    expect(shapes.querySelector('.reader-figure__fill')?.getAttribute('fill-rule')).toBe('evenodd')
    expect(shapes.querySelectorAll('polygon')).toHaveLength(2)
    expect(shapes.querySelectorAll('circle')).toHaveLength(5)
    expect(shapes.querySelector('line[marker-end]')).toBeTruthy()
    expect(shapes.querySelector('text')?.textContent).toBe('Sine graph')
    expect(shapes.querySelectorAll('svg > path')).toHaveLength(4)
    expect(shapes.querySelectorAll('button.reader-figure__point')).toHaveLength(3)
    expect(shapes.querySelector('output[aria-label="Complex value"]')?.textContent).toBe('1 + 1i')
  })

  it('renders TeX with no trusted markup or links', () => {
    const base = fixtures.valid[2]
    const root = render({ ...base, elements: [{ kind: 'label', id: 'text', tex: true,
      position: { kind: 'xy', x: '0', y: '0' }, text: '\\href{https://example.invalid}{text}' }] })
    expect(root.querySelector('foreignObject')).toBeTruthy()
    expect(root.querySelector('a, iframe, script')).toBeNull()
  })

  const invalid = fixtures.invalid.map((spec, index) => ({ spec, field: fixtures.invalid_fields[index] }))
  it.each([...invalid, ...fixtures.invalid_semantics])('refuses an invalid fixture at $field', ({ spec, field }) => {
    expect(prepareReaderFigure(spec)).toMatchObject({ ok: false, field })
    const root = render(spec)
    expect(root.querySelector('svg')).toBeNull()
    expect(root.querySelector('[role="status"]')?.textContent).toContain(field)
  })

  it('rejects excess elements and UTF-8 bytes and accepts exactly 2000 samples', () => {
    const base = fixtures.valid[2]
    expect(prepareReaderFigure({
      ...base, elements: Array.from({ length: 51 }, (_, i) => ({ ...base.elements[0], id: 'point_' + i })),
    })).toMatchObject({ ok: false, field: '$.elements' })

    const large = {
      ...base, elements: Array.from({ length: 15 }, (_, i) => ({
        kind: 'polygon', id: 'polygon_' + i, vertices: Array.from({ length: 100 }, () => ({ kind: 'xy', x: '0', y: '0' })),
      })),
    }
    expect(prepareReaderFigure(large).ok).toBe(true)
    const title = '🌕'.repeat(120)
    const unicodeOverLimit = {
      ...large, description: '🌕'.repeat(1000), elements: [
        ...large.elements,
        ...Array.from({ length: 35 }, (_, i) => ({ ...base.elements[0], id: 'point_' + i, label: title })),
      ],
    }
    expect(JSON.stringify(unicodeOverLimit).length).toBeLessThan(65536)
    expect(new TextEncoder().encode(JSON.stringify(unicodeOverLimit)).byteLength).toBeGreaterThan(65536)
    expect(prepareReaderFigure(unicodeOverLimit)).toMatchObject({ ok: false, field: '$' })

    const compute = vi.fn(() => ({ x: 0, y: 0 }))
    expect(sampleCurve({ min: 0, max: 1 }, 2000, compute).points).toHaveLength(2000)
    expect(() => sampleCurve({ min: 0, max: 1 }, 2001, compute)).toThrow(RangeError)
    expect(compute).toHaveBeenCalledTimes(2000)
  })

  it('does not invoke accessors or inherit figure fields', () => {
    const base = fixtures.valid[2]
    const getter = vi.fn(() => base.description)
    const hostile = Object.defineProperty({ ...base }, 'description', { enumerable: true, get: getter })
    expect(prepareReaderFigure(hostile)).toMatchObject({ ok: false, field: '$.description' })
    expect(prepareReaderFigure(Object.create(base))).toMatchObject({ ok: false, field: '$' })
    expect(getter).not.toHaveBeenCalled()
  })

  it('allows axes alone and requires a readable description', () => {
    const spec = { ...fixtures.valid[2], axes: true, elements: [] }
    expect(render(spec).querySelector('.reader-figure__axes')).toBeTruthy()
    expect(prepareReaderFigure({ ...spec, description: '   ' })).toMatchObject({ ok: false, field: '$.description' })
  })

  it('reads 0, 1 and 2 turns for the limaçon presets after a full traversal', () => {
    const figure = prepare(fixtures.valid[0])
    const start = initialState(figure)
    expect(drawFigure(figure, changeValues(start, new Map([['progress', 0]]))).readouts).toEqual([0])
    const end = changeValues(start, new Map([['progress', 2 * Math.PI]]))
    expect(figure.chips.map(chip => drawFigure(figure, changeValues(end, chip.values)).readouts[0])).toEqual([0, 1, 2])
    expect(drawFigure(figure, start).readouts[0]).toBeGreaterThan(1)
  })

  it('accumulates partial and clockwise turns and refuses a point on the path or a gap', () => {
    const cw = sampleCurve({ min: 0, max: 2 * Math.PI }, 257, t => ({ x: Math.cos(t), y: -Math.sin(t) }))
    expect(winding(cw, { x: 0, y: 0 }, Math.PI / 2)).toBeCloseTo(-0.25)
    expect(winding(cw, { x: 0, y: 0 }, 2 * Math.PI)).toBe(-1)
    expect(() => winding(cw, { x: 1, y: 0 }, Math.PI)).toThrow('point lies on the curve')
    const line = sampleCurve({ min: 0, max: 2 }, 2, t => ({ x: t, y: 0 }))
    expect(() => winding(line, { x: 1, y: 0 }, 2)).toThrow('point lies on the curve')
    const gap = sampleCurve({ min: 0, max: 2 }, 3, t => t === 1 ? null : { x: t, y: 1 })
    expect(curvePath(gap)).toBe('M0 -1M2 -1')
    expect(() => winding(gap, { x: 0, y: 0 }, 2)).toThrow('discontinuous')
  })

  it('projects onto a segment, confines a region point and snaps a free point', () => {
    const figure = prepare(fixtures.valid[1])
    const start = initialState(figure)
    for (const [id, target, expected] of [
      ['tracked', { x: 9, y: 8 }, { x: 3, y: -2 }],
      ['inside', { x: -2, y: 3 }, { x: -2, y: 0 }],
      ['free', { x: 0.37, y: -0.62 }, { x: 0.25, y: -0.5 }],
    ] as const) {
      const original = drawFigure(figure, start).elements.find(element => element.id === id)?.shape
      if (original?.kind !== 'point') throw new Error('Missing point ' + id)
      const moved = movePoint(start, id, original, target, figure.bounds)
      expect(drawFigure(figure, moved).elements.find(element => element.id === id)?.shape).toMatchObject({ position: expected })
    }
  })

  it('reaches decimal snap points at the edge of the view box with the keyboard', () => {
    const base = fixtures.valid[2]
    const figure = prepare({
      ...base,
      view_box: { x_min: '0.2', x_max: '0.3', y_min: '-0.3', y_max: '-0.2' },
      elements: [{
        ...base.elements[0],
        position: { kind: 'xy', x: '0.2', y: '-0.2' },
        drag: { kind: 'free', snap: '0.1' },
      }],
    })
    const start = initialState(figure)
    const point = drawFigure(figure, start).elements[0].shape
    if (point?.kind !== 'point') throw new Error('Expected a visible point')

    const right = movePoint(start, 'origin', point, { dx: 1, dy: 0 }, figure.bounds)
    expect(drawFigure(figure, right).elements[0].shape).toMatchObject({ position: { x: 0.3, y: -0.2 } })

    const down = movePoint(start, 'origin', point, { dx: 0, dy: -1 }, figure.bounds)
    expect(drawFigure(figure, down).elements[0].shape).toMatchObject({ position: { x: 0.2, y: -0.3 } })
  })

  it('moves an off-grid free point one snap position along the selected axis', () => {
    const base = fixtures.valid[2]
    const figure = prepare({
      ...base,
      view_box: { ...base.view_box, x_max: '0.9' },
      elements: [{
        ...base.elements[0],
        position: { kind: 'xy', x: '0.8', y: '0.2' },
        drag: { kind: 'free', snap: '0.5' },
      }],
    })
    const start = initialState(figure)
    const point = drawFigure(figure, start).elements[0].shape
    if (point?.kind !== 'point') throw new Error('Expected a visible point')

    const right = movePoint(start, 'origin', point, { dx: 1, dy: 0 }, figure.bounds)
    expect(drawFigure(figure, right).elements[0].shape).toMatchObject({ position: { x: 0.8, y: 0.2 } })

    const left = movePoint(start, 'origin', point, { dx: -1, dy: 0 }, figure.bounds)
    expect(drawFigure(figure, left).elements[0].shape).toMatchObject({ position: { x: 0.5, y: 0.2 } })

    const up = movePoint(start, 'origin', point, { dx: 0, dy: 1 }, figure.bounds)
    expect(drawFigure(figure, up).elements[0].shape).toMatchObject({ position: { x: 0.8, y: 0.5 } })
  })

  it('uses the same exact decimal snap positions for pointer and keyboard movement', () => {
    const range = { min: -0.8, max: 0.9 }
    const right = stepPointAxis(0.2, 1, range, 0.1)
    expect(right).toBe(0.3)
    expect(stepPointAxis(right, -1, range, 0.1)).toBe(0.2)
    expect(snapToBounds(0.31, range, 0.1)).toBe(right)
    const min = 0.1 + 0.2
    expect(stepPointAxis(min, -1, range, 0.1)).toBe(0.2)
    expect(stepPointAxis(0.4, -1, { min, max: 0.5 }, 0.1)).toBe(min)
  })

  it('does not skip a representable tick on a dense decimal snap grid', () => {
    const range = { min: -3, max: 3 }
    const step = 0.0000000000000005
    const next = -2.9399999999999995
    expect(stepPointAxis(-2.94, 1, range, step)).toBe(next)
    expect(stepPointAxis(next, -1, range, step)).toBe(-2.94)
    expect(snapToBounds(-2.94, range, step)).toBe(-2.94)
  })

  it('keeps off-grid decimal positions distinct from a snap tick on a wide range', () => {
    const range = { min: -10_000_000_000, max: 10_000_000_000 }
    expect(stepPointAxis(-0.000001, 1, range, 20_000)).toBe(0)
    expect(stepPointAxis(0.000001, -1, range, 20_000)).toBe(0)
  })

  it('steps past a decimal snap position reached by arithmetic', () => {
    const range = { min: -1, max: 1 }
    expect(stepPointAxis(0.7 - 0.4, 1, range, 0.1)).toBe(0.4)
    expect(stepPointAxis(0.4 - 0.7, -1, range, 0.1)).toBe(-0.4)
    expect(stepPointAxis(0.1 + 0.2 - 0.3, -1, range, 0.1)).toBe(-0.1)
    expect(stepPointAxis(0.299, 1, range, 0.1)).toBe(0.3)
  })

  it('reaches a decimal snap bound evaluated with arithmetic', () => {
    const range = { min: 0.2, max: 0.7 - 0.4 }
    expect(stepPointAxis(range.min, 1, range, 0.1)).toBe(range.max)
    expect(snapToBounds(0.35, range, 0.1)).toBe(range.max)
  })

  it('preserves the other bound parameter when moving a point clipped by the view box', () => {
    const base = fixtures.valid[2]
    const figure = prepare({
      ...base,
      parameters: [
        { id: 'px', label: 'X', min: '-2', max: '2', initial: '0', step: '0.5' },
        { id: 'py', label: 'Y', min: '-2', max: '2', initial: '1.5', step: '0.5' },
      ],
      elements: [{
        ...base.elements[0],
        position: { kind: 'xy', x: 'px', y: 'py' },
        drag: { kind: 'free', snap: '0.5', bind: { x: 'px', y: 'py' } },
      }],
    })
    const start = initialState(figure)
    const point = drawFigure(figure, start).elements[0].shape
    if (point?.kind !== 'point') throw new Error('Expected a visible point')
    expect(point.position).toEqual({ x: 0, y: 1 })

    const right = movePoint(start, 'origin', point, { dx: 1, dy: 0 }, figure.bounds)
    expect([...right.values]).toEqual([['px', 0.5], ['py', 1.5]])
    expect(movePoint(start, 'origin', point, { dx: 0, dy: 1 }, figure.bounds)).toBe(start)
  })

  it('keeps a keyboard-driven curve point on defined samples at a gap', () => {
    const curve = sampleCurve({ min: 0, max: 3 }, 4, t => t === 1 ? null : { x: t, y: 0 })
    expect(stepAlongCurve(curve, 0.01, 1, curve)).toBe(2)
    expect(stepAlongCurve(curve, 1.99, -1, curve)).toBe(0)
    expect(stepAlongCurve(curve, 0.01, 1, { min: 0, max: 1.5 })).toBeNull()
  })

  it('constrains bound drags to the shared curve and slider range even at a discontinuity', () => {
    const base = fixtures.valid[2]
    const parameter = { id: 'phase', label: 'Phase', min: '0.6', max: '3.5', step: '0.5', initial: '2.5' }
    const spec = {
      ...base, parameters: [parameter], elements: [
        { kind: 'function', id: 'line', domain: { min: '0', max: '3' }, samples: 4, y: '1/(t-1)' },
        { kind: 'point', id: 'walker', label: 'Walker', position: { kind: 'on_curve', curve: 'line', at: 'phase' },
          drag: { kind: 'curve', target: 'line', parameter: 'phase' } },
      ],
    }
    const result = prepareReaderFigure({ ...spec, parameters: [{ ...parameter, min: '4', max: '5', initial: '4' }] })
    expect(result).toMatchObject({ ok: false, field: '$.elements[1].drag.parameter' })

    const figure = prepare(spec)
    function walker(state: ReturnType<typeof initialState>) {
      const point = drawFigure(figure, state).elements[1].shape
      if (point?.kind !== 'point') throw new Error('Expected a visible walker')
      return point
    }
    const start = initialState(figure)
    const closeToGap = movePoint(start, 'walker', walker(start), { x: 0, y: -1 }, figure.bounds)
    expect(closeToGap.values.get('phase')).toBe(2)
    expect(walker(closeToGap).position).toEqual({ x: 2, y: 1 })
    expect(movePoint(closeToGap, 'walker', walker(closeToGap), { dx: -1, dy: 0 }, figure.bounds)).toBe(closeToGap)
    const pastCurve = movePoint(start, 'walker', walker(start), { x: 9, y: 0 }, figure.bounds)
    expect(pastCurve.values.get('phase')).toBe(3)
    expect(walker(pastCurve).position).toEqual({ x: 3, y: 0.5 })
  })

  it('keeps the slider endpoint reachable when its last step is shorter than the others', () => {
    const base = fixtures.valid[1]
    const parameter = prepare({ ...base, parameters: [{ ...base.parameters![0], max: '1', step: '.3' }] }).parameters[0]
    expect(parameter.ticks).toBe(4)
    expect(sliderValue(parameter, 4)).toBe(1)
    expect(sliderIndex(parameter, 1)).toBe(4)
    expect(sliderIndex(parameter, 0.89)).toBe(3)
  })

  it('keeps a distinct decimal endpoint after a nearby full step', () => {
    const base = fixtures.valid[1]
    const slider = { ...base.parameters![0], min: '0', max: '20000.000001', step: '20000', initial: '0' }
    const parameter = prepare({ ...base, parameters: [slider] }).parameters[0]
    expect(parameter.ticks).toBe(2)
    expect(stepSlider(parameter, 0, 1)).toBe(20_000)
    expect(stepSlider(parameter, 20_000, 1)).toBe(parameter.max)
    expect(stepSlider(parameter, parameter.max, -1)).toBe(20_000)
  })

  it('counts an endpoint computed with roundoff as the same full step', () => {
    const base = fixtures.valid[1]
    const slider = { ...base.parameters![0], min: '0', max: '0.1+0.2', step: '0.1', initial: '0' }
    const parameter = prepare({ ...base, parameters: [slider] }).parameters[0]
    expect(parameter.ticks).toBe(3)
    expect(stepSlider(parameter, parameter.max, -1)).toBe(0.2)
  })

  it('moves to the first tick in the pressed direction from a distinct off-grid decimal', () => {
    const base = fixtures.valid[1]
    const parameter = prepare({ ...base, parameters: [{ ...base.parameters![0],
      min: '-10000000000', max: '10000000000', step: '20000', initial: '-0.000001',
    }] }).parameters[0]
    expect(parameter.ticks).toBe(1_000_000)
    expect(stepSlider(parameter, parameter.initial, 1)).toBe(0)
    expect(stepSlider(parameter, 0.000001, -1)).toBe(0)
  })

  it('counts all dense decimal slider ticks and keeps off-grid steps directional', () => {
    const base = fixtures.valid[1]
    const parameter = prepare({ ...base, parameters: [{ ...base.parameters![0],
      min: '-3', max: '1', step: '0.0000000000000005', initial: '-0.78',
    }] }).parameters[0]
    expect(parameter.ticks).toBe(8_000_000_000_000_000)
    expect(stepSlider(parameter, 1, -1)).toBe(0.9999999999999995)
    expect(stepSlider(parameter, 0.9999999999999995, 1)).toBe(1)
    expect(stepSlider(parameter, -0.7799999999999998, -1)).toBe(-0.78)
  })

  it('recovers a slider tick after converting it to a number', () => {
    const base = fixtures.valid[1]
    const slider = { ...base.parameters![0], min: '1', max: '1.00000000000005',
      step: '0.00000000000000023', initial: '1.000000000000001' }
    const parameter = prepare({ ...base, parameters: [slider] }).parameters[0]
    expect(sliderIndex(parameter, parameter.initial)).toBe(5)
    expect(stepSlider(parameter, parameter.initial, 1)).toBe(1.0000000000000013)
    expect(stepSlider(parameter, 1.0000000000000013, -1)).toBe(parameter.initial)

    const endpoint = prepare({ ...base, parameters: [{ ...slider, initial: '1', max: '1.0000000000000007' }] }).parameters[0]
    expect(endpoint.ticks).toBe(3)
    expect(stepSlider(endpoint, endpoint.max, -1)).toBe(1.0000000000000004)
  })
})
