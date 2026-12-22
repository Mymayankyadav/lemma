import {webcrypto} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {act, type ReactNode} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {createHashRouter, createMemoryRouter, RouterProvider} from 'react-router'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {v12HubSections} from '../../../src/app/v12/Navigation'
import type {MeasureAccess, MeasureScope} from '../../../src/data/habits'
import {GoalsPage, GoalsRoute, HabitToday} from '../../../src/features/habits/Goals'
import * as model from '../../../src/features/habits/model'
import {activeRevision, bindRule, currentDay, editableRule, formatGoalValue, movePeriod, newGoalRule, parseTarget, resultWords} from '../../../src/features/habits/model'
import {GoalProjection, type GoalServices} from '../../../src/features/habits/projection'
import {GoalBook, type GoalBackend, type GoalMeta} from '../../../src/features/habits/store'
import {nextRevision, period, type Revision, type Rule} from '../../../src/habits/rules'

const now = Date.parse('2026-12-19T12:00:00Z')
const details: GoalMeta = {name: 'Daily practice', today: false, archived: false}
const original = window.location.href
let host: HTMLDivElement, root: Root
let dialogBefore: {showModal?: PropertyDescriptor; close?: PropertyDescriptor}
function memory() {
  const saved = new Map<string,string>()
  return {saved, getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => { saved.set(key,value) }}
}
async function fixture(id = 'daily', zone = 'UTC', patch: Partial<Rule> = {}) {
  return nextRevision(await bindRule({...newGoalRule(id,zone), ...patch}, now), [], now)
}
function account(initial: Revision[] = [], owner = 'fixture-owner', storage = memory()) {
  let rows = initial, valid = true
  const backend: GoalBackend = {owner, current: () => valid,
    list: vi.fn(async () => [...rows]), append: vi.fn(async (rule, previous, edit) => {
      const next = nextRevision(rule, previous, now, edit); rows = [...rows,next]; return next
    })}
  return {backend, book: new GoalBook(backend, storage), storage, invalidate: () => {valid = false}, setRows: (value: Revision[]) => {rows = value}}
}
function sources(initial = 1) {
  let value = initial, version = 1, denied = false
  const removes: ReturnType<typeof vi.fn>[] = [], scopes: MeasureScope[] = []
  const services: GoalServices = {approve: vi.fn<GoalServices['approve']>(async (scope, expiresAt) => {
    scopes.push(scope)
    const remove = vi.fn(async () => {denied = true; return true}); removes.push(remove)
    const access: MeasureAccess = {scope, expiresAt, remove, read: async () => denied || Date.now() >= expiresAt ? {coverage: 'denied'} :
      {coverage: 'complete', unit: scope.unit, value, as_of: Date.now(), version: 'v'+version}}
    denied = false; return {approved: true, access}
  }), checkin: vi.fn(async (_alias, _day, present) => { value = present ? 1 : 0; version++; return true })}
  return {services, removes, scopes}
}
async function show(element: ReactNode, entry = '/insights?section=goals') {
  const router = createMemoryRouter([{path:'*',element}], {initialEntries:[entry]})
  await act(async () => root.render(<RouterProvider router={router}/>))
  return router
}
async function click(text: string, scope: ParentNode = host) {
  const button = [...scope.querySelectorAll('button')].find(value => value.textContent?.trim() === text)
  expect(button, `button ${text}`).toBeDefined()
  await act(async () => button!.click())
}
beforeEach(() => {
  dialogBefore = {showModal: Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype,'showModal'), close: Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype,'close')}
  vi.spyOn(Date, 'now').mockReturnValue(now)
  vi.stubGlobal('crypto', webcrypto)
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true})
  history.replaceState({}, '', '/?flags=habitGoals,customViews')
  localStorage.clear()
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals()
  for (const name of ['showModal','close'] as const) {
    const before = dialogBefore[name]
    if (before) Object.defineProperty(HTMLDialogElement.prototype,name,before)
    else Reflect.deleteProperty(HTMLDialogElement.prototype,name)
  }
  history.replaceState({}, '', original)
})

describe('OS-L77 owner definitions and explicit drafts', () => {
  it('creates two independent goals with different civil calendars and never persists observations', async () => {
    const a = account()
    const daily = await bindRule(newGoalRule('daily','Asia/Kolkata'),now)
    const weekly = await bindRule({...newGoalRule('weekly','America/New_York'), cycle:{kind:'week',startsOn:1}},now)
    await a.book.save(daily, details, 0)
    await a.book.save(weekly, {...details,name:'Weekly practice',today:true}, 0)
    const list = await a.book.list()
    expect(list.items).toHaveLength(2)
    expect(list.items[0].revisions[0].effectiveOn).toBe('2026-12-19')
    expect(list.items[1].revisions[0].effectiveOn).toBe('2026-12-14')
    expect(daily.bindings[0].alias).not.toBe(weekly.bindings[0].alias)
    for (const saved of a.storage.saved.values()) for (const forbidden of ['"as_of"','"trace"','"grant"','"result"']) expect(saved).not.toContain(forbidden)
  })

  it('keeps an offline edit as a draft without changing the account rule or claiming success', async () => {
    const first = await fixture(), a = account([first]); await a.book.list()
    vi.mocked(a.backend.list).mockRejectedValue(new Error('Account unavailable'))
    await expect(a.book.save({...first,rolloverHour:4}, {...details,name:'Offline edit'}, 1)).rejects.toThrow('Account unavailable')
    const cached = await a.book.list()
    expect(cached.cached).toBe(true); expect(cached.items[0].revisions).toEqual([first])
    expect(cached.items[0].draft?.rule.rolloverHour).toBe(4)
    expect(a.backend.append).not.toHaveBeenCalled()
  })

  it('refuses an edit against a newer revision and retains the draft for comparison', async () => {
    const first = await fixture(), second = nextRevision({...first,rolloverHour:4}, [first], now)
    const a = account([first,second]); await a.book.list()
    await expect(a.book.save(first, details, 1)).rejects.toThrow('changed elsewhere')
    expect(a.backend.append).not.toHaveBeenCalled()
    expect((await a.book.list()).items[0].draft?.baseVersion).toBe(1)
  })

  it('round trips controls beside legacy definitions without dropping a draft or overriding a queued rule', async () => {
    const first = await fixture(), queued = nextRevision({...first,rolloverHour:4},[first],now)
    const a = account([first,queued])
    await a.book.list()
    a.book.draft(queued,{...details,name:'Unsaved draft'},2)
    await a.book.save(first,details,2,{kind:'pause'})
    const raw = JSON.parse(a.storage.getItem('lemma.habit-goals.v1.fixture-owner')!)
    expect(raw.definitions.map((d: Revision) => Object.keys(d).length)).toEqual([12,12,12])
    expect(raw.controls).toEqual({'daily:3':{kind:'pause',sourceVersion:1}})
    vi.mocked(a.backend.list).mockRejectedValueOnce(Error('Offline'))
    const local = await a.book.list(), item = local.items[0]
    expect(local.cached).toBe(true)
    expect(item.meta).toEqual(details)
    expect(item.draft).toMatchObject({baseVersion:2,meta:{name:'Unsaved draft'}})
    expect(activeRevision(item.revisions,'2026-12-20')).toMatchObject({version:2,rolloverHour:4,paused:true})
    expect(editableRule(item.revisions)).toMatchObject({rolloverHour:4,paused:true})
  })

  it('isolates local metadata and rejects late replies after an owner change', async () => {
    const first = await fixture(), shared = memory(), a = account([first],'alice',shared)
    await a.book.list(); a.book.preferences(first.id, {...details,name:'Alice only'})
    const b = account([], 'bob', shared)
    expect((await b.book.list()).items).toEqual([])
    let finish!: (rows: Revision[]) => void
    vi.mocked(a.backend.list).mockImplementation(() => new Promise(resolve => {finish = resolve}))
    const pending = a.book.list(); a.invalidate(); finish([first])
    await expect(pending).rejects.toThrow('account changed')
    expect(() => a.book.draft(first,details,1)).toThrow('account changed')
  })

  it('does not overwrite a draft created while the account list is loading', async () => {
    const first = await fixture(), a = account([first]); await a.book.list()
    let finish!: (rows: Revision[]) => void
    vi.mocked(a.backend.list).mockImplementation(() => new Promise(resolve => {finish = resolve}))
    const pending = a.book.list(); a.book.draft(first,{...details,name:'Concurrent draft'},1); finish([first])
    expect((await pending).items[0].draft?.meta.name).toBe('Concurrent draft')
  })

  it('removes unused sources from an edited rule and binds the full remaining definition', async () => {
    const first = newGoalRule('daily','UTC'), extra = {...first.bindings[0],alias:'unused',measure:'money.expense' as const}
    const bound = await bindRule({...first,bindings:[...first.bindings,extra]},now)
    expect(bound.bindings).toHaveLength(1)
    expect((await bindRule({...bound,rolloverHour:4},now)).bindings[0].digest).not.toBe(bound.bindings[0].digest)
  })

  it('archives only after confirmed pause and keeps restoration paused with Today explicitly selected', async () => {
    const first = await fixture(), a = account([first]); await a.book.list(); a.book.preferences(first.id,{...details,today:true})
    vi.mocked(a.backend.append).mockRejectedValueOnce(new Error('No connection'))
    await expect(a.book.save(first,{...details,archived:true},1,{kind:'pause'})).rejects.toThrow('No connection')
    expect((await a.book.list()).items[0].meta.archived).toBe(false)
    await a.book.save(first,{...details,archived:true,today:false},1,{kind:'pause'})
    const paused = (await a.book.list()).items[0]
    expect(paused.revisions.at(-1)?.paused).toBe(true); expect(paused.meta.today).toBe(false)
    a.book.preferences(first.id,{...details,archived:false,today:false})
    expect((await a.book.list()).items[0].revisions.at(-1)?.paused).toBe(true)
  })
})

describe('OS-L77 evidence and source boundaries', () => {
  it('formats exact units and navigates weeks in the goal calendar', async () => {
    expect(parseTarget('199.99','minor_inr')).toBe(19999)
    expect(formatGoalValue(19999,'minor_inr')).toBe('₹199.99')
    expect(parseTarget('1.5','seconds')).toBe(90)
    expect(formatGoalValue(90,'seconds')).toBe('1 min 30 sec')
    expect(() => parseTarget('1.5','count')).toThrow('whole number')
    const weekly = await fixture('week','America/New_York',{cycle:{kind:'week',startsOn:1}})
    expect(movePeriod(weekly,'2026-12-19',-1)).toBe('2026-12-07')
    expect(movePeriod(weekly,'2026-12-19',1)).toBe('2026-12-21')
    expect(currentDay(weekly,now)).toBe('2026-12-19')
  })

  it('opens Unknown without a read, approves an exact period, and keeps an open limit provisional', async () => {
    const first = await fixture(), alias = first.bindings[0].alias
    const bounded = {...first,condition:{op:'count' as const,alias,unit:'count' as const,compare:'lte' as const,target:2}}
    const fake = sources(1), projection = new GoalProjection([bounded],{},fake.services)
    expect((await projection.refresh('2026-12-19',now)).status).toBe('unknown')
    expect(fake.services.approve).not.toHaveBeenCalled()
    await projection.allow(alias,'2026-12-19')
    expect(fake.scopes[0]).toMatchObject({alias,binding:first.bindings[0].digest,start_on:'2026-12-19',end_on:'2026-12-20',purpose:'goal',placement:'goal',zone:'UTC'})
    const open = await projection.refresh('2026-12-19',now)
    expect(resultWords(open).label).toBe('Within so far')
    expect(projection.evidence(open)[alias].value).toBe(1)
    expect((await projection.refresh('2026-12-19',period(first,'2026-12-19').end)).status).toBe('met')
    expect((await projection.refresh('2026-12-20',now)).status).toBe('unknown')
    projection.close(); expect(fake.removes[0]).toHaveBeenCalledOnce()
  })

  it('hides withdrawn source evidence and does not replace missing data with zero', async () => {
    const first = await fixture(), fake = sources(), p = new GoalProjection([first],{},fake.services), alias = first.bindings[0].alias
    await p.allow(alias,'2026-12-19'); const before = await p.refresh('2026-12-19',now)
    expect(Object.keys(p.evidence(before))).toEqual([alias])
    await p.remove(alias)
    const removed = await p.refresh('2026-12-19',now)
    expect(removed.status).toBe('hidden'); expect(removed.trace).toBeUndefined(); expect(p.evidence(before)).toEqual({})
    p.close()
  })

  it('recomputes a manual correction from a new approved source version', async () => {
    const first = await fixture(), fake = sources(), p = new GoalProjection([first],{},fake.services), alias = first.bindings[0].alias
    await p.allow(alias,'2026-12-19')
    const end = period(first,'2026-12-19').end
    expect((await p.refresh('2026-12-19',end)).status).toBe('met')
    await p.checkin(alias,'2026-12-19',false)
    const corrected = await p.refresh('2026-12-19',end)
    expect(corrected.status).toBe('missed'); expect(corrected.versions[alias]).toBe('v2')
    expect(fake.services.checkin).toHaveBeenCalledWith(alias,'2026-12-19',false); p.close()
  })

  it('revokes a late approval after close and excludes an expired grant from evidence', async () => {
    const first = await fixture(), fake = sources(), alias = first.bindings[0].alias
    let release!: (value: Awaited<ReturnType<GoalServices['approve']>>) => void
    const approve = vi.fn(() => new Promise<Awaited<ReturnType<GoalServices['approve']>>>(resolve => {release = resolve}))
    const p = new GoalProjection([first],{}, {...fake.services,approve})
    const pending = p.allow(alias,'2026-12-19'); p.close()
    const access = await fake.services.approve({measure_id:'manual.checkins',unit:'count',alias,start_on:'2026-12-19',end_on:'2026-12-20',zone:'UTC',window:'day',purpose:'goal',placement:'goal',binding:first.bindings[0].digest},now+1000,{})
    release(access); await pending; expect(fake.removes[0]).toHaveBeenCalledOnce()
    const current = new GoalProjection([first],{},sources().services)
    await current.allow(alias,'2026-12-19'); const result = await current.refresh('2026-12-19',now)
    vi.mocked(Date.now).mockReturnValue(now+15*60_000)
    expect(current.evidence(result)).toEqual({}); expect((await current.refresh('2026-12-19')).status).toBe('hidden'); current.close()
  })
})

describe('OS-L77 builder and correction regressions', () => {
  it('saves the displayed weekly target in both draft and account after a same-unit activity change', async () => {
    const a = account(), drafted = vi.spyOn(a.book, 'draft')
    await show(<GoalsPage book={a.book}/>)
    await click('New goal')
    const form = host.querySelector('form')!
    const input = (field: HTMLInputElement, value: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value)
      field.dispatchEvent(new Event('input', {bubbles: true}))
    })
    const choose = (value: string) => act(() => {
      const field = form.querySelector<HTMLOptionElement>(`option[value="${value}"]`)!.closest('select')!
      field.value = value
      field.dispatchEvent(new Event('change', {bubbles: true}))
    })
    await input(form.querySelector<HTMLInputElement>('input[maxlength="80"]')!, 'Weekly study')
    await choose('week')
    await input(form.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!, '5')
    await choose('study.completed')
    expect(form.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.value).toBe('5')
    await click('Save draft on device')
    await act(async () => { await vi.waitFor(() => expect(drafted).toHaveBeenCalledOnce()) })
    const draft = (await a.book.list()).items[0].draft!.rule
    await click('Save goal')
    await act(async () => { await vi.waitFor(() => expect(a.backend.append).toHaveBeenCalledOnce()) })
    const saved = (await a.book.list()).items[0].revisions[0]
    for (const rule of [draft, saved]) {
      expect(rule.cycle.kind).toBe('week')
      expect(rule.bindings[0].measure).toBe('study.completed')
      expect(rule.condition).toMatchObject({children: [{target: 5}]})
    }
  })

  it.each(['2.5', ''])('keeps a prior draft when the displayed count is invalid (%j)', async value => {
    const a = account(), drafted = vi.spyOn(a.book, 'draft')
    await show(<GoalsPage book={a.book}/>)
    await click('New goal')
    const form = host.querySelector('form')!
    const target = form.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!
    const input = (field: HTMLInputElement, text: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text)
      field.dispatchEvent(new Event('input', {bubbles: true}))
    })
    await input(form.querySelector<HTMLInputElement>('input[maxlength="80"]')!, 'Daily practice')
    await input(target, '3')
    await click('Save draft on device')
    await act(async () => { await vi.waitFor(() => expect(drafted).toHaveBeenCalledOnce()) })
    const before = (await a.book.list()).items[0].draft
    expect(before?.rule.condition).toMatchObject({children: [{target: 3}]})
    expect(host.textContent).toContain('Draft saved on this device.')
    await input(target, '5')
    await input(target, value)
    expect(target.validity.valid).toBe(false)
    // If an invalid click started a real asynchronous binding, let it settle before checking storage.
    const bound = vi.spyOn(model, 'bindRule')
    await click('Save draft on device')
    await act(async () => { await Promise.all(bound.mock.results.map(result => result.value)) })
    expect.soft((await a.book.list()).items[0].draft).toEqual(before)
    expect.soft(drafted).toHaveBeenCalledOnce()
    expect.soft(host.textContent).not.toContain('Draft saved on this device.')
    expect(target.value).toBe(value)
    expect(a.backend.append).not.toHaveBeenCalled()
  })

  it('focuses the manual entry date without replacing the hash route or closing the selected goal', async () => {
    const first = await fixture(), a = account([first])
    await a.book.list()
    a.book.preferences(first.id, details)
    const route = '#/insights?section=goals'
    history.replaceState({}, '', '/?flags=habitGoals' + route)
    const router = createHashRouter([
      {path: '/insights', element: <GoalsPage book={a.book} services={sources().services}/>},
      {path: '*', element: <p>Unknown route</p>},
    ])
    try {
      await act(async () => root.render(<RouterProvider router={router}/>))
      await click('Daily practiceUnknown — open to review source accessDaily · UTC')
      const link = host.querySelector<HTMLAnchorElement>('a[href="#habit-checkins"]')!
      const date = host.querySelector<HTMLInputElement>('#habit-checkins input[type="date"]')!
      link.focus()
      await act(async () => {
        link.click()
        await new Promise(resolve => setTimeout(resolve, 0))
      })
      expect(location.hash).toBe(route)
      expect(document.activeElement).toBe(date)
      expect(host.querySelector('section[aria-label="Daily practice"]')).not.toBeNull()
    } finally { router.dispose() }
  })
})

describe('OS-L77 Progress UI', () => {
  it('exposes a usable destination only with the flag, retaining the five existing hubs', async () => {
    expect(v12HubSections('Progress').find(item => item.label==='Goals and habits')?.to).toBe('/insights?section=goals')
    const showModal = vi.fn(function(this: HTMLDialogElement) { this.open = true })
    Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:showModal})
    Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this: HTMLDialogElement) { this.open = false }})
    await show(<GoalsRoute/>)
    expect(document.body.textContent).toContain('Goals and habits')
    expect(document.body.textContent).toContain('Sign in to create and manage your goals')
    expect(showModal).toHaveBeenCalled()
    history.replaceState({}, '', '/?flags=-habitGoals')
    expect(v12HubSections('Progress').some(item => item.label==='Goals and habits')).toBe(false)
  })

  it('shows the goals selected for Today from this device without an account read', async () => {
    const first = await fixture(), second = await fixture('weekly'), third = await fixture('evening'), a = account([first,second,third])
    expect(a.book.saved().items).toEqual([])
    await a.book.list()
    a.book.preferences(first.id,{...details,today:true})
    a.book.preferences(second.id,{...details,name:'Weekly practice',today:true,archived:true})
    a.book.preferences(third.id,{...details,name:'Evening walk',today:true})
    vi.mocked(a.backend.list).mockClear()
    await show(<HabitToday book={a.book}/>, '/')
    const row = () => host.querySelector('[aria-label="Selected goals"]')
    expect(row()?.textContent).toContain('Daily practice'); expect(row()?.textContent).toContain('Evening walk')
    expect(row()?.textContent).not.toContain('Weekly practice')
    await click('Hide Daily practice from Today')
    expect(row()?.textContent).toContain('Evening walk'); expect(row()?.textContent).not.toContain('Daily practice')
    expect(a.book.saved().items.find(item => item.id === first.id)?.meta.today).toBe(false)
    // A changed account clears the row that is still on screen instead of showing the previous owner's selection.
    a.invalidate()
    await act(async () => { window.dispatchEvent(new Event('lemma:habit-goals-changed')) })
    expect(row()).toBeNull()
    expect(a.backend.list).not.toHaveBeenCalled()
  })

  it('opens and approves the actual current calendar before a westbound edit takes effect', async () => {
    const first = await fixture('daily','Asia/Kolkata')
    const queued = nextRevision({...first,zone:'America/Los_Angeles'},[first],now)
    vi.mocked(Date.now).mockReturnValue(Date.parse('2026-12-20T06:00:00Z'))
    const a = account([first,queued]), fake = sources()
    await a.book.list(); a.book.preferences(first.id,details)
    await show(<GoalsPage book={a.book} services={fake.services}/>)
    await click('Daily practiceUnknown — open to review source accessDaily · Asia/Kolkata')
    expect(host.textContent).toContain('rule version 1')
    await click('Allow Manual check-in for this period')
    expect(fake.scopes[0]).toMatchObject({zone:'Asia/Kolkata',start_on:'2026-12-20'})
    await click('Next period')
    expect(host.textContent).toContain('America/Los_Angeles')
    expect(host.textContent).toContain('rule version 2')
  })

  it('shows a queued target and its separate resume version, then edits that target', async () => {
    const first = await fixture(), paused = nextRevision(first,[first],now,{kind:'pause'})
    const queued = nextRevision({...paused,condition:{op:'count',alias:first.bindings[0].alias,
      unit:'count',compare:'gte',target:2}},[first,paused],now)
    const resumed = nextRevision(paused,[first,paused,queued],now,{kind:'resume'})
    const a = account([first,paused,queued,resumed])
    vi.mocked(Date.now).mockReturnValue(now+86_400_000)
    await a.book.list(); a.book.preferences(first.id,details)
    await show(<GoalsPage book={a.book} services={sources().services}/>)
    await click('Daily practiceUnknown — open to review source accessDaily · UTC')
    expect(host.textContent).toContain('rule version 3 · resumed by version 4')
    await click('Edit goal')
    expect(host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')?.value).toBe('2')
    await click('Save draft on device')
    await vi.waitFor(() => expect(host.textContent).toContain('Draft saved on this device.'))
    expect((await a.book.list()).items[0].draft).toMatchObject({baseVersion:4,rule:{paused:false,condition:{target:2}}})
  })

  it('dates a manual entry inside the period shown and names the changed day', async () => {
    const clock = (day: string) => vi.mocked(Date.now).mockReturnValue(Date.parse(day+'T12:00:00Z'))
    const weekly = await fixture('weekly','UTC',{cycle:{kind:'week',startsOn:1}})
    const rolling = await fixture('rolling','UTC',{cycle:{kind:'rolling',days:7}})
    clock('2026-12-29')
    const a = account([await fixture(),weekly,rolling]), fake = sources()
    await a.book.list()
    a.book.preferences('daily',details)
    a.book.preferences('weekly',{...details,name:'Weekly practice'}); a.book.preferences('rolling',{...details,name:'Rolling practice'})
    await show(<GoalsPage book={a.book} services={fake.services}/>)
    const entry = () => host.querySelector<HTMLInputElement>('#habit-checkins input[type="date"]')!
    const last = () => vi.mocked(fake.services.checkin).mock.lastCall?.slice(1)
    await click('Daily practiceUnknown — open to review source accessDaily · UTC')
    expect(entry().value).toBe('2026-12-29')
    await click('Previous period')
    expect(entry().value).toBe('2026-12-28')
    await click('Record check-in 1')
    expect(last()).toEqual(['2026-12-28',true])
    expect(host.textContent).toContain('Check-in recorded for 2026-12-28.')
    await click('Remove check-in 1')
    expect(last()).toEqual(['2026-12-28',false])
    expect(host.textContent).toContain('Check-in removed for 2026-12-28.')
    // A date the owner picks is kept until another period is shown.
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(entry(),'2026-12-20')
      entry().dispatchEvent(new Event('input',{bubbles:true}))
    })
    await click('Record check-in 1')
    expect(last()).toEqual(['2026-12-20',true])
    await click('Next period')
    expect(entry().value).toBe('2026-12-29')
    vi.mocked(fake.services.checkin).mockResolvedValueOnce(false)
    await click('Record check-in 1')
    expect(host.textContent).toContain('The check-in could not be saved.')
    expect(host.textContent).not.toContain('Check-in recorded')
    await click('Back to goals')
    await click('Weekly practiceUnknown — open to review source accessWeekly · UTC')
    expect(entry().value).toBe('2026-12-29')
    await click('Previous period')
    expect(entry().value).toBe('2026-12-27')
    await click('Back to goals')
    await click('Rolling practiceUnknown — open to review source accessRolling 7 days · UTC')
    await click('Previous period')
    expect(entry().value).toBe('2026-12-28')
  })

  it('shows two calendars, source explanations, manual correction and a real accessible builder', async () => {
    const daily = await fixture(), weekly = await fixture('weekly','Asia/Kolkata',{cycle:{kind:'week',startsOn:1}}), a=account([daily,weekly])
    await a.book.list(); a.book.preferences('daily',details); a.book.preferences('weekly',{...details,name:'Weekly practice'})
    const fake = sources()
    await show(<GoalsPage book={a.book} services={fake.services}/>)
    expect(host.textContent).toContain('Weekly'); expect(host.textContent).toContain('Asia/Kolkata')
    await click('Daily practiceUnknown — open to review source accessDaily · UTC')
    expect(host.textContent).toContain('Unknown'); expect(host.querySelector('[aria-label="Goal period"]')).not.toBeNull()
    await click('Allow Manual check-in for this period')
    expect(host.textContent).toContain('True — condition met'); expect(host.textContent).toContain('1 entry · source version v1')
    expect(host.querySelector('a[href="#habit-checkins"]')).not.toBeNull()
    await click('Remove Manual check-in access'); expect(host.textContent).toContain('Hidden')
    expect(host.textContent).not.toContain('1 entry · source version v1')
    await click('Back to goals'); await click('New goal')
    expect(host.querySelector('form')).not.toBeNull()
    expect([...host.querySelectorAll('label')].map(label=>label.textContent).join(' ')).toContain('Goal name')
    await click('Add group'); expect(host.querySelectorAll('fieldset.habit-group').length).toBe(2)
    expect(host.querySelector('button[type="submit"]')?.textContent).toBe('Save goal')
  })

  it('uses scalable theme tokens, visible focus and native labelled controls', () => {
    const css = readFileSync('src/features/habits/goals.css','utf8')
    expect(css).toContain('var(--ink)'); expect(css).toContain('var(--surface)')
    expect(css).toContain('focus-visible'); expect(css).toContain('min-height:44px')
    expect(css).toContain('flex-wrap:wrap'); expect(css).toContain('overflow-wrap:anywhere')
    expect(css).not.toMatch(/(?:^|[;{])\s*(?:height|max-height)\s*:\s*\d+(?:\.\d+)?px/i)
  })

  it('purges displayed Money evidence when masking changes and revokes on feature rollback', async () => {
    const seed = newGoalRule('spending','UTC'), alias=seed.bindings[0].alias
    const first = await fixture('spending','UTC',{bindings:[{...seed.bindings[0],measure:'money.expense'}],condition:{op:'sum',alias,unit:'minor_inr',compare:'lt',target:20000}})
    const a=account([first]); await a.book.list(); a.book.preferences(first.id,{...details,name:'Spending limit'})
    let visible = true
    const fake=sources(19999), grantHost={moneyVisible:()=>visible}
    await show(<GoalsPage book={a.book} services={fake.services} host={grantHost}/>)
    await click('Spending limitUnknown — open to review source accessDaily · UTC')
    await click('Allow Spending for this period')
    expect(host.textContent).toContain('Within so far'); expect(host.textContent).toContain('₹199.99')
    visible=false
    await show(<GoalsPage book={a.book} services={fake.services} host={grantHost}/>)
    expect(host.textContent).toContain('Hidden'); expect(host.textContent).not.toContain('₹199.99')
    history.replaceState({}, '', '/?flags=-habitGoals')
    await show(<GoalsPage book={a.book} services={fake.services} host={grantHost}/>)
    expect(host.textContent).toContain('Goals are turned off')
    expect(fake.removes[0]).toHaveBeenCalledOnce()
    expect(fake.services.approve).toHaveBeenCalledTimes(1)
  })
})
