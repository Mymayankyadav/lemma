import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {authGeneration, authOwner, publishAuth} from '../../../src/data/authBoundary'
import {
  approveMeasure, listMeasures, measures, setManualCheckin,
  type LocalMeasures, type MeasureHost, type MeasureScope,
} from '../../../src/data/habits'

const fake = vi.hoisted(() => ({session: vi.fn(), rpc: vi.fn()}))
vi.mock('../../../src/data/money/session', () => ({getMoneyOwnerSession: fake.session}))

const original = window.location.href
const flags = (names = 'habitGoals,money') => window.history.replaceState({}, '', '/?flags=' + names)
const day: MeasureScope = {
  measure_id: 'money.expense', unit: 'minor_inr', alias: 'spending', start_on: '2026-12-10', end_on: '2026-12-11',
  zone: 'Asia/Kolkata', window: 'day', placement: 'goal', purpose: 'goal', binding: 'a'.repeat(64),
}
const visible = {moneyVisible: () => true}
let sessionId: string | null
let value: unknown
const grant = async (scope = day, host: MeasureHost = visible, expires = Date.now() + 300_000) => {
  const response = await approveMeasure(scope, expires, host)
  if (!response.approved) throw Error(response.coverage)
  return response.access
}
const complete = (value: number, unit = 'minor_inr') =>
  ({coverage: 'complete', value, as_of: Date.now(), unit, version: 'v1'})

beforeEach(() => {
  flags()
  publishAuth({id: 'synthetic-a'})
  sessionId = 'first'
  value = complete(19999)
  fake.session.mockImplementation(async () => {
    const generation = authGeneration(), owner = authOwner(), captured = sessionId
    if (!owner) throw Error('missing session')
    return {
      generation, owner, sessionId, client: {rpc: fake.rpc},
      assertCurrent() {
        if (authGeneration() !== generation || captured !== sessionId) throw Error('session changed')
      },
    }
  })
  fake.rpc.mockImplementation(async (name: string) => {
    if (name === 'habit_approve_measure') return {data: 'ref', error: null}
    if (name === 'habit_read_measure') return {data: value, error: null}
    return {data: true, error: null}
  })
})
afterEach(() => {
  publishAuth(null)
  vi.useRealTimers()
  window.history.replaceState({}, '', original)
})

describe('OS-L75 signed-in approved measures', () => {
  it('lists all source types with explicit unsupported coverage and never reads during discovery', async () => {
    const catalog = listMeasures()
    expect(catalog.map(d => d.measure_id)).toEqual([
      'money.expense','study.completed','focus.seconds','manual.checkins','time.logs',
      'device.app_seconds','device.location_match','site.visits','site.active_seconds',
    ])
    expect(catalog.filter(d => d.required_grant !== 'owner').every(d => d.coverage === 'unavailable')).toBe(true)
    expect(catalog[0].coverage).toBe('hidden')
    expect(catalog[1].coverage).toBe('denied')
    expect(fake.session).not.toHaveBeenCalled()
    await expect(approveMeasure({...day, measure_id: 'site.visits', unit: 'count'}, Date.now() + 10000))
      .resolves.toEqual({approved: false, coverage: 'unavailable'})
    expect(fake.rpc).not.toHaveBeenCalled()
  })

  it('fails closed on disabled features, hidden Money and missing identity', async () => {
    flags('-habitGoals,money')
    expect(listMeasures(visible).every(d => d.coverage === 'unavailable')).toBe(true)
    expect((await approveMeasure(day, Date.now() + 1000, visible)).approved).toBe(false)
    flags()
    expect(await approveMeasure(day, Date.now() + 1000)).toEqual({approved: false, coverage: 'hidden'})
    sessionId = null
    expect((await approveMeasure(day, Date.now() + 1000, visible)).approved).toBe(false)
    publishAuth(null)
    expect((await approveMeasure(day, Date.now() + 1000, visible)).approved).toBe(false)
    expect(fake.rpc).not.toHaveBeenCalled()
  })

  it('checks the exact unit, window, alias, binding, fields and expiry before requesting a grant', async () => {
    for (const change of [
      {unit: 'count'}, {alias: 'a.b'}, {zone: 'Not/AZone'}, {binding: 'bad'}, {end_on: '2026-02-30'},
      {end_on: day.start_on}, {window: 'week'}, {owner: 'synthetic-b'}, {measure_id: 'other'}, {measure_id: ['money.expense']},
    ]) {
      expect((await approveMeasure({...day, ...change} as MeasureScope, Date.now() + 10000, visible)).approved).toBe(false)
    }
    expect((await approveMeasure(day, Date.now(), visible)).approved).toBe(false)
    expect(fake.rpc).not.toHaveBeenCalled()
  })

  it('binds an immutable copy, projects only the aggregate and distinguishes a complete zero', async () => {
    const request = {...day}
    const access = await grant(request)
    request.placement = 'today'
    value = {...complete(0), entries: ['private'], splits: ['private']}
    const output = await access.read()
    expect(output).toEqual({coverage: 'complete', value: 0, unit: 'minor_inr', as_of: expect.any(Number), version: 'v1'})
    expect(fake.rpc).toHaveBeenLastCalledWith('habit_read_measure', {p_grant: 'ref', p_scope: day})
    expect(Object.isFrozen(access.scope)).toBe(true)
    value = complete(20001)
    expect(await access.read()).toMatchObject({value: 20001})
  })

  it('never treats stale, partial, hidden, invalid or denied inputs as zero', async () => {
    const access = await grant()
    for (const [result, coverage] of [
      [{...complete(100), as_of: Date.now() - 61000}, 'stale'],
      [complete(123, 'count'), 'unavailable'], [complete(1.5), 'unavailable'],
      [complete(-1), 'unavailable'], [complete(Number.MAX_SAFE_INTEGER + 1), 'unavailable'],
      [{...complete(500), coverage: 'partial'}, 'partial'],
      [{...complete(500), coverage: 'hidden'}, 'hidden'],
      [{...complete(500), coverage: 'denied'}, 'denied'], [null, 'unavailable'],
    ]) {
      value = result
      expect(await access.read()).toEqual({coverage})
    }
    fake.rpc.mockResolvedValueOnce({data: complete(50), error: new Error('offline')})
    expect(await access.read()).toEqual({coverage: 'unavailable'})
  })

  it('cannot share an aggregate across owners, sessions or sign-out and return', async () => {
    const access = await grant()
    expect(await access.read()).toMatchObject({value: 19999})
    publishAuth({id: 'synthetic-b'})
    expect(await access.read()).toEqual({coverage: 'denied'})
    value = complete(123)
    const other = await grant()
    expect(await other.read()).toMatchObject({value: 123})
    sessionId = 'replacement'
    expect(await other.read()).toEqual({coverage: 'denied'})
    publishAuth(null)
    publishAuth({id: 'synthetic-a'})
    expect(await access.read()).toEqual({coverage: 'denied'})
  })

  it('drops a pending response on sign-out or same-owner session replacement', async () => {
    const first = await grant()
    fake.rpc.mockImplementationOnce(async () => { sessionId = 'next'; return {data: complete(120)} })
    expect(await first.read()).toEqual({coverage: 'denied'})
    const second = await grant()
    fake.rpc.mockImplementationOnce(async () => { publishAuth(null); return {data: complete(120)} })
    expect(await second.read()).toEqual({coverage: 'denied'})
  })

  it('keeps Money private on every placement, even when a lock arrives mid-request', async () => {
    for (const placement of ['goal','run','tutor','today','notification'] as const) {
      let visible = true
      const access = await grant({...day, placement}, {moneyVisible: () => visible})
      fake.rpc.mockImplementationOnce(async () => { visible = false; return {data: complete(20000)} })
      expect(await access.read()).toEqual({coverage: 'hidden'})
      expect(await access.read()).toEqual({coverage: 'hidden'})
    }
  })

  it('expires locally and keeps revoke and erase available with the feature disabled', async () => {
    vi.useFakeTimers()
    const access = await grant(day, visible, Date.now() + 5000)
    vi.advanceTimersByTime(5000)
    expect(await access.read()).toEqual({coverage: 'denied'})
    flags('-habitGoals,-money')
    expect(await access.remove(true)).toBe(true)
    expect(fake.rpc).toHaveBeenLastCalledWith('habit_remove_measure', {p_grant: 'ref', p_erase: true})
    flags()
    expect(await access.read()).toEqual({coverage: 'denied'})
  })

  it('invalidates a pending read immediately even when remote revocation fails', async () => {
    const access = await grant()
    let removed: boolean | undefined
    fake.rpc.mockImplementationOnce(async () => {
      fake.rpc.mockRejectedValueOnce(new Error('offline'))
      removed = await access.remove()
      return {data: complete(555)}
    })
    expect(await access.read()).toEqual({coverage: 'denied'})
    expect(removed).toBe(false)
    expect(await access.read()).toEqual({coverage: 'denied'})
  })

  it('allows only a typed, authorized device result and never sends aliases or site amounts to the server', async () => {
    const local: LocalMeasures = {
      available: () => true,
      approve: vi.fn(async () => 'device-ref'),
      read: vi.fn(async () => ({...complete(1260, 'seconds'), extra: 'not shared'})),
      remove: vi.fn(async () => true),
    }
    const site = await grant({...day, measure_id: 'site.active_seconds', unit: 'seconds', alias: 'localA'}, {local})
    expect(await site.read()).toEqual({coverage: 'complete', value: 1260, unit: 'seconds', as_of: expect.any(Number), version: 'v1'})
    expect(await site.remove(true)).toBe(true)
    expect(local.remove).toHaveBeenCalledWith({owner: 'synthetic-a', sessionId: 'first'}, site.scope, 'device-ref', true)
    local.read = vi.fn(async () => ({...complete(0, 'boolean'), value: true}))
    const match = await grant({...day, measure_id: 'device.location_match', unit: 'boolean', window: 'once'}, {local})
    expect(await match.read()).toMatchObject({value: true})
    expect(await match.read()).toEqual({coverage: 'denied'})
    expect(local.read).toHaveBeenCalledOnce()
    expect(fake.rpc).not.toHaveBeenCalled()
  })

  it('records and removes manual check-ins without a caller-supplied owner', async () => {
    expect(await setManualCheckin('practice', day.start_on, true)).toBe(true)
    expect(fake.rpc).toHaveBeenCalledWith('habit_set_checkin', {p_alias: 'practice', p_day: day.start_on, p_present: true})
    flags('-habitGoals')
    expect(await setManualCheckin('practice', day.start_on, true)).toBe(false)
    expect(await setManualCheckin('practice', day.start_on, false)).toBe(true)
    expect(measures['manual.checkins'].unit).toBe('count')
  })
})
