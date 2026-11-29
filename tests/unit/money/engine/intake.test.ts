import { beforeEach, describe, expect, it, vi } from 'vitest'
import { drainMoneyIntake } from '../../../../src/platform/money'

const fixtures = vi.hoisted(() => ({
  owner: 'first-owner',
  generation: 1,
  native: { moneyIntakePending: vi.fn(), moneyIntakeAck: vi.fn() },
  checked: vi.fn(),
  rpc: vi.fn(),
}))

vi.mock('../../../../src/flags', () => ({ isFlagOn: () => true }))
vi.mock('../../../../src/platform/native', () => ({ isNative: () => true }))
vi.mock('../../../../src/platform/bridge', () => ({ lemmaNative: async () => fixtures.native }))
vi.mock('../../../../src/data/mode', () => ({ getMode: () => 'live' }))
vi.mock('../../../../src/data/authBoundary', () => ({
  authOwner: () => fixtures.owner,
  authGeneration: () => fixtures.generation,
}))
vi.mock('../../../../src/data/money/session', () => ({ getMoneyOwnerSession: fixtures.checked }))

function deferred() {
  let resolve!: (value: unknown) => void
  const promise = new Promise<unknown>(res => { resolve=res })
  return { promise, resolve }
}

const pending = (id: string) => ({ ownerId: fixtures.owner, items: [{ id }] })
const empty = () => ({ ownerId: fixtures.owner, items: [] })

describe('owner-bound Money alert draining', () => {
  beforeEach(() => {
    fixtures.owner='first-owner'
    fixtures.generation=1
    fixtures.native.moneyIntakePending.mockReset()
    fixtures.native.moneyIntakeAck.mockReset().mockResolvedValue(undefined)
    fixtures.rpc.mockReset().mockResolvedValue({data:{acceptedIds:['record']},error:null})
    fixtures.checked.mockReset().mockImplementation(async () => ({
      owner: fixtures.owner,
      assertCurrent: () => undefined,
      client: { rpc: fixtures.rpc },
    }))
  })

  it('keeps an alert signal received in flight when the first read is empty', async () => {
    const first = deferred()
    fixtures.native.moneyIntakePending.mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(pending('record')).mockResolvedValue(empty())
    const drain=drainMoneyIntake()
    await vi.waitFor(() => expect(fixtures.native.moneyIntakePending).toHaveBeenCalledTimes(1))
    expect(drainMoneyIntake()).toBe(drain)
    first.resolve(empty())
    await drain
    expect(fixtures.rpc).toHaveBeenCalledWith('money_ingest_alerts',{p:{ownerId:'first-owner',items:[{id:'record'}]}})
    expect(fixtures.native.moneyIntakeAck).toHaveBeenCalledWith({ownerId:'first-owner',ids:['record']})
  })

  it('abandons captured items if the owner changes before the checked session arrives', async () => {
    const auth = deferred()
    fixtures.checked.mockReturnValueOnce(auth.promise)
    fixtures.native.moneyIntakePending.mockResolvedValueOnce(pending('old')).mockResolvedValue(empty())
    const drain = drainMoneyIntake()
    await vi.waitFor(() => expect(fixtures.checked).toHaveBeenCalledTimes(1))
    fixtures.owner='second-owner'
    fixtures.generation++
    auth.resolve({ owner:fixtures.owner, assertCurrent:()=>undefined, client:{rpc:fixtures.rpc} })
    await drain
    expect(fixtures.rpc).not.toHaveBeenCalled()
    expect(fixtures.native.moneyIntakeAck).not.toHaveBeenCalled()
  })
})
