import type { BrowserViewStepV2 } from '../../src/contracts/index.ts'

/** Check the untagged target union after wire shape validation. */
export function validateBrowserViewStepSemantics(wire: unknown): boolean {
  const step = wire as BrowserViewStepV2
  if (step.kind !== 'annotate') return true

  return step.marks.every(({ target: { element_id, capture_id, rect } }) =>
    element_id === undefined
      ? capture_id !== undefined && rect !== undefined
      : capture_id === undefined && rect === undefined
  )
}
