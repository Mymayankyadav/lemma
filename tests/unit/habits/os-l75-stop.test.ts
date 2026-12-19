// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {authGeneration, authOwner, publishAuth} from '../../../src/data/authBoundary'
import {approveMeasure, type MeasureScope} from '../../../src/data/habits'
import {nativeLocalMeasures, refreshNativeMeasures, stopNativeWorkflowMeasures} from '../../../src/data/habits/native'

const fake = vi.hoisted(() => ({session: vi.fn(), key: vi.fn(), rpc: vi.fn()}))
vi.mock('../../../src/data/money/session', () => ({getMoneyOwnerSession: fake.session, moneySessionKey: fake.key}))
const owner = 'synthetic-owner'
const identity = {owner, sessionId: 'synthetic-session'}
const workflow: MeasureScope = {measure_id: 'device.app_seconds', unit: 'seconds', alias: 'activity',
  start_on: '2026-12-10', end_on: '2026-12-11', zone: 'UTC', window: 'day',
  purpose: 'workflow', placement: 'run', binding: 'a'.repeat(64)}
const goal: MeasureScope = {...workflow, purpose: 'goal', placement: 'goal'}
const widget: MeasureScope = {...workflow, measure_id: 'site.visits', unit: 'count', purpose: 'widget', placement: 'today'}
const envelope = (result: Record<string, unknown>) => ({protocol_version: 1, ...identity, ok: true, ...result})
const reading = (unit: string) => envelope({reading: {coverage: 'complete', unit, value: 7, as_of: Date.now(), version: 'v1'}})
const confirmed = () => envelope({stopped: true})
const stop = () => stopNativeWorkflowMeasures(owner, authGeneration())
type Message = {action: string; scope?: MeasureScope; grant?: string}
let send: ReturnType<typeof vi.fn<(plugin: string, method: string, message: Message) => Promise<unknown>>>
const actions = () => send.mock.calls.map(([, , request]) => request.action)
const deferred = <T>() => {
  let resolve!: (response: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return {promise, resolve}
}
async function approve(scope: MeasureScope = workflow) {
  const result = await approveMeasure(scope, Date.now() + 60_000)
  if (!result.approved) throw Error(result.coverage)
  return result.access
}
beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  history.replaceState(null, '', '/lemma/?flags=habitGoals,workflows')
  publishAuth({id: owner})
  fake.key.mockImplementation(() => [authGeneration(), authOwner(), identity.sessionId].join('/'))
  fake.session.mockReset().mockImplementation(async () =>
    ({...identity, generation: authGeneration(), client: {rpc: fake.rpc}, assertCurrent: vi.fn()}))
  fake.rpc.mockClear()
  let counter = 0
  send = vi.fn(async (_plugin: string, _method: string, message: Message): Promise<unknown> => {
    switch (message.action) {
      case 'availability': return envelope({measures: ['device.app_seconds', 'site.visits']})
      case 'approve': return envelope({grant: 'permit-' + ++counter})
      case 'read': return reading(message.scope!.unit)
      case 'remove': return envelope({removed: true})
      case 'stop_workflow': return confirmed()
      default: throw Error('Unexpected action')
    }
  })
  vi.stubGlobal('Capacitor', {isNativePlatform: () => true, getPlatform: () => 'android',
    PluginHeaders: [{name: 'LemmaNative', methods: []}, {name: 'LemmaLife', methods: [{name: 'localMeasure', rtype: 'promise'}]}],
    Plugins: {}, nativePromise: send})
  vi.stubGlobal('androidBridge', {postMessage: vi.fn()})
})
afterEach(() => {
  publishAuth(null)
  vi.unstubAllGlobals()
  history.replaceState(null, '', '/lemma/')
  expect(fake.rpc).not.toHaveBeenCalled()
})

it('sends one owner-scoped Stop without discovery after rollback, following one session await', async () => {
  history.replaceState(null, '', '/lemma/?flags=-habitGoals,-workflows')
  const pending = stop()
  expect(send).not.toHaveBeenCalled()
  await Promise.resolve()
  expect(send.mock.calls).toEqual([['LemmaLife', 'localMeasure',
    {protocol_version: 1, ...identity, action: 'stop_workflow'}]])
  expect(fake.session).toHaveBeenCalledOnce()
  expect(await pending).toBe(true)
})

it('blocks the old workflow immediately, leaves goals and widgets intact, and requires new approval', async () => {
  const existing = await approve()
  const keepGoal = await approve(goal)
  const keepWidget = await approve(widget)
  expect(await existing.read()).toMatchObject({coverage: 'complete', value: 7})
  const ack = deferred<unknown>()
  send.mockReturnValueOnce(ack.promise)
  const pending = stop()
  expect(await existing.read()).toEqual({coverage: 'denied'})
  expect(await nativeLocalMeasures.read(identity, workflow, 'permit-1')).toEqual({coverage: 'denied'})
  expect(actions().filter(action => action === 'read')).toHaveLength(1)
  expect(await keepGoal.read()).toMatchObject({coverage: 'complete', unit: 'seconds'})
  expect(await keepWidget.read()).toMatchObject({coverage: 'complete', unit: 'count'})
  ack.resolve(confirmed())
  expect(await pending).toBe(true)
  const fresh = await approve()
  expect(await fresh.read()).toMatchObject({coverage: 'complete', value: 7})
  expect(await existing.read()).toEqual({coverage: 'denied'})
  expect(await existing.remove()).toBe(true)
})

it('ignores foreign owners and stale generations without disturbing current workflow reads', async () => {
  const existing = await approve()
  expect(await stopNativeWorkflowMeasures('another-owner', authGeneration())).toBe(false)
  expect(await stopNativeWorkflowMeasures(owner, authGeneration() - 1)).toBe(false)
  expect(await existing.read()).toMatchObject({coverage: 'complete'})
  expect(actions()).not.toContain('stop_workflow')
})

it('rejects unknown, mismatched and manually withdrawn workflow permits before native dispatch', async () => {
  expect(await nativeLocalMeasures.read(identity, workflow, 'unknown')).toEqual({coverage: 'denied'})
  const existing = await approve()
  expect(await nativeLocalMeasures.read(identity, {...workflow, binding: 'b'.repeat(64)}, 'permit-1'))
    .toEqual({coverage: 'denied'})
  expect(await nativeLocalMeasures.read({...identity, owner: 'another-owner'}, workflow, 'permit-1'))
    .toEqual({coverage: 'denied'})
  expect(await existing.remove()).toBe(true)
  expect(await nativeLocalMeasures.read(identity, workflow, 'permit-1')).toEqual({coverage: 'denied'})
  expect(actions()).not.toContain('read')
})

it('cancels a workflow approval waiting for discovery', async () => {
  const discovery = deferred<unknown>()
  send.mockReturnValueOnce(discovery.promise)
  const attempt = approveMeasure(workflow, Date.now() + 60_000)
  await vi.waitFor(() => expect(actions()).toEqual(['availability']))
  expect(await stop()).toBe(true)
  discovery.resolve(envelope({measures: ['device.app_seconds']}))
  expect(await attempt).toEqual({approved: false, coverage: 'denied'})
  expect(actions()).toEqual(['availability', 'stop_workflow'])
})

it('checks the window again after resolving the session and before the native approval call', async () => {
  expect(await refreshNativeMeasures()).toBe(true)
  const attempt = nativeLocalMeasures.approve(identity, workflow, Date.now() + 60_000)
  expect(await stop()).toBe(true)
  expect(await attempt).toBeNull()
  expect(actions()).toEqual(['availability', 'stop_workflow'])
})

it('ignores a late approval without registering a new permit', async () => {
  expect(await refreshNativeMeasures()).toBe(true)
  const late = deferred<unknown>()
  send.mockReturnValueOnce(late.promise)
  const attempt = approveMeasure(workflow, Date.now() + 60_000)
  await vi.waitFor(() => expect(actions()).toContain('approve'))
  expect(await stop()).toBe(true)
  late.resolve(envelope({grant: 'late'}))
  expect(await attempt).toMatchObject({approved: false})
  expect(await nativeLocalMeasures.read(identity, workflow, 'late')).toEqual({coverage: 'denied'})
  expect(actions()).not.toContain('read')
})

it('discards a native read already in flight on Stop', async () => {
  const existing = await approve()
  const late = deferred<unknown>()
  send.mockReturnValueOnce(late.promise)
  const attempt = existing.read()
  await vi.waitFor(() => expect(actions()).toContain('read'))
  expect(await stop()).toBe(true)
  late.resolve(reading('seconds'))
  expect(await attempt).toEqual({coverage: 'denied'})
})

it('retains local invalidation even if the phone is absent, unavailable or rejects Stop', async () => {
  const existing = await approve()
  send.mockRejectedValueOnce(Error('offline'))
  expect(await stop()).toBe(false)
  expect(await existing.read()).toEqual({coverage: 'denied'})
  vi.stubGlobal('Capacitor', undefined)
  expect(await stop()).toBe(false)
  expect(actions()).toEqual(['availability', 'approve', 'stop_workflow'])
})

it('accepts only the exact matching stop receipt', async () => {
  for (const invalid of [null, true, {stopped: true}, envelope({}), envelope({stopped: false}),
    envelope({stopped: 'true'}), envelope({stopped: true, extra: true}), envelope({stopped: true, ok: false}),
    envelope({stopped: true, protocol_version: 2}), envelope({stopped: true, owner: 'foreign'}),
    envelope({stopped: true, sessionId: 'foreign'})]) {
    send.mockResolvedValueOnce(invalid)
    expect(await stop()).toBe(false)
  }
  expect(actions().every(action => action === 'stop_workflow')).toBe(true)
})

it('does not send the original Stop after the selected account changes', async () => {
  const pending = stop()
  publishAuth({id: 'another-owner'})
  expect(await pending).toBe(false)
  expect(send).not.toHaveBeenCalled()
})
