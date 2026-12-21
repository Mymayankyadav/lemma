import {afterEach, describe, expect, it, vi} from 'vitest'
import {approvedGoalReads} from '../../../src/data/habits/goals'
import type {MeasureAccess} from '../../../src/data/habits'
import {GoalHistory} from '../../../src/habits/history'
import {nextRevision, period, resolveGoal, revision, type Binding, type Condition, type Revision} from '../../../src/habits/rules'
import type {GoalEvent, Projection, ReadProjection} from '../../../src/habits/evaluate'
import {evaluateRequest} from '../../../src/widgets/calculation/evaluate'
import type {CalculationRequest} from '../../../src/widgets/calculation'

const digest = 'b'.repeat(64)
const money: Binding = {alias: 'spend', measure: 'money.expense', mode: 'total', digest}
const manual: Binding = {alias: 'practice', measure: 'manual.checkins', mode: 'total', digest}
const limit: Condition = {op: 'sum', alias: money.alias, unit: 'minor_inr', target: 20000, compare: 'lt'}
const checked: Condition = {op: 'count', alias: manual.alias, unit: 'count', target: 1, compare: 'gte'}
const first = '2026-01-01'
const day = (n: number) => '2026-01-' + String(n).padStart(2, '0')
const stamp = (n: number) => Date.parse(day(n) + 'T12:00:00Z')
const now = stamp(15)
const rule = (change: Partial<Revision> = {}) => revision({
  id: 'fixture', version: 1, effectiveOn: first, zone: 'UTC', rolloverHour: 0,
  cycle: {kind: 'day'}, eligibleDays: [0,1,2,3,4,5,6], coverage: 'complete', streak: 'eligible',
  paused: false, bindings: [money], condition: limit, ...change,
})
const total = (value: number, version = 'v1'): Projection =>
  ({coverage: 'complete', unit: 'minor_inr', value, version, as_of: now})
const event = (id: string, offset: number, version = 1): GoalEvent => ({id, at: stamp(1) + offset, version})
const events = (events: GoalEvent[]): Projection => ({coverage: 'complete', unit: 'count', version: 'events', events})
const run = (r: Revision, read: ReadProjection, time = now) => new GoalHistory([r], read).refresh(first, time)
const original = window.location.href
afterEach(() => {
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', original)
})

describe('OS-L76 compound periods', () => {
  it('freezes the original zone, handles both clock changes and uses half-open boundaries', async () => {
    const ny = rule({zone: 'America/New_York'})
    for (const [label, hours] of [['2026-03-08',23],['2026-11-01',25]] as const) {
      const bounds = period(ny, label)
      expect(bounds.end - bounds.start).toBe(hours * 3600000)
      const book = new GoalHistory([ny], async () => total(0))
      expect((await book.refresh(label, bounds.end - 1)).status).toBe('within')
      expect((await book.refresh(label, bounds.end)).status).toBe('met')
    }
    expect(period(rule({zone:'Asia/Kolkata',rolloverHour:4}), first).start)
      .toBe(Date.parse('2025-12-31T22:30:00Z'))
    expect(period(rule({cycle:{kind:'week',startsOn:1}}), day(7))).toMatchObject({startOn:day(5),endOn:day(12)})
    expect(period(rule({cycle:{kind:'rolling',days:3}}), day(7))).toMatchObject({startOn:day(5),endOn:day(8)})
  })

  it.each([[0,'met'],[19999,'met'],[20000,'missed'],[20001,'missed']] as const)(
    'applies the strict spending threshold at %i paise', async (amount, expected) => {
      expect((await run(rule(), async () => total(amount))).status).toBe(expected)
    },
  )

  it('distinguishes provisional, inaccessible and masked outcomes', async () => {
    expect((await run(rule(), async () => total(20000), stamp(1))).status).toBe('at-or-above')
    expect((await run(rule(), async () => ({coverage:'partial'}))).status).toBe('unknown')
    const hidden = await run(rule(), async () => ({coverage:'hidden'}))
    expect(hidden.status).toBe('hidden')
    expect(hidden.trace).toBeUndefined()
    expect(hidden.versions).toEqual({})
  })

  it('uses three-valued logic at every group and retains evidence for each leaf', async () => {
    const grouped = (op: 'all' | 'any') => rule({bindings:[money,manual],
      condition:{op,children:[limit,{op:'any',children:[checked]}]}})
    const read = (amount: number): ReadProjection => async b => b.alias === 'spend' ? total(amount) : {coverage:'stale'}
    const decisive = await run(grouped('all'), read(20000))
    expect(decisive.status).toBe('missed')
    expect(decisive.trace?.children?.[1].children?.[0].result).toBeNull()
    expect((await run(grouped('all'), read(1))).status).toBe('unknown')
    expect((await run(grouped('any'), read(1))).status).toBe('met')
    expect((await run(grouped('any'), read(20000))).status).toBe('unknown')
  })

  it('deduplicates events at the latest revision, respects tombstones and excludes the end instant', async () => {
    const r = rule({bindings:[{...manual, mode:'events'}], condition:{...checked,target:1,compare:'eq'}})
    const result = await run(r, async () => events([
      event('a',0), event('a',0), event('b',1), {...event('b',1,2),deleted:true}, event('c',43200000),
    ]))
    expect(result.status).toBe('met')
    const invalid = await run(r, async () => events([event('a',0),event('a',50)]))
    expect(invalid.status).toBe('unknown')
    expect(invalid.versions).toEqual({})
  })

  it('unions overlapping durations once and clips intervals at the civil boundary', async () => {
    const r = rule({bindings:[{alias:'work',measure:'focus.seconds',mode:'events',digest}],
      condition:{op:'duration',alias:'work',unit:'seconds',target:1260,compare:'eq'}})
    const result = await run(r, async () => ({coverage:'complete',unit:'seconds',version:'v2',events:[
      {...event('a',0),at:Date.parse(first)-1000,end:Date.parse(first)+900000},
      {...event('b',0),at:Date.parse(first)+420000,end:Date.parse(first)+1260000},
    ]}))
    expect(result.status).toBe('met')
  })

  it('matches A before B once per event with stable ID ties, and rejects ordered totals', async () => {
    const sequence: Condition = {op:'ordered',first:'study',second:'practice',withinMs:1000,atLeast:2}
    const bindings: Binding[] = [{alias:'study',measure:'study.completed',mode:'events',digest},{...manual,mode:'events'}]
    const r = rule({bindings,condition:sequence})
    const read = (more: GoalEvent[]): ReadProjection => async b => b.alias === 'study'
      ? events([event('a',0),event('c',10)]) : events([event('b',0),event('b',0),...more])
    expect((await run(r,read([]))).status).toBe('missed')
    expect((await run(r,read([event('d',1010)]))).status).toBe('met')
    expect((await run(r,read([event('d',1011)]))).status).toBe('missed')
    expect(() => rule({bindings:[bindings[0],manual], condition:sequence})).toThrow()
    expect(() => rule({bindings:[{...money,mode:'events'}]})).toThrow()
    expect(() => rule({condition:{...limit,unit:'seconds'}})).toThrow()
  })

  it('revalidates grant purpose, alias, period and digest before reading', async () => {
    window.history.replaceState(null, '', '/?flags=habitGoals')
    const read = vi.fn(async () => total(123))
    const access: MeasureAccess = {
      scope:{measure_id:money.measure,unit:'minor_inr',alias:money.alias,start_on:first,end_on:day(2),window:'day',
        zone:'UTC',purpose:'goal',placement:'goal',binding:digest},
      expiresAt:now+1000,read:read as MeasureAccess['read'],remove:async () => true,
    }
    expect((await run(rule(),approvedGoalReads(() => access))).status).toBe('met')
    for (const changed of [{binding:'c'.repeat(64)},{alias:'other'},{end_on:day(3)},{purpose:'widget' as const}]) {
      const mismatch = {...access,scope:{...access.scope,...changed}}
      expect((await run(rule(),approvedGoalReads(() => mismatch))).status).toBe('hidden')
    }
    window.history.replaceState(null, '', '/?flags=-habitGoals')
    expect((await run(rule(),approvedGoalReads(() => access))).status).toBe('hidden')
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('routes custom metrics through the bounded worker and returns unknown when disabled', async () => {
    const source = JSON.stringify({version:1,inputs:{spend:{unit:'minor_inr',shape:'scalar',nullable:false}},
      expression:{op:'lt',left:{op:'read',name:'spend'},right:{op:'literal',unit:'minor_inr',value:20000}}})
    const r = rule({condition:{op:'custom',aliases:['spend'],source}})
    window.history.replaceState(null, '', '/?flags=-customViews')
    expect((await run(r,async () => total(10))).status).toBe('unknown')
    window.history.replaceState(null, '', '/?flags=customViews')
    const terminate = vi.fn()
    vi.stubGlobal('Worker',class {
      onmessage?: (message: {data: unknown}) => void
      terminate = terminate
      constructor() { queueMicrotask(() => this.onmessage?.({data:'ready'})) }
      postMessage(input: CalculationRequest) { this.onmessage?.({data:evaluateRequest(input)}) }
    })
    expect((await run(r,async () => total(19999))).status).toBe('met')
    expect((await run(r,async () => total(20000))).status).toBe('missed')
    expect(terminate).toHaveBeenCalledTimes(2)
  })

  it('refuses mixed versions and contradictory values bearing one version', async () => {
    for (const next of [total(10,'new'),total(100,'old')]) {
      let calls = 0
      const result = await run(rule(),async () => ++calls === 1 ? total(10,'old') : next)
      expect(result.status).toBe('unknown')
      expect(result.trace).toBeUndefined()
      expect(result.versions).toEqual({})
    }
  })

  it('replays only windows affected by a late reversal and clears old data on revocation or deletion', async () => {
    const r = rule({cycle:{kind:'rolling',days:3}})
    let revised = false
    const book = new GoalHistory([r],async (_, window) => revised && window.startOn <= day(2) && day(2) < window.endOn
      ? total(100,'reversed') : total(21000,'posted'))
    for (let n=1;n<=5;n++) await book.refresh(day(n),now)
    revised = true
    await book.correct('spend', day(2), now)
    expect(book.results().map(r => r.status)).toEqual(['missed','met','met','met','missed'])
    expect(book.results().map(r => r.versions.spend)).toEqual(['posted','reversed','reversed','reversed','posted'])
    book.revoke('spend')
    expect(book.results().every(r => !r.trace && r.status === 'hidden' && !Object.keys(r.versions).length)).toBe(true)
    expect(book.streak()).toBeNull()
    await book.reauthorize('spend', now)
    expect(book.results()[1].status).toBe('met')
    book.dispose()
    expect(book.results()).toEqual([])
  })

  it('preserves old revisions by default, changes zone only for a future period, and requires explicit backfill', async () => {
    const initial = rule()
    const changed = {...initial,zone:'Asia/Kolkata',condition:{...limit,target:10}}
    const next = nextRevision(changed,[initial],stamp(1))
    expect(next.effectiveOn).toBe(day(2))
    expect(nextRevision(changed,[initial],Date.parse('2026-01-01T23:00Z')).effectiveOn).toBe(day(3))
    expect(Object.isFrozen(initial.condition)).toBe(true)
    const book = new GoalHistory([initial],async () => total(20))
    await book.refresh(first,now)
    await book.refresh(day(2),now)
    await book.apply(next,now)
    expect(book.results().map(r => [r.status,r.version,r.period.zone])).toEqual([['met',1,'UTC'],['missed',2,'Asia/Kolkata']])
    expect(() => nextRevision(changed,[initial,next],now,{kind:'backfill',from:first,confirmed:false as true})).toThrow()
    const backfill = nextRevision(changed,[initial,next],now,{kind:'backfill',from:first,confirmed:true})
    await book.apply(backfill,now)
    expect(book.results().map(r => [r.status,r.version])).toEqual([['missed',3],['missed',3]])
  })

  it('keeps the next target through pause and resume while an explicit backfill can replace it', async () => {
    const initial = rule({bindings:[{...manual,measure:'study.completed'}],condition:checked})
    const edited = nextRevision({...initial,condition:{...checked,target:2}},[initial],stamp(1))
    const saved = [initial,edited]
    const paused = nextRevision(initial,saved,stamp(1),{kind:'pause'})
    const held = [...saved,paused]
    const one: ReadProjection = async () => ({coverage:'complete',unit:'count',value:1,version:'one',as_of:now})
    const book = new GoalHistory(saved,one)
    expect(await book.refresh(day(2),now)).toMatchObject({version:2,status:'missed'})
    await book.apply(paused,now)
    expect(book.results()[0]).toMatchObject({version:2,controlVersion:3,status:'paused'})
    const resumed = nextRevision(paused,held,stamp(1),{kind:'resume'})
    await book.apply(resumed,now)
    expect(await book.refresh(first,now)).toMatchObject({version:4,status:'met'})
    expect(book.results()[1]).toMatchObject({version:2,controlVersion:4,status:'missed'})
    const restored = new GoalHistory([...held,resumed],one)
    expect(await restored.refresh(day(2),now)).toMatchObject({version:2,status:'missed'})

    const backfill = nextRevision(initial,held,stamp(1),{kind:'backfill',from:first,confirmed:true})
    const replaced = new GoalHistory([...held,backfill],one)
    expect(await replaced.refresh(day(2),now)).toMatchObject({version:4,status:'met'})

    const later = nextRevision(paused,held,stamp(3),{kind:'resume'})
    const delayed = new GoalHistory([...held,later],one)
    expect((await delayed.refresh(day(2),now)).status).toBe('paused')
    expect(await delayed.refresh(day(3),now)).toMatchObject({version:4,status:'missed'})
  })

  it('resumes a queued weekly edit made while paused without changing its zone, binding or stored state', async () => {
    const initial = rule()
    const paused = nextRevision(initial,[initial],stamp(1),{kind:'pause'})
    const changed = {...paused,cycle:{kind:'week',startsOn:1} as const,zone:'Asia/Kolkata',
      bindings:[manual],condition:checked}
    const queued = nextRevision(changed,[initial,paused],stamp(1))
    expect(queued.effectiveOn).toBe(day(5))
    expect(queued.control).toBeUndefined()
    const held = [initial,paused,queued]
    const resumed = nextRevision(paused,held,stamp(2),{kind:'resume'})
    const records = [...held,resumed]
    expect(resolveGoal(records,Date.parse('2026-01-04T18:29Z'))?.rule.version).toBe(4)
    expect(resolveGoal(records,Date.parse('2026-01-04T18:30Z'))).toMatchObject({
      rule:{version:3,paused:false,bindings:[manual],condition:checked},controlVersion:4,
    })
    const read: ReadProjection = async binding => binding.alias===manual.alias
      ? {coverage:'complete',unit:'count',value:1,version:'done',as_of:now} : {coverage:'unavailable'}
    const book = new GoalHistory(records,read)
    expect(await book.refresh(day(7),now)).toMatchObject({status:'met',version:3,controlVersion:4,
      period:{zone:'Asia/Kolkata',startOn:day(5),endOn:day(12)},versions:{practice:'done'}})
    expect(queued.paused).toBe(true)
    expect(Object.isFrozen(queued)).toBe(true)
    const replacement = nextRevision(changed,records,now,{kind:'backfill',from:day(5),confirmed:true})
    expect(replacement.control).toBeUndefined()
    await book.apply(replacement,now)
    expect(book.results()[0]).toMatchObject({status:'paused',version:5})
    expect(book.results()[0].controlVersion).toBeUndefined()
  })

  it('applies a pause before a westbound edit opens even when its issuing calendar is one day ahead', async () => {
    const initial = rule({zone:'Asia/Kolkata'})
    const queued = nextRevision({...initial,zone:'America/Los_Angeles',rolloverHour:16},[initial],stamp(1))
    const pauseAt = Date.parse('2026-01-02T20:00Z'), after = Date.parse('2026-01-03T00:30Z')
    const pause = nextRevision(initial,[initial,queued],pauseAt,{kind:'pause'})
    expect([queued.effectiveOn,pause.effectiveOn]).toEqual([day(2),day(3)])
    const read = vi.fn(async () => total(1))
    const book = new GoalHistory([initial,queued],read)
    await book.refresh(day(2),after)
    read.mockClear()
    await book.apply(pause,after)
    expect(book.results()[0]).toMatchObject({version:2,status:'paused',controlVersion:3})
    const restored = new GoalHistory([initial,queued,pause],read)
    expect(await restored.refresh(day(2),after)).toMatchObject({version:2,status:'paused',controlVersion:3})
    expect(await restored.refresh(after,after)).toMatchObject({version:2,status:'paused',controlVersion:3})
    expect(read).not.toHaveBeenCalled()
  })

  it('keeps the current period distinct from a future civil date across a westbound edit and correction', async () => {
    const initial = rule({zone:'Asia/Kolkata'})
    const queued = nextRevision({...initial,zone:'America/Los_Angeles'},[initial],stamp(1))
    const before = Date.parse('2026-01-02T06:00Z')
    const book = new GoalHistory([initial,queued],async () => total(1))
    expect(await book.refresh(before,before)).toMatchObject({version:1,period:{day:day(2),zone:initial.zone}})
    await book.correct('spend',day(2),before)
    expect(book.results()[0]).toMatchObject({version:1,period:{day:day(2),zone:initial.zone}})
    expect(await book.refresh(day(2),before)).toMatchObject({version:2,period:{day:day(2),zone:queued.zone}})
  })

  it('rejects malformed control markers and controls that use another control as a definition', () => {
    const initial = rule()
    const paused = nextRevision(initial,[initial],stamp(2),{kind:'pause'})
    expect(Object.keys(initial)).toHaveLength(12)
    expect(paused.control).toEqual({kind:'pause',sourceVersion:1})
    expect(() => revision({...paused,paused:false})).toThrow()
    expect(() => revision({...paused,control:{kind:'pause',sourceVersion:2}})).toThrow()
    expect(() => revision({...paused,control:{...paused.control!,extra:1} as typeof paused.control})).toThrow()
    const invalid = revision({...paused,version:3,control:{kind:'pause',sourceVersion:2}})
    expect(() => new GoalHistory([initial,paused,invalid],async()=>total(0))).toThrow()
  })

  it('makes pause neutral, unknown suspend confirmation and a miss break the streak', async () => {
    const initial = rule()
    const paused = nextRevision(initial,[initial],stamp(2),{kind:'pause'})
    const resume = nextRevision(initial,[initial,paused],stamp(3),{kind:'resume'})
    const book = new GoalHistory([initial],async (_, window) => window.day===day(4) ? {coverage:'partial'} :
      total(window.day===day(5) ? 21000 : 0))
    for (let n=1;n<=3;n++) await book.refresh(day(n),now)
    await book.apply(paused,now)
    await book.apply(resume,now)
    expect(book.results().map(r=>r.status)).toEqual(['met','paused','met'])
    expect(book.streak()).toEqual({confirmed:2,suspended:false})
    await book.refresh(day(4),now)
    expect(book.streak()).toEqual({confirmed:2,suspended:true})
    await book.refresh(day(5),now)
    expect(book.streak()).toEqual({confirmed:0,suspended:false})
  })

  it('invalidates a running refresh before a late result arrives', async () => {
    let finish!: (input: Projection) => void
    const book = new GoalHistory([rule()],() => new Promise(resolve => {finish=resolve}))
    const pending = book.refresh(first,now)
    book.revoke('spend')
    finish(total(1))
    expect((await pending).status).toBe('hidden')
    expect(book.results()[0].trace).toBeUndefined()
  })
})
