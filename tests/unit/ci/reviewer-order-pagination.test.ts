import {expect, it} from 'vitest'
// @ts-expect-error CI runs this module as plain ESM.
import {reviewerOrderIds} from '../../../scripts/ci/board.mjs'

it.each([1, 300, 301])('retains the existing reviewer order at position %i', async rank => {
  const orderId = 'R-OS-L6-aaaaaaa-1'
  const orders = Array.from({length: rank - 1}, (_, index) => ({
    title: `R-OS-F${index + 1}-bbbbbbb-1 · reviewer · OS-F${index + 1}`,
  }))
  orders.push({title: `${orderId} · reviewer · OS-L6`})
  const requestedPages: number[] = []
  const ids = await reviewerOrderIds(async (_method: string, path: string) => {
    const {searchParams} = new URL(path, 'https://fixture.invalid')
    const page = Number(searchParams.get('page'))
    const size = Number(searchParams.get('per_page'))
    requestedPages.push(page)
    return orders.slice((page - 1) * size, page * size)
  })
  expect(ids.has(orderId)).toBe(true)
  expect(requestedPages.length).toBeLessThanOrEqual(Math.ceil(rank / 100) + 1)
})
