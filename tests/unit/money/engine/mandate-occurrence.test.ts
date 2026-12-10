import { expect, it } from 'vitest'
import { moneyInsights } from '../../../../supabase/functions/money-engine/insights'

const on = '2026-11-24'
const mandate = { merchant: 'Campus subscription', kind: 'purchase', method: 'nach' }
const previous = [1, 2, 3, 4, 5].map(day => ({
  ...mandate, id: `older-${day}`, on: `2026-10-0${day}`, amountMinor: -10000,
}))

it.each([
  ['later by one microsecond', '08:00:00.123461Z', '13:30:00.123460+05:30', true],
  ['earlier by one microsecond', '08:00:00.123459Z', '13:30:00.123460+05:30', false],
  ['equal instants with different offsets', '08:00:00.12346Z', '13:30:00.123460+05:30', false],
  ['known time after a date-only payment', '08:00:00Z', undefined, true],
  ['date-only increase before a timed payment', undefined, '13:30:00+05:30', false],
] as const)('orders same-day mandate payments with %s', (_, highTime, regularTime, warn) => {
  // The high payment sorts first by ID, including when both recorded instants are equal.
  const high = { ...mandate, id: 'a', on, occurredAt: highTime && `${on}T${highTime}`, amountMinor: -15000 }
  const regular = { ...mandate, id: 'z', on, occurredAt: regularTime && `${on}T${regularTime}`, amountMinor: -10000 }
  const alerts = moneyInsights({ id: 'job', owner: 'owner', watermark: 'wm', entries: [...previous, regular, high] })
    .filter(row => row.label === 'Recurring payment amount increased')
  expect(alerts.map(row => row.refId)).toEqual(warn ? [high.id] : [])
})
