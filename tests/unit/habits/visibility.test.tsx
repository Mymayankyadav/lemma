import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {MemoryRouter} from 'react-router'
import {expect, it, vi} from 'vitest'
import {publishAuth} from '../../../src/data/authBoundary'
import {useMoneyMeasureVisibility} from '../../../src/data/money/measureVisibility'
import {MoneyPrivacyProvider, useMoneyPrivacy} from '../../../src/features/money/components'

it('invalidates the host visibility predicate on concealment, background, owner switch and unmount', async () => {
  const original = window.location.href
  window.history.replaceState(null, '', '/?demo=0&flags=money,habitGoals')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  let visible!: () => boolean
  let hide!: () => void
  function Probe() {
    visible = useMoneyMeasureVisibility()
    hide = useMoneyPrivacy().conceal
    return null
  }
  const root = createRoot(document.createElement('div'))
  const mount = async (key: string) => act(async () => root.render(
    <MemoryRouter><MoneyPrivacyProvider key={key} blur={false}><Probe/></MoneyPrivacyProvider></MemoryRouter>,
  ))
  try {
    publishAuth({id: 'synthetic-a'})
    await mount('first')
    const first = visible
    expect(first()).toBe(true)
    state.mockReturnValue('hidden')
    expect(first()).toBe(false)
    state.mockReturnValue('visible')
    await act(async () => hide())
    expect(first()).toBe(false)
    await mount('second')
    expect(first()).toBe(false)
    expect(visible()).toBe(true)
    publishAuth({id: 'synthetic-b'})
    expect(visible()).toBe(false)
  } finally {
    await act(async () => root.unmount())
    publishAuth(null)
    window.history.replaceState(null, '', original)
    state.mockRestore()
    vi.unstubAllGlobals()
  }
  expect(visible()).toBe(false)
})
