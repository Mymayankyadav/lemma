import { useEffect, useMemo, useState } from 'react'
import { motionReduced, useMotionReduced } from '../../ui/v7/effects'
import '../../ui/v7/tokens.css'
import { atFraction, width } from './geometry'
import {
  changeValues, drawFigure, formatReadout, initialState, movePoint, prepareReaderFigure, sliderIndex, sliderValue,
} from './model'
import type { Parameter, PreparedFigure } from './model'
import { Plot } from './Plot'
import './figure.css'

const sliderArrows = new Map([
  ['ArrowLeft', -1], ['ArrowRight', 1], ['ArrowDown', -1], ['ArrowUp', 1],
])

function Figure({ figure }: { figure: PreparedFigure }) {
  const { spec, bounds, grid, play } = figure
  const [state, setState] = useState(() => initialState(figure))
  const [run, setRun] = useState<{ from: number; startedAt: number; parameter: Parameter; duration: number }>()
  const reducedMotion = useMotionReduced()
  const scene = useMemo(() => drawFigure(figure, state), [figure, state])

  useEffect(() => {
    if (!run) return
    if (reducedMotion) {
      setRun(undefined)
      return
    }
    const { duration, from, parameter, startedAt } = run
    let frame: number
    function tick(time: number) {
      if (motionReduced()) {
        setRun(undefined)
        return
      }
      const progress = Math.min(1, Math.max(0, (time - startedAt) / duration) + from)
      setState(previous => changeValues(previous, new Map([[parameter.id, atFraction(parameter, progress)]])))
      if (progress < 1) frame = requestAnimationFrame(tick)
      else setRun(undefined)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [run, reducedMotion])

  function togglePlay() {
    if (!play || reducedMotion) return
    if (run) {
      setRun(undefined)
      return
    }
    const { parameter } = play
    const value = state.values.get(parameter.id)!
    const from = value >= parameter.max ? 0 : (value - parameter.min) / width(parameter)
    setRun({ from, startedAt: performance.now(), parameter, duration: play.duration })
  }

  function updateSlider(parameter: Parameter, value: number) {
    setRun(undefined)
    setState(previous => changeValues(previous, new Map([[parameter.id, value]])))
  }

  const sliders = figure.parameters.filter(parameter => parameter.slider)
  return <figure className="reader-figure">
    <Plot title={spec.title} description={spec.description} axes={spec.axes} grid={grid} bounds={bounds} elements={scene.elements}
      onDragStart={() => setRun(undefined)}
      onMove={(id, point, target) => {
        setRun(undefined)
        setState(previous => movePoint(previous, id, point, target, bounds))
      }} />
    {figure.chips.length > 0 && <div className="reader-figure__chips" role="group" aria-label="Presets">
      {figure.chips.map(({ label, values }, index) => <button type="button" key={index}
        className="reader-figure__chip" aria-pressed={[...values].every(([id, value]) => state.values.get(id) === value)}
        onClick={() => {
          setRun(undefined)
          setState(previous => changeValues(previous, values))
        }}>{label}</button>)}
    </div>}
    {(play || sliders.length > 0 || figure.readouts.length > 0) && <div className="reader-figure__controls">
      {play && <button type="button" className="reader-figure__play" disabled={reducedMotion} onClick={togglePlay}>
        {run ? 'Pause' : 'Play'}
      </button>}
      {sliders.map(parameter => {
        const value = state.values.get(parameter.id)!
        const index = sliderIndex(parameter, value)
        const compact = sliders.length === 1 && play?.parameter.id === parameter.id
        return <label key={parameter.id} className="reader-figure__slider">
          <span className={compact ? 'reader-figure__sr' : undefined}>{parameter.label}</span>
          <input type="range" min={0} max={parameter.ticks} step={1} value={index}
            aria-valuetext={String(Number(value.toPrecision(8)))}
            onKeyDown={event => {
              const { key } = event
              const direction = sliderArrows.get(key)
              if (direction === undefined && !['Home', 'End', 'PageUp', 'PageDown'].includes(key)) return
              event.stopPropagation()

              // The native thumb rounds to a tick. A key can target that same tick while the value is between steps.
              const tick = sliderValue(parameter, index)
              if (tick === value) return
              const atMinimum = index === 0
              const atMaximum = index === parameter.ticks
              if (direction !== undefined) {
                const horizontal = key === 'ArrowLeft' || key === 'ArrowRight'
                const rtl = horizontal && getComputedStyle(event.currentTarget).direction === 'rtl'
                const delta = (tick - value) * (rtl ? -direction : direction)
                // Rounding in the step offset and tick position can accumulate.
                const offset = index * parameter.step
                const positionScale = Math.max(Math.abs(parameter.min), Math.abs(tick), Math.abs(value))
                const roundoff = atMinimum || atMaximum ? 0
                  : Math.min(parameter.step / 4, positionScale * Number.EPSILON + offset * Number.EPSILON)
                if (delta <= roundoff) return
              } else if (!(key === 'Home' && atMinimum) && !(key === 'End' && atMaximum)) {
                return
              }
              event.preventDefault()
              updateSlider(parameter, tick)
            }}
            onChange={event => updateSlider(parameter, sliderValue(parameter, event.currentTarget.valueAsNumber))} />
        </label>
      })}
      {figure.readouts.map(({ spec }, index) => <div key={index} className="reader-figure__readout">
        {spec.label.toLowerCase() !== spec.unit?.toLowerCase() && <span aria-hidden="true">{spec.label}</span>}
        <output aria-label={spec.label} aria-live={run ? 'off' : 'polite'}>{formatReadout(scene.readouts[index], spec)}</output>
      </div>)}
    </div>}
    <figcaption>{spec.description}</figcaption>
  </figure>
}

/** Bound and check untrusted figure data before mounting any interactive controls. */
export function ReaderFigure({ spec }: { spec: unknown }) {
  const prepared = useMemo(() => {
    const result = prepareReaderFigure(spec)
    return result.ok ? { ...result, identity: JSON.stringify(result.figure.spec) } : result
  }, [spec])
  if (!prepared.ok) return <p className="reader-figure__error" role="status">Figure unavailable. {prepared.message}</p>
  return <Figure key={prepared.identity} figure={prepared.figure} />
}
