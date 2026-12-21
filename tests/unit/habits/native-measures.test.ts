// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {authGeneration, authOwner, publishAuth} from '../../../src/data/authBoundary'
import {approveMeasure, listMeasures, type MeasureScope} from '../../../src/data/habits'
import {nativeLocalMeasures, refreshNativeMeasures} from '../../../src/data/habits/native'

const fake = vi.hoisted(() => ({session: vi.fn(), key: vi.fn(), rpc: vi.fn()}))
vi.mock('../../../src/data/money/session', () => ({getMoneyOwnerSession: fake.session, moneySessionKey: fake.key}))
const supported = ['device.app_seconds', 'device.location_match', 'site.visits', 'site.active_seconds']
const scope: MeasureScope = {measure_id: 'site.visits', unit: 'count', alias: 'reading',
  start_on: '2026-12-10', end_on: '2026-12-11', zone: 'Asia/Kolkata', window: 'day',
  purpose: 'goal', placement: 'goal', binding: 'a'.repeat(64)}
let sessionId: string
let send: ReturnType<typeof vi.fn<(plugin: string, method: string, args: Record<string, unknown>) => Promise<unknown>>>
let runtime: {isNativePlatform(): boolean; getPlatform(): string; PluginHeaders: {name: string; methods: {name: string; rtype: string}[]}[];
  Plugins: Record<string, never>; nativePromise: typeof send}
const envelope = (extra: Record<string, unknown> = {}) =>
  ({protocol_version: 1, owner: authOwner(), sessionId, ok: true, ...extra})
const host = {local: nativeLocalMeasures}
const enable = (flags = 'habitGoals') => window.history.replaceState(null, '', '/lemma/?flags=' + flags)
async function access() {
  expect(await refreshNativeMeasures()).toBe(true)
  const result = await approveMeasure(scope, Date.now() + 60_000, host)
  if (!result.approved) throw Error(result.coverage)
  return result.access
}

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); enable()
  publishAuth({id: 'synthetic-owner-a'}); sessionId = 'synthetic-session-a'
  fake.key.mockImplementation(() => `${authGeneration()}/${authOwner()}/${sessionId}`)
  fake.session.mockImplementation(async () => {
    const owner = authOwner(), generation = authGeneration(), original = sessionId
    if (!owner) throw Error('no session')
    return {owner, generation, sessionId, client: {rpc: fake.rpc}, assertCurrent() {
      if (owner !== authOwner() || generation !== authGeneration() || original !== sessionId) throw Error('session replaced')
    }}
  })
  send = vi.fn(async (_plugin: string, _method: string, request: Record<string, unknown>): Promise<unknown> => {
    if (request.action === 'availability') return envelope({measures: supported})
    if (request.action === 'approve') return envelope({grant: 'native-grant'})
    if (request.action === 'read') return envelope({reading: {coverage: 'complete', unit: 'count', value: 0,
      as_of: Date.now(), version: 'v1', unprojected: ['not exported']}})
    return envelope({removed: true})
  })
  runtime = {isNativePlatform: () => true, getPlatform: () => 'android',
    PluginHeaders: [{name: 'LemmaNative', methods: []}, {name: 'LemmaLife', methods: [{name: 'localMeasure', rtype: 'promise'}]}],
    Plugins: {}, nativePromise: send}
  vi.stubGlobal('Capacitor', runtime); vi.stubGlobal('androidBridge', {postMessage: vi.fn()})
  fake.rpc.mockClear()
})
afterEach(() => { publishAuth(null); vi.useRealTimers(); vi.unstubAllGlobals(); enable('') })

describe('OS-L75 real native measure transport', () => {
  it('discovers only advertised runtime support without granting or reading', async () => {
    expect(nativeLocalMeasures.available('site.visits')).toBe(false)
    expect(await refreshNativeMeasures()).toBe(true)
    expect(await refreshNativeMeasures()).toBe(true)
    expect(send.mock.calls).toEqual([['LemmaLife', 'localMeasure', {
      action: 'availability', protocol_version: 1, owner: 'synthetic-owner-a', sessionId: 'synthetic-session-a',
    }]])
    expect(listMeasures(host).filter(row => row.required_grant !== 'owner').every(row => row.coverage === 'denied')).toBe(true)
    expect(nativeLocalMeasures.available('money.expense')).toBe(false)
    expect(fake.rpc).not.toHaveBeenCalled()
  })

  it('runs the measure broker through native consent, scoped read projection and erasure', async () => {
    const result = await approveMeasure(scope, Date.now() + 60_000)
    if (!result.approved) throw Error(result.coverage)
    const grant = result.access
    expect(await grant.read()).toEqual({coverage: 'complete', unit: 'count', value: 0, as_of: expect.any(Number), version: 'v1'})
    expect(await grant.remove(true)).toBe(true)
    const requests = send.mock.calls.map(call => call[2])
    expect(requests.map(row => row.action)).toEqual(['availability', 'approve', 'read', 'remove'])
    expect(requests[1]).toEqual({action: 'approve', protocol_version: 1, owner: 'synthetic-owner-a',
      sessionId: 'synthetic-session-a', scope, expiresAt: expect.any(Number)})
    expect(requests[3]).toMatchObject({scope, grant: 'native-grant', erase: true})
    expect(await grant.read()).toEqual({coverage: 'denied'})
    expect(fake.rpc).not.toHaveBeenCalled()
  })

  it('refuses missing, duplicate or non-promise headers and non-app pages', async () => {
    runtime.PluginHeaders[1].methods = []
    expect(await refreshNativeMeasures()).toBe(false)
    runtime.PluginHeaders[1].methods = [{name: 'localMeasure', rtype: 'callback'}]
    expect(await refreshNativeMeasures()).toBe(false)
    runtime.PluginHeaders[1].methods[0].rtype = 'promise'
    runtime.PluginHeaders.push(runtime.PluginHeaders[1])
    expect(await refreshNativeMeasures()).toBe(false)
    runtime.PluginHeaders.pop()
    window.history.replaceState(null, '', '/foreign/?flags=habitGoals')
    expect(await refreshNativeMeasures()).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })

  it('keeps ordinary web, demo and disabled flags unavailable', async () => {
    enable('-habitGoals'); expect(await refreshNativeMeasures()).toBe(false)
    window.history.replaceState(null, '', '/lemma/?flags=habitGoals&demo=1')
    expect(await refreshNativeMeasures()).toBe(false)
    sessionStorage.clear(); enable()
    runtime.isNativePlatform = () => false; runtime.getPlatform = () => 'web'
    vi.stubGlobal('androidBridge', undefined)
    expect(await refreshNativeMeasures()).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })

  it('rejects unsupported IDs, duplicate IDs, extra keys and mismatched discovery identities', async () => {
    for (const reply of [
      envelope({measures: ['money.expense']}), envelope({measures: ['site.visits', 'site.visits']}),
      envelope({measures: ['site.visits'], extra: true}), envelope({measures: supported, owner: 'synthetic-owner-b'}),
      envelope({measures: supported, sessionId: 'another-session'}), envelope({measures: supported, protocol_version: 2}),
      {ok: true, measures: supported}, envelope({measures: 'site.visits'}),
    ]) {
      send.mockResolvedValueOnce(reply)
      expect(await refreshNativeMeasures()).toBe(false)
      expect(nativeLocalMeasures.available('site.visits')).toBe(false)
    }
    expect(send).toHaveBeenCalledTimes(8)
  })

  it('drops an approval completed after an account change', async () => {
    await refreshNativeMeasures()
    send.mockImplementationOnce(async () => {
      const old = envelope({grant: 'native-grant'})
      publishAuth({id: 'synthetic-owner-b'})
      return old
    })
    expect(await approveMeasure(scope, Date.now() + 10_000, host)).toEqual({approved: false, coverage: 'denied'})
    expect(nativeLocalMeasures.available('site.visits')).toBe(false)
  })

  it('drops a read after same-owner session replacement', async () => {
    const grant = await access()
    send.mockImplementationOnce(async () => {
      const old = envelope({reading: {coverage: 'complete', unit: 'count', value: 7, as_of: Date.now(), version: 'v1'}})
      sessionId = 'replacement'
      return old
    })
    expect(await grant.read()).toEqual({coverage: 'denied'})
    expect(nativeLocalMeasures.available('site.visits')).toBe(false)
  })

  it('does not trust a result after the native transport is replaced', async () => {
    const grant = await access()
    send.mockImplementationOnce(async () => {
      runtime.nativePromise = vi.fn().mockResolvedValue(envelope({ok: false, reason: 'denied'}))
      return envelope({reading: {coverage: 'complete', unit: 'count', value: 8, as_of: Date.now(), version: 'v1'}})
    })
    expect(await grant.read()).toEqual({coverage: 'unavailable'})
  })

  it('retains removal when the feature is off and after an owner session refresh', async () => {
    const grant = await access()
    enable('-habitGoals'); sessionId = 'replacement'
    expect(await grant.read()).toEqual({coverage: 'unavailable'})
    expect(await grant.remove(true)).toBe(true)
    expect(send.mock.calls.at(-1)?.[2]).toMatchObject({action: 'remove', sessionId: 'replacement', erase: true})
  })

  it('expires runtime discovery and permits an explicit fresh probe', async () => {
    vi.useFakeTimers()
    await refreshNativeMeasures()
    expect(nativeLocalMeasures.available('site.visits')).toBe(true)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(nativeLocalMeasures.available('site.visits')).toBe(false)
    expect(send).toHaveBeenCalledTimes(1)
    await refreshNativeMeasures()
    expect(nativeLocalMeasures.available('site.visits')).toBe(true)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('rejects a missing native approval and invalid complete readings without creating true zero', async () => {
    await refreshNativeMeasures()
    send.mockResolvedValueOnce(envelope({ok: false, reason: 'denied'}))
    expect(await approveMeasure(scope, Date.now() + 10_000, host)).toEqual({approved: false, coverage: 'denied'})
    const grant = await access()
    send.mockResolvedValueOnce(envelope({reading: {coverage: 'complete', unit: 'seconds', value: 0, as_of: Date.now(), version: 'v1'}}))
    expect(await grant.read()).toEqual({coverage: 'unavailable'})
    send.mockRejectedValueOnce(new Error('native host unavailable'))
    expect(await grant.read()).toEqual({coverage: 'unavailable'})
  })

  it('validates scope and token before invoking a native read or approval', async () => {
    await refreshNativeMeasures(); const calls = send.mock.calls.length
    const identity = {owner: 'synthetic-owner-a', sessionId}
    expect(await nativeLocalMeasures.approve(identity, {...scope, unit: 'seconds'}, Date.now() + 10_000)).toBeNull()
    expect(await nativeLocalMeasures.read(identity, scope, 'invalid token')).toEqual({coverage: 'denied'})
    expect(await nativeLocalMeasures.remove(identity, {...scope, binding: 'not-a-digest'}, 'native-grant', true)).toBe(false)
    expect(send).toHaveBeenCalledTimes(calls)
  })
})
