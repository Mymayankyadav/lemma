import type { BrowserViewStepV2 } from '../../src/contracts/index.ts'

/** Check the untagged target union and mark requirements after wire shape validation. */
export function validateBrowserViewStepSemantics(wire: unknown): boolean {
  const step = wire as BrowserViewStepV2
  if (step.kind !== 'annotate') return true

  return step.marks.every(({ type, target, n, label }) => {
    const { element_id, capture_id, rect } = target
    const exactTarget = element_id === undefined
      ? capture_id !== undefined && rect !== undefined
      : capture_id === undefined && rect === undefined
    return exactTarget && (type !== 'pin' || n !== undefined) && (type !== 'label' || label !== undefined)
  })
}
