import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import fixtures from '../../../../contracts/v2/reader-figure.fixtures.json'
import { ReaderFigure } from '../../../../src/reader/figures'

const host = document.getElementById('figure-fixture')!
const root = createRoot(host)
let count = 0

function showReaderFigure(spec: unknown) {
  const start = performance.now()
  flushSync(() => root.render(<ReaderFigure key={++count} spec={spec} />))
  // Measure through style/layout and SVG geometry, with the curve actually in the DOM.
  host.getBoundingClientRect()
  const path = host.querySelector<SVGPathElement>('svg[role="img"] > path')
  const length = path?.getTotalLength() ?? 0
  const milliseconds = performance.now() - start
  const samples = path?.getAttribute('d')?.match(/[ML]/g)?.length ?? 0
  return { milliseconds, samples, length }
}

function updateReaderFigure(spec: unknown) {
  flushSync(() => root.render(<ReaderFigure key={count} spec={spec} />))
}

Object.assign(window, { showReaderFigure, updateReaderFigure })
document.documentElement.dataset.theme = new URLSearchParams(location.search).get('theme') === 'dark' ? 'graph-night' : 'graph'
showReaderFigure(fixtures.valid[0])
