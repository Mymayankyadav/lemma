import {Component, useState, type ReactNode} from 'react'
import {describeRow, display, heading, rowParts} from '../../widgets/view/format'
import type {Layout, Projection, Series, ViewNode} from '../../widgets/view/layout'

type Inspection = (index: number) => void
type Props = {data: Projection; inspect?: Inspection}

function Table({data, inspect}: Props) {
  return <table>
    <caption>{data.source} · {data.period} · Updated {data.asOf}</caption>
    {data.labels.map((label, i) => <tbody key={i}>
      <tr><th scope="rowgroup" colSpan={2}>{inspect ? <button type="button" onClick={() => inspect(i)}
        aria-label={'Inspect source for ' + label}>{label}</button> : label}</th></tr>
      {data.series.map(s => <tr key={s.field}>
        <th scope="row">{heading(s)}</th><td>{display(s, i)}</td>
      </tr>)}
    </tbody>)}
  </table>
}

export function DefaultTable(props: Props) {
  return <><p role="status">Custom view unavailable. Showing approved values.</p><Table {...props}/></>
}

export class ViewBoundary extends Component<{fallback: ReactNode; children: ReactNode}> {
  state = {failed: false}
  static getDerivedStateFromError() { return {failed: true} }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

function Plot({series, data, inspect}: Props & {series: Series}) {
  const extent = Math.max(...series.values.map(value => typeof value === 'number' ? Math.abs(value) : 0)) || 1
  return <figure>
    <figcaption>{heading(series)}</figcaption>
    <ol>{data.labels.map((label, i) => {
      const value = series.values[i]
      const width = typeof value === 'number' ? 50 * Math.abs(value) / extent : 0
      const text = label + ' · ' + display(series, i)
      const mark = <><span>{text}</span>
        <span className="widget-track" aria-hidden="true"><span style={{
          marginInlineStart: (typeof value === 'number' && value < 0 ? 50 - width : 50) + '%',
          inlineSize: width + '%',
        }}/></span></>
      return <li key={i}>{inspect ?
        <button type="button" onClick={() => inspect(i)} aria-label={'Inspect ' + text}>{mark}</button> : mark}</li>
    })}</ol>
  </figure>
}

// An opaque host version and capacity only. The canvas never sees the draft.
export type DraftTarget = {version: object; remaining: number}

type CanvasProps = Props & {
  draft?: DraftTarget
  layout: Layout
  /** Host-owned composer action, never passed to a layout node. */
  append?: (index: number, text: string, selected?: readonly boolean[]) => void
}

/** One selected position drives all controls, text and comparisons. A package
 * cannot specify handlers, values, ranges, URLs, attributes or class names. */
export function Canvas({data, layout, inspect, append, draft}: CanvasProps) {
  const [selected, select] = useState(0)
  const [table, showTable] = useState(false)
  const [pending, preview] = useState<{version?: object; selected?: boolean[]}>()
  const confirming = pending && pending.version === draft?.version ? pending : undefined
  const last = data.labels.length - 1
  const index = Math.min(last, selected)
  const change = (value: number) => {
    if (Number.isInteger(value) && value >= 0 && value <= last) {
      preview(undefined)
      select(value)
    }
  }
  const row = describeRow(data, index)
  const parts = rowParts(data, index)
  const selectedText = describeRow(data, index, confirming?.selected)
  const tooLong = !!draft && selectedText.length > draft.remaining
  const fields = new Map(data.series.map(s => [s.field, s]))
  const detail = (field: string) => {
    const series = fields.get(field)!
    return <span>{series.label} <strong>{display(series, index)}</strong></span>
  }
  function render(node: ViewNode): ReactNode {
    switch (node.kind) {
      case 'column': return <div className="widget-stack">
        {node.children.map((child, i) => <div key={i}>{render(child)}</div>)}</div>
      case 'text': return <p>{detail(node.field)}</p>
      case 'compare': return <p className="widget-controls">{detail(node.left)} compared with {detail(node.right)}</p>
      case 'plot': return <Plot data={data} series={fields.get(node.field)!} inspect={inspect}/>
      case 'table': return <Table data={data} inspect={inspect}/>
      case 'stepper': return <div className="widget-controls">
        <button type="button" aria-label="Previous sample" disabled={!index} onClick={() => change(index - 1)}>−</button>
        <span>{data.labels[index]}</span>
        <button type="button" aria-label="Next sample" disabled={index === last} onClick={() => change(index + 1)}>+</button>
      </div>
      case 'slider': return <label>Selected sample
        <input type="range" min={0} max={last} step={1} value={index} disabled={!last}
          aria-valuetext={row} onChange={event => change(event.currentTarget.valueAsNumber)}/>
      </label>
    }
  }
  return <>
    <p>{data.source} · {data.period} · Updated {data.asOf}</p>
    <button type="button" onClick={() => showTable(!table)}>{table ? 'Show chart and controls' : 'View as table'}</button>
    {table ? <Table data={data} inspect={inspect}/> : render(layout.root)}
    <p role="status" aria-atomic="true">{row}</p>
    {draft && <button type="button" onClick={() => {change(0); showTable(false)}}>Reset</button>}
    {append && (confirming ? <section aria-label="Draft preview">
      {confirming.selected && <fieldset>
        <legend>Include in your draft</legend>
        {parts.map((part, i) => <label key={i}>
          <input type="checkbox" checked={confirming.selected![i]} onChange={() =>
            preview({...confirming, selected:confirming.selected!.map((yes,j)=>i===j ? !yes : yes)})}/>
          {part}
        </label>)}
      </fieldset>}
      <p aria-live="polite">{selectedText || 'Select a value to add.'}</p>
      {tooLong && <p role="status">There is not enough room in this draft. Choose fewer values or shorten your answer.</p>}
      <div className="widget-controls">
        <button type="button" onClick={() => preview(undefined)}>Cancel</button>
        <button type="button" disabled={!selectedText || tooLong} onClick={() => {
          preview(undefined)
          append(index, selectedText, confirming.selected)
        }}>Add to draft</button>
      </div>
    </section> : <>
      {draft && pending && <p role="status">Your draft changed. Review the result again.</p>}
      <button type="button" onClick={() => preview({version:draft?.version, selected:draft ? parts.map(()=>true) : undefined})}>Use result</button>
    </>)}
  </>
}
