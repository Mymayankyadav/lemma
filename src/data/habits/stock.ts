import { measures } from './registry'

// Explicit servings are owner-confirmed count observations. Keep the projection
// local to Inventory so generic check-in grants never include these facts.
export const servingDescriptor = Object.freeze({
  ...measures['manual.checkins'],
  measure_id: 'manual.checkins',
  unit: 'count',
  windows: ['week'],
  source: 'stock.servings',
} as const)
