import {act, type ReactNode} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {authGeneration, publishAuth} from '../../../src/data/authBoundary'
import {
  GrantReview, SharedView, readLayout, type Layout, type Placement, type Projection,
  type SharedViewProps, type ViewGrant, type ViewPackage,
} from '../../../src/features/widgets'
import {readFileSync} from 'node:fs'

const css = readFileSync('src/features/widgets/widgets.css', 'utf8')

const tree: Layout = {version: 1, root: {kind: 'column', children: [
  {kind: 'text', field: 'slope'}, {kind: 'plot', field: 'slope'},
  {kind: 'stepper'}, {kind: 'slider'}, {kind: 'compare', left: 'slope', right: 'baseline'},
  {kind: 'table'},
]}}
const view: ViewPackage = {
  id: 'slope', revision: 2, digest: 'a'.repeat(64), layout: JSON.stringify(tree),
  calculation: JSON.stringify({version: 1, inputs: {x: {shape: 'series', unit: 'none', nullable: true}},
    expression: {op: 'map', series: {op: 'read', name: 'x'}, body: {
      op: 'mul', left: {op: 'item'}, right: {op: 'literal', unit: 'none', value: 2},
    }}}),
}
const data: Projection = {
  source: 'Synthetic slope', period: 'Three samples', asOf: '14:25 UTC',
  labels: ['x = 1', 'x = 2', 'x = 3'],
  series: [
    {field: 'slope', label: 'Slope', unit: 'none', values: [2, 4, null]},
    {field: 'baseline', label: 'Reference', unit: 'none', values: [1, 1, 1]},
  ],
}
let container: HTMLDivElement, root: Root
let revoke: AbortController
let allowed: boolean, changed: EventTarget

function grant(placement: Placement): ViewGrant {
  return {
    placement, slot: 'one', owner: 'owner-a', generation: authGeneration(), digest: view.digest,
    purpose: 'Explore', period: data.period, source: data.source,
    fields: data.series.map(({field, unit}) => ({field, unit})),
    expiresAt: Date.now() + 60_000, revoked: revoke.signal, authorized: () => allowed,
    subscribe(listener) {
      changed.addEventListener('mask', listener)
      return () => changed.removeEventListener('mask', listener)
    },
  }
}

function props(placement: Placement = 'tutor'): SharedViewProps {
  return {placement, slot: 'one', data, view, grant: grant(placement),
    remove: vi.fn(), inspect: vi.fn(), addToDraft: vi.fn()}
}

function host(p: SharedViewProps) {
  switch (p.placement) {
    case 'run': return <article><SharedView {...p}/><button>Stop</button><button>Pause</button></article>
    case 'goal': return <article><h2>Daily goal</h2><SharedView {...p}/><button>History</button></article>
    case 'tutor': return <article><p>Tangent slope is twice x.</p><SharedView {...p}/><button>Citations</button></article>
  }
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  history.replaceState(null, '', '/?flags=customViews')
  publishAuth({id: 'owner-a'})
  root = createRoot(container = document.createElement('div'))
  document.body.append(container)
  changed = new EventTarget()
  revoke = new AbortController()
  allowed = true
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  publishAuth(null)
  history.replaceState(null, '', '/')
  document.documentElement.removeAttribute('data-theme')
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const render = async (node: ReactNode) => act(async () => root.render(node))
const button = (name: string) => [...container.querySelectorAll('button')].find(
  el => el.textContent === name || el.getAttribute('aria-label') === name)
async function click(name: string) {
  const target = button(name)
  expect(target, name).toBeDefined()
  await act(async () => target!.click())
}

describe('OS-L79 closed layout contract', () => {
  it('accepts 40 nodes and rejects 41, excessive nesting, extra keys and duplicate keys', () => {
    const many = (count: number) => JSON.stringify({version: 1, root: {kind: 'column',
      children: Array(count).fill({kind: 'text', field: 'slope'})}})
    expect(readLayout(many(39), data)).not.toBeNull()
    expect(readLayout(many(40), data)).toBeNull()
    let child: unknown = {kind: 'table'}
    for (let i = 0; i < 8; i++) child = {kind: 'column', children: [child]}
    expect(readLayout(JSON.stringify({version: 1, root: child}), data)).toBeNull()
    expect(readLayout('{"version":1,"version":1,"root":{"kind":"table"}}', data)).toBeNull()
    for (const invalid of [
      {kind: 'script'}, {kind: 'plot', field: 'slope', href: 'https://invalid.example/'},
      {kind: 'table', onClick: 'remove'}, {kind: 'slider', max: 1000}, {kind: 'column', children: []},
      {kind: 'text', field: 'foreign'}, {kind: 'compare', left: 'slope', right: 'slope'},
    ]) expect(readLayout(JSON.stringify({version: 1, root: invalid}), data)).toBeNull()
  })

  it('requires labels, numeric plots, compatible comparisons, alignment and typed values', () => {
    for (const replacement of [
      {label: '  '}, {unit: undefined}, {unit: 'meters'}, {unit: 'boolean', values: [true, false, null]},
      {field: 'baseline'}, {values: [1, 2]}, {values: [1, Infinity, null]},
    ]) {
      const series = [{...data.series[0], ...replacement}, data.series[1]] as Projection['series']
      expect(readLayout(view.layout, {...data, series})).toBeNull()
    }
    expect(readLayout(view.layout, {...data, labels: ['', 'two', 'three']})).toBeNull()
  })
})

describe('OS-L79 one package in three trusted hosts', () => {
  it.each(['goal', 'run', 'tutor'] as const)('uses the same values in the %s chart, table and reading order', async placement => {
    const p = props(placement)
    await render(host(p))
    expect(container.querySelector('figcaption')?.textContent).toBe('Slope (unitless)')
    const marks = [...container.querySelectorAll('figure li button')].map(el => el.textContent?.split(' · ')[1])
    const cells = [...container.querySelectorAll('tbody tr:nth-child(2) td')].map(el => el.textContent)
    expect(marks).toEqual(['2 unitless', '4 unitless', 'Unknown'])
    expect(marks).toEqual(cells)
    expect(container.querySelector('caption')?.textContent).toContain('Synthetic slope · Three samples · Updated 14:25 UTC')
    await click('Inspect x = 2 · 4 unitless')
    expect(p.inspect).toHaveBeenCalledWith(1)
    await click('View as table')
    expect(container.querySelector('figure')).toBeNull()
    await click('Inspect source for x = 2')
    expect(p.inspect).toHaveBeenLastCalledWith(1)
    expect(button('Use result') !== undefined).toBe(placement === 'tutor')
    await click('Remove view')
    expect(p.remove).toHaveBeenCalledOnce()
    expect(container.querySelector('.shared-widget')).toBeNull()
    expect(button({goal: 'History', run: 'Stop', tutor: 'Citations'}[placement])).toBeDefined()
  })

  it('keeps controls local and bounded, announces changes and requires confirmed Tutor insertion', async () => {
    const p = props()
    await render(host(p))
    expect(button('Previous sample')!.disabled).toBe(true)
    await click('Next sample')
    const range = container.querySelector('input[type=range]') as HTMLInputElement
    expect(range.value).toBe('1')
    const summary = 'x = 2 · Slope 4 unitless · Reference 1 unitless'
    expect(container.querySelector('[role=status]')?.textContent).toBe(summary)
    expect(range.getAttribute('aria-valuetext')).toBe(summary)
    await click('Use result')
    await click('Cancel')
    expect(p.addToDraft).not.toHaveBeenCalled()
    await click('Use result')
    await click('Add to draft')
    expect(p.addToDraft).toHaveBeenCalledExactlyOnceWith(summary)
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(range, '400')
      range.dispatchEvent(new Event('input', {bubbles: true}))
    })
    expect(button('Next sample')!.disabled).toBe(true)
    expect(range.getAttribute('aria-valuetext')).toContain('Slope Unknown')
    expect(p.inspect).not.toHaveBeenCalled()
    expect(p.addToDraft).toHaveBeenCalledOnce()
  })

  it.each(['graph', 'graph-night'])('inherits %s tokens and wraps with double-size text without fixed row heights', async theme => {
    document.documentElement.dataset.theme = theme
    container.style.fontSize = '200%'
    const sheet = readFileSync('src/styles/palette.css', 'utf8') + css
    await render(<><style>{sheet}</style>{host(props())}</>)
    const palette = getComputedStyle(document.documentElement)
    expect(palette.getPropertyValue('--text-primary').trim()).toBe(theme === 'graph' ? '#141413' : '#faf9f5')
    expect(palette.getPropertyValue('--bg-card').trim()).toBe(theme === 'graph' ? '#ffffff' : '#30302e')
    expect(getComputedStyle(container.querySelector('.shared-widget')!).overflowWrap).toBe('anywhere')
    expect(container.querySelector('table')?.closest('[data-theme]')?.getAttribute('data-theme')).toBe(theme)
    expect(container.querySelector('.shared-widget')?.parentElement?.parentElement?.style.fontSize).toBe('200%')
    expect(css).toContain('var(--text-primary)')
    expect(css).toContain('var(--bg-card)')
    expect(css).toContain('overflow-wrap: anywhere')
    expect(css).toContain('flex-wrap: wrap')
    expect(css).not.toMatch(/overflow:\s*hidden|white-space:\s*nowrap|(?:^|\s)height:/u)
  })
})

describe('OS-L79 disclosure, fallback and review', () => {
  it('falls back to an approved table for invalid and newer layouts, off retains remove', async () => {
    const p = props()
    for (const layout of ['{"version":2,"root":{"kind":"table"}}', '{"version":1,"root":{"kind":"html"}}']) {
      await render(host({...p, view: {...view, layout}}))
      expect(container.querySelector('table')).not.toBeNull()
      expect(button('Use result')).toBeUndefined()
    }
    history.replaceState(null, '', '/?flags=-customViews')
    await render(host(p))
    expect(container.querySelector('table')).not.toBeNull()
    expect(button('Next sample')).toBeUndefined()
    expect(container.querySelector('details')).toBeNull()
    await click('Remove view')
    expect(p.remove).toHaveBeenCalledOnce()
  })

  it('distinguishes failed calculation, empty projection and missing labels', async () => {
    const p = props()
    await render(host({...p, data: 'unknown'}))
    expect(container.querySelector('[role=status]')?.textContent).toBe('Unknown')
    expect(container.querySelector('table')).toBeNull()
    await render(host({...p, data: {...data, labels: [], series: data.series.map(s => ({...s, values: []}))}}))
    expect(container.querySelector('[role=status]')?.textContent).toBe('No values yet')
    await render(host({...p, data: {...data, labels: ['', 'two', 'three']}}))
    expect(container.innerHTML).not.toContain('Synthetic slope')
  })

  it('suppresses chart, table, source, draft and accessibility values on mask and revocation', async () => {
    const p = props()
    await render(host(p))
    await click('Next sample')
    await click('Use result')
    const assertMasked = () => {
      expect(container.innerHTML).not.toMatch(/unitless|Synthetic slope|x = 2|Reference|<figure|<table|<input|<pre/)
      expect(button('Add to draft')).toBeUndefined()
      expect(button('Citations')).toBeDefined()
      expect(p.addToDraft).not.toHaveBeenCalled()
    }
    await act(async () => { allowed = false; changed.dispatchEvent(new Event('mask')) })
    assertMasked()
    await act(async () => { allowed = true; changed.dispatchEvent(new Event('mask')) })
    expect(button('Previous sample')!.disabled).toBe(true)
    expect(button('Add to draft')).toBeUndefined()
    await act(async () => revoke.abort())
    assertMasked()
    await click('Remove view')
    expect(p.remove).toHaveBeenCalledOnce()
  })

  it('purges on switch and does not restore an older generation on return', async () => {
    const p = props('run')
    await render(host(p))
    await act(async () => publishAuth({id: 'owner-b'}))
    expect(container.innerHTML).not.toContain('Synthetic slope')
    expect(button('Remove view')).toBeUndefined()
    expect(button('Stop')).toBeDefined()
    await act(async () => publishAuth({id: 'owner-a'}))
    expect(button('Next sample')).toBeUndefined()
  })

  it('closes access at expiry without an unrelated render', async () => {
    vi.useFakeTimers()
    const p = props()
    await render(host(p))
    expect(container.querySelector('table')).not.toBeNull()
    await act(async () => { vi.advanceTimersByTime(60_000) })
    expect(container.innerHTML).not.toContain('Synthetic slope')
  })

  it('rejects wrong bindings, denied, changed scope, stale or foreign grants before fallback', async () => {
    const p = props('run')
    for (const mismatch of [
      {digest: 'f'.repeat(64)}, {owner: 'owner-b'}, {generation: -1}, {expiresAt: 0},
      {placement: 'goal' as const}, {slot: 'two'}, {authorized: () => false},
      {period: 'Two days'}, {source: 'Wrong'}, {fields: p.grant.fields.slice(1)},
    ]) {
      await render(host({...p, grant: {...p.grant, ...mismatch}}))
      expect(container.innerHTML).not.toContain('Synthetic slope')
      expect(container.querySelector('table')).toBeNull()
      expect(button('Stop')).toBeDefined()
    }
  })

  it('checks access again when inspecting, handing off or rolling back', async () => {
    const p = props()
    const old = {...view, revision: 1, digest: 'd'.repeat(64)}
    const rollback = vi.fn()
    const previous = {view: old, grant: {...p.grant, digest: old.digest}, rollback}
    await render(host({...p, previous}))
    await click('Use result')
    allowed = false
    await click('Inspect x = 2 · 4 unitless')
    await click('Roll back to v1')
    await click('Add to draft')
    expect(p.inspect).not.toHaveBeenCalled()
    expect(rollback).not.toHaveBeenCalled()
    expect(p.addToDraft).not.toHaveBeenCalled()
    allowed = true
    await render(host({...p, previous}))
    await click('Roll back to v1')
    expect(rollback).toHaveBeenCalledOnce()
    await render(host({...p, previous: {...previous, grant: {...previous.grant, authorized: () => false}}}))
    expect(button('Roll back to v1')).toBeUndefined()
  })

  it('previews synthetic data and exposes source in plain text before a host decision', async () => {
    const decide = vi.fn()
    const proposal = {...view, calculation: '<button type="submit">fake</button>'}
    const review = grant('goal')
    const show = (passed: number) => render(<GrantReview placement="goal" slot="one" view={proposal}
      review={review} fixture={data} tests={{total: 2, passed}} decide={decide}/>)
    await show(1)
    expect(button('Allow and attach')?.disabled).toBe(true)
    expect(button('fake')).toBeUndefined()
    expect(container.querySelector('pre')?.textContent).toBe(proposal.calculation)
    expect(container.textContent).toContain('Sample data only')
    expect(button('Use result')).toBeUndefined()
    expect(button('Inspect source for x = 1')).toBeUndefined()
    await show(2)
    await click('Next sample')
    expect(decide).not.toHaveBeenCalled()
    await click('Allow and attach')
    expect(decide).toHaveBeenCalledExactlyOnceWith('allow', proposal.digest)
    expect(container.textContent).toBe('')
  })

  it('allows denying a broken preview without attaching', async () => {
    const decide = vi.fn()
    await render(<GrantReview placement="goal" slot="one" view={{...view, layout: 'bad'}}
      review={grant('goal')} fixture={data} tests={{total: 2, passed: 2}} decide={decide}/>)
    expect(button('Allow and attach')?.disabled).toBe(true)
    await click('Deny')
    expect(decide).toHaveBeenCalledExactlyOnceWith('deny', view.digest)
  })
})
