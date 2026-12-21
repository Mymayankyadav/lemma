import {useCallback, useLayoutEffect, useRef} from 'react'
import {useMoneyLocked} from '../../features/money/appLock'
import {useMoneyPrivacy} from '../../features/money/components'
import {amountsRevealed, useAmountsRevealed} from '../../features/money/amountReveal'
import {authGeneration} from '../authBoundary'

/** Pass this live predicate to the trusted host, never to a calculation.
 * Outside a Money provider a private result needs an explicit visit-wide reveal.
 * Losing the screen, lock state or account invalidates even an in-flight read.
 */
export function useMoneyMeasureVisibility(): () => boolean {
  const locked = useMoneyLocked()
  const {hidden} = useMoneyPrivacy()
  const revealed = useAmountsRevealed()
  const generation = authGeneration()
  const current = useRef<(() => boolean) | null>(null)
  useLayoutEffect(() => {
    current.current = () => generation === authGeneration() && document.visibilityState === 'visible' &&
      !locked && (revealed ? amountsRevealed() : !hidden)
    return () => { current.current = null }
  }, [generation, locked, hidden, revealed])
  return useCallback(() => current.current?.() === true, [])
}
