// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {webcrypto} from 'node:crypto'
import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {createMemoryRouter, RouterProvider} from 'react-router'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {authGeneration, authOwner, publishAuth} from '../../../src/data/authBoundary'
import {GoalsPage} from '../../../src/features/habits/Goals'
import {bindRule, goalScope, newGoalRule} from '../../../src/features/habits/model'
import {GoalBook, type GoalBackend} from '../../../src/features/habits/store'
import {nextRevision, type Revision} from '../../../src/habits/rules'

const fake = vi.hoisted(() => ({session: vi.fn(), key: vi.fn(), rpc: vi.fn()}))
vi.mock('../../../src/data/money/session', () => ({getMoneyOwnerSession: fake.session, moneySessionKey: fake.key}))
const now = Date.parse('2026-12-19T12:00:00Z')
const sessionId = 'synthetic-goals-session'
let container: HTMLDivElement, root: Root
let send: ReturnType<typeof vi.fn<(plugin: string, method: string, request: Record<string, unknown>) => Promise<unknown>>>
let runtime: {isNativePlatform(): boolean; getPlatform(): string;
  PluginHeaders: {name: string; methods: {name: string; rtype: string}[]}[]; Plugins: Record<string, never>; nativePromise: typeof send}
const envelope = (extra: Record<string, unknown>) => ({protocol_version: 1, owner: authOwner(), sessionId, ok: true, ...extra})
const requests = () => send.mock.calls.filter(call => call[0] === 'LemmaLife' && call[1] === 'localMeasure').map(call => call[2])

async function bookFixture() {
  const raw = newGoalRule('native-visits', 'UTC')
  const rule = nextRevision(await bindRule({...raw, bindings: raw.bindings.map(binding => ({...binding, measure: 'site.visits' as const}))}, now), [], now)
  const backend: GoalBackend = {owner: authOwner()!, current: () => true,
    list: vi.fn(async () => [rule]), append: vi.fn(async () => rule)}
  const book = new GoalBook(backend, localStorage)
  await book.list()
  book.preferences(rule.id, {name: 'Native visits', today: false, archived: false})
  return {book, rule}
}
async function render(book: GoalBook) {
  const router = createMemoryRouter([{path: '*', element: <GoalsPage book={book}/>}], {initialEntries: ['/insights?section=goals']})
  await act(async () => root.render(<RouterProvider router={router}/>))
}
async function click(label: string, prefix = false) {
  const button = [...container.querySelectorAll('button')].find(node => prefix ? node.textContent?.startsWith(label) : node.textContent === label)
  expect(button, `button ${label}`).toBeDefined()
  await act(async () => button!.click())
}
async function open() {
  const fixture = await bookFixture()
  await render(fixture.book)
  await click('Native visits', true)
  return fixture
}
function assertScope(rule: Revision) {
  const approve = requests().find(request => request.action === 'approve')
  expect(approve).toEqual({action: 'approve', protocol_version: 1, owner: 'synthetic-goals-owner', sessionId,
    scope: goalScope(rule.bindings[0], rule, '2026-12-19'), expiresAt: now + 15 * 60_000})
}

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear()
  history.replaceState(null, '', '/lemma/?flags=habitGoals')
  vi.spyOn(Date, 'now').mockReturnValue(now)
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  publishAuth({id: 'synthetic-goals-owner'})
  fake.key.mockImplementation(() => `${authGeneration()}/${authOwner()}/${sessionId}`)
  fake.rpc.mockReset()
  fake.session.mockImplementation(async () => {
    const owner = authOwner(), generation = authGeneration()
    return {owner, generation, sessionId, client: {rpc: fake.rpc}, assertCurrent() {
      if (owner !== authOwner() || generation !== authGeneration()) throw Error('session changed')
    }}
  })
  send = vi.fn(async (_plugin: string, _method: string, request: Record<string, unknown>): Promise<unknown> => {
    if (request.action === 'availability') return envelope({measures: ['site.visits']})
    if (request.action === 'approve') return envelope({grant: 'native-goals-grant'})
    if (request.action === 'read') return envelope({reading: {coverage: 'complete', unit: 'count', value: 3, as_of: now, version: 'native-v1'}})
    return envelope({removed: true})
  })
  runtime = {isNativePlatform: () => true, getPlatform: () => 'android',
    PluginHeaders: [{name: 'LemmaNative', methods: []}, {name: 'LemmaLife', methods: [{name: 'localMeasure', rtype: 'promise'}]}],
    Plugins: {}, nativePromise: send}
  vi.stubGlobal('Capacitor', runtime)
  vi.stubGlobal('androidBridge', {postMessage: vi.fn()})
  container = document.createElement('div'); document.body.append(container); root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove(); publishAuth(null); vi.restoreAllMocks(); vi.unstubAllGlobals()
  history.replaceState(null, '', '/lemma/')
})

describe('OS-L77 production Goals to native measures', () => {
  it('uses the default application services only after the explicit period action and removes their evidence', async () => {
    const {rule} = await open()
    expect(container.textContent).toContain('Unknown')
    expect(requests()).toEqual([])
    await click('Allow Site visits for this period')
    assertScope(rule)
    expect(requests().map(request => request.action)).toEqual(['availability', 'approve', 'read', 'read', 'read', 'read'])
    for (const request of requests().filter(request => request.action === 'read')) {
      expect(request).toEqual({action: 'read', protocol_version: 1, owner: 'synthetic-goals-owner', sessionId,
        scope: goalScope(rule.bindings[0], rule, '2026-12-19'), grant: 'native-goals-grant'})
    }
    expect(container.querySelector('[role="status"] h3')?.textContent).toBe('In progress')
    expect(container.textContent?.match(/True — condition met by the approved source version\./g)).toHaveLength(2)
    expect(container.textContent).toContain('3 entries')
    expect(container.textContent).toContain('source version native-v1')
    expect(fake.rpc).not.toHaveBeenCalled()
    await click('Remove Site visits access')
    expect(requests().at(-1)).toMatchObject({action: 'remove', grant: 'native-goals-grant', erase: false,
      scope: goalScope(rule.bindings[0], rule, '2026-12-19')})
    expect(container.textContent).toContain('Hidden')
    expect(container.textContent).not.toContain('source version native-v1')
    expect(container.textContent).not.toContain('3 entries')
    expect(requests().filter(request => request.action === 'read')).toHaveLength(4)
  })

  it('shows unavailable without attempting a read when the installed native method is absent', async () => {
    runtime.PluginHeaders[1].methods = []
    await open()
    await click('Allow Site visits for this period')
    expect(container.textContent).toContain('Source unavailable')
    expect(container.textContent).toContain('Unknown')
    expect(requests()).toEqual([])
    expect(fake.rpc).not.toHaveBeenCalled()
  })

  it('keeps the goal unknown after native consent is declined', async () => {
    send.mockImplementation(async (_plugin, _method, request) => request.action === 'availability' ?
      envelope({measures: ['site.visits']}) : {...envelope({reason: 'denied'}), ok: false})
    await open()
    await click('Allow Site visits for this period')
    expect(requests().map(request => request.action)).toEqual(['availability', 'approve'])
    expect(container.textContent).toContain('Source denied')
    expect(container.textContent).toContain('Unknown')
    expect(container.textContent).not.toContain('Target reached so far')
    expect(fake.rpc).not.toHaveBeenCalled()
  })

  it('releases the native scope when the application flag turns off', async () => {
    const {book} = await open()
    await click('Allow Site visits for this period')
    const before = requests().filter(request => request.action === 'read').length
    expect(before).toBe(4)
    history.replaceState(null, '', '/lemma/?flags=-habitGoals')
    await render(book)
    expect(container.textContent).toContain('Goals are turned off')
    expect(requests().at(-1)).toMatchObject({action: 'remove', grant: 'native-goals-grant'})
    expect(requests().filter(request => request.action === 'read')).toHaveLength(before)
    expect(fake.rpc).not.toHaveBeenCalled()
  })
})
