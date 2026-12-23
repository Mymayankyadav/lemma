import { useId, useMemo, useRef } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import type { ReaderFigureColor } from '../../contracts'
import { curvePath, svgPoint, width } from './geometry'
import type { Bounds, Coordinate, Range, SampledCurve } from './geometry'
import type { Geometry, drawFigure } from './model'

type Scene = ReturnType<typeof drawFigure>
type PointTarget = Coordinate | { dx: number; dy: number }
type PointShape = Extract<Geometry, { kind: 'point' }>

const cachedFullPaths = new WeakMap<SampledCurve, string>()
function pathFor(curve: SampledCurve, until: number) {
  if (until < curve.max) return curvePath(curve, until)
  let path = cachedFullPaths.get(curve)
  if (path === undefined) {
    path = curvePath(curve)
    cachedFullPaths.set(curve, path)
  }
  return path
}

function gridLines(range: Range, spacing: number) {
  // At display scale a very dense grid is drawn at a coarser multiple of its step.
  const count = width(range) / spacing
  const step = Number.isFinite(count) ? spacing * Math.max(1, Math.ceil(count / 70)) : width(range) / 70
  const first = Math.ceil(range.min / step)
  const last = Math.floor(range.max / step)
  return Array.from({ length: Math.min(71, Math.max(0, last - first + 1)) }, (_, index) => (first + index) * step)
}

function guides(bounds: Bounds, grid?: Coordinate) {
  const { x, y } = bounds
  const vertical = (at: number) => 'M' + svgPoint({ x: at, y: y.min }) + 'V' + -y.max
  const horizontal = (at: number) => 'M' + svgPoint({ x: x.min, y: at }) + 'H' + x.max
  const gridPath = grid
    ? gridLines(x, grid.x).map(vertical).join('') + gridLines(y, grid.y).map(horizontal).join('')
    : ''
  const axesPath = (x.min <= 0 && x.max >= 0 ? vertical(0) : '') + (y.min <= 0 && y.max >= 0 ? horizontal(0) : '')
  return { gridPath, axesPath }
}

function TexLabel({ text }: { text: string }) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(text, { trust: false, throwOnError: true, maxExpand: 100, maxSize: 10 })
    } catch (error) {
      if (error instanceof katex.ParseError) return null
      throw error
    }
  }, [text])
  return html ? <span dangerouslySetInnerHTML={{ __html: html }} /> : <span>{text}</span>
}

function ElementShape({ shape, color, fontSize, markerId }: {
  shape: Geometry; color: ReaderFigureColor; fontSize: number; markerId: string
}) {
  const stroke = { fill: 'none', stroke: 'currentColor', vectorEffect: 'non-scaling-stroke' } as const
  const tone = { 'data-color': color }
  switch (shape.kind) {
    case 'curve':
      return <path {...tone} {...stroke} strokeWidth={shape.until < shape.curve.max || color === 'accent' ? 2.5 : 1.65}
        strokeLinecap="round" strokeLinejoin="round" d={pathFor(shape.curve, shape.until)} />
    case 'point':
      return <circle {...tone} fill="currentColor" cx={shape.position.x} cy={-shape.position.y} r={fontSize * 0.32} />
    case 'segment':
    case 'vector':
      return <line {...tone} {...stroke} strokeWidth={1.5} x1={shape.from.x} y1={-shape.from.y}
        x2={shape.to.x} y2={-shape.to.y} markerEnd={shape.kind === 'vector' ? 'url(#' + markerId + ')' : undefined} />
    case 'circle':
      return <circle {...tone} {...stroke} strokeWidth={1.5} cx={shape.center.x} cy={-shape.center.y} r={shape.radius} />
    case 'polygon':
    case 'region':
      return <polygon {...tone} {...stroke} fillRule="evenodd" strokeWidth={1.5} points={shape.vertices.map(svgPoint).join(' ')}
        className={shape.kind === 'region' ? 'reader-figure__fill' : undefined} />
    case 'label':
      return shape.tex
        ? <g transform={'translate(' + svgPoint(shape.position) + ') scale(' + fontSize / 16 + ')'}>
            <foreignObject {...tone} y={-11} width={256} height={40} overflow="visible">
              <div className="reader-figure__tex"><TexLabel text={shape.text} /></div>
            </foreignObject>
          </g>
        : <text {...tone} x={shape.position.x} y={-shape.position.y} dominantBaseline="central"
            fill="currentColor" fontSize={fontSize}>{shape.text}</text>
  }
}

const arrows = new Map([
  ['ArrowLeft', { dx: -1, dy: 0 }], ['ArrowRight', { dx: 1, dy: 0 }],
  ['ArrowUp', { dx: 0, dy: 1 }], ['ArrowDown', { dx: 0, dy: -1 }],
])

export function Plot({ title, description, axes, grid, bounds, elements, onMove, onDragStart }: {
  title: string; description: string; axes?: boolean; grid?: Coordinate; bounds: Bounds
  elements: Scene['elements']
  onMove: (id: string, point: PointShape, target: PointTarget) => void
  onDragStart: () => void
}) {
  const id = useId()
  const pointer = useRef<{ pointerId: number; pointId: string; offset: Coordinate } | null>(null)
  const handles = useRef(new Map<string, HTMLButtonElement>())
  const { x, y } = bounds
  const boxWidth = width(x)
  const boxHeight = width(y)
  const fontSize = Math.min(boxWidth * 0.05, boxHeight * 0.12)
  const viewBox = [x.min, -y.max, boxWidth, boxHeight].join(' ')
  const { gridPath, axesPath } = useMemo(() => guides(bounds, grid), [bounds, grid])
  const pointHandles = elements.flatMap(({ id, shape }) =>
    shape?.kind === 'point' && shape.control ? [{ id, point: shape }] : [])
  const vectorColors = [...new Set(elements.filter(({ shape }) => shape?.kind === 'vector').map(({ color }) => color))]
  const markerId = (color: ReaderFigureColor) => id + '-arrow-' + color

  function pointAt(event: PointerEvent<HTMLDivElement>): Coordinate {
    const rect = event.currentTarget.getBoundingClientRect()
    return {
      x: x.min + ((event.clientX - rect.left) / rect.width) * boxWidth,
      y: y.max - ((event.clientY - rect.top) / rect.height) * boxHeight,
    }
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || pointer.current || !(event.target instanceof HTMLButtonElement)) return
    const target = pointAt(event)
    const rect = event.currentTarget.getBoundingClientRect()
    let nearest: typeof pointHandles[number] | undefined
    let best = Infinity
    for (const handle of pointHandles) {
      const { position } = handle.point
      const distance = Math.hypot(((position.x - target.x) / boxWidth) * rect.width,
        ((position.y - target.y) / boxHeight) * rect.height)
      if (distance < best || (distance === best && handles.current.get(handle.id) === event.target)) {
        nearest = handle
        best = distance
      }
    }
    if (!nearest) return
    event.preventDefault()
    handles.current.get(nearest.id)?.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture(event.pointerId)
    pointer.current = {
      pointerId: event.pointerId, pointId: nearest.id,
      offset: { x: nearest.point.position.x - target.x, y: nearest.point.position.y - target.y },
    }
    onDragStart()
  }

  function drag(event: PointerEvent<HTMLDivElement>) {
    const current = pointer.current
    if (event.pointerId !== current?.pointerId) return
    const handle = pointHandles.find(({ id }) => id === current.pointId)
    if (!handle) return
    const next = pointAt(event)
    onMove(handle.id, handle.point, { x: next.x + current.offset.x, y: next.y + current.offset.y })
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (pointer.current?.pointerId === event.pointerId) pointer.current = null
  }

  function arrowKey(event: KeyboardEvent<HTMLButtonElement>, id: string, point: PointShape) {
    const direction = arrows.get(event.key)
    if (!direction || event.altKey || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    event.stopPropagation()
    onMove(id, point, direction)
  }

  return <div className="reader-figure__plot" style={{ aspectRatio: boxWidth + ' / ' + boxHeight }}
    onPointerDown={startDrag} onPointerMove={drag} onPointerUp={endDrag} onPointerCancel={endDrag}
    onLostPointerCapture={endDrag}>
    <svg viewBox={viewBox} role="img" aria-labelledby={id + '-title'} aria-describedby={id + '-desc'}>
      <title id={id + '-title'}>{title}</title>
      <desc id={id + '-desc'}>{description}</desc>
      {vectorColors.length > 0 && <defs>
        {vectorColors.map(color => <marker key={color} id={markerId(color)} viewBox="0 0 8 8"
          refX="8" refY="4" markerWidth="6" markerHeight="6" orient="auto">
          <path data-color={color} fill="currentColor" d="M0 0 8 4 0 8Z" />
        </marker>)}
      </defs>}
      {gridPath && <path className="reader-figure__grid" d={gridPath} vectorEffect="non-scaling-stroke" />}
      {axes && axesPath && <path className="reader-figure__axes" d={axesPath} vectorEffect="non-scaling-stroke" />}
      {elements.map(({ id, shape, color }) => shape &&
        <ElementShape key={id} shape={shape} color={color} fontSize={fontSize} markerId={markerId(color)} />)}
    </svg>
    {pointHandles.length > 0 && <p id={id + '-point-keys'} className="reader-figure__sr">Use the arrow keys to move this point.</p>}
    {pointHandles.map(({ id: pointId, point }) => {
      const position: CSSProperties = {
        left: ((point.position.x - x.min) / boxWidth) * 100 + '%',
        top: ((y.max - point.position.y) / boxHeight) * 100 + '%',
      }
      return <button key={pointId} className="reader-figure__point" type="button" style={position}
        ref={node => { if (node) handles.current.set(pointId, node); else handles.current.delete(pointId) }}
        aria-label={point.label} aria-describedby={id + '-point-keys'} onKeyDown={event => arrowKey(event, pointId, point)} />
    })}
  </div>
}
