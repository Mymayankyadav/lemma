import { beforeEach, describe, expect, it, vi } from 'vitest'
import { drainMoneyIntake, moneyIntakeStatus, openMoneyUpi, reconcileMoneyIntake, setMoneyIntake } from '../../../../src/platform/money'

const fixtures = vi.hoisted(() => ({
  owner: 'first-owner',
  generation: 1,
  native: {
    moneyIntakePending: vi.fn(), moneyIntakeAck: vi.fn(), moneyIntakeStatus: vi.fn(), moneyIntakeReconcile: vi.fn(),
    moneyIntakeSet: vi.fn(), openMoneyNotificationSettings: vi.fn(), moneyOpenUpi: vi.fn(),
  },
  loadBridge: vi.fn(),
  checked: vi.fn(),
  rpc: vi.fn(),
}))

vi.mock('../../../../src/flags', () => ({ isFlagOn: () => true }))
vi.mock('../../../../src/platform/native', () => ({ isNative: () => true }))
vi.mock('../../../../src/platform/bridge', () => ({ lemmaNative: async () => {
  await fixtures.loadBridge()
  return fixtures.native
} }))
vi.mock('../../../../src/data/mode', () => ({ getMode: () => 'live' }))
vi.mock('../../../../src/data/authBoundary', () => ({
  authOwner: () => fixtures.owner,
  authGeneration: () => fixtures.generation,
}))
vi.mock('../../../../src/data/money/session', async importOriginal => ({
  ...await importOriginal<typeof import('../../../../src/data/money/session')>(),
  getMoneyOwnerSession: fixtures.checked,
}))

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
    fixtures.native.moneyIntakeStatus.mockReset()
    fixtures.native.moneyIntakeReconcile.mockReset().mockResolvedValue(undefined)
    fixtures.native.moneyIntakeSet.mockReset().mockResolvedValue(undefined)
    fixtures.native.openMoneyNotificationSettings.mockReset().mockResolvedValue(undefined)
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

  it('discards the previous owner’s coverage read after an account switch', async () => {
    const nativeRead = deferred()
    fixtures.native.moneyIntakeStatus.mockReturnValueOnce(nativeRead.promise)
    const status = moneyIntakeStatus()
    const rejected = expect(status).rejects.toThrow('The signed-in account changed')
    await vi.waitFor(() => expect(fixtures.native.moneyIntakeStatus).toHaveBeenCalledWith({ ownerId: 'first-owner' }))
    fixtures.owner = 'second-owner'
    fixtures.generation++
    nativeRead.resolve({ storageError: true, overflow: true, reconciliationId: 'previous-marker' })
    await rejected
  })

  it('binds statement reconciliation to the current owner and the reviewed coverage marker', async () => {
    fixtures.native.moneyIntakePending.mockResolvedValue(empty())
    await reconcileMoneyIntake('reviewed-marker')
    expect(fixtures.native.moneyIntakeReconcile).toHaveBeenCalledWith({ ownerId: 'first-owner', reconciliationId: 'reviewed-marker' })
  })

  it.each(['sms', 'notification'] as const)('disables only %s without asking for another source’s permission', async source => {
    fixtures.native.moneyIntakeStatus.mockResolvedValue({ smsPermission: 'denied', notificationAccess: false })
    fixtures.native.moneyIntakePending.mockResolvedValue(empty())
    await setMoneyIntake(source, false)
    expect(fixtures.native.moneyIntakeSet).toHaveBeenCalledExactlyOnceWith({ ownerId: 'first-owner', source, enabled: false })
    expect(fixtures.native.moneyIntakeStatus).not.toHaveBeenCalled()
    expect(fixtures.native.openMoneyNotificationSettings).not.toHaveBeenCalled()
  })

  it('opens notification permission settings only for the notification opt-in', async () => {
    fixtures.native.moneyIntakeStatus.mockResolvedValue({ notificationAccess: false })
    fixtures.native.moneyIntakePending.mockResolvedValue(empty())
    await setMoneyIntake('sms', true)
    expect(fixtures.native.moneyIntakeStatus).not.toHaveBeenCalled()
    await setMoneyIntake('notification', true)
    expect(fixtures.native.moneyIntakeSet).toHaveBeenNthCalledWith(2, { ownerId: 'first-owner', source: 'notification', enabled: true })
    expect(fixtures.native.openMoneyNotificationSettings).toHaveBeenCalledTimes(1)
  })
})

it('refuses a UPI launch when confirmation expires while loading the Android bridge', async () => {
  const loaded = deferred()
  fixtures.loadBridge.mockReturnValueOnce(loaded.promise)
  fixtures.native.moneyOpenUpi.mockReset().mockResolvedValue({ opened: true })
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
  try {
    const handoff = openMoneyUpi('upi://pay?fixture', { alreadyUnlocked: true, expiresAt: 1100 })
    clock.mockReturnValue(1100)
    loaded.resolve(undefined)
    await expect(handoff).resolves.toEqual({ opened: false })
    expect(fixtures.native.moneyOpenUpi).not.toHaveBeenCalled()
  } finally { clock.mockRestore() }
})
