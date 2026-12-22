import {act, Component, type ReactNode} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {MemoryRouter, useLocation} from 'react-router'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

const file = {available: false, reads: 0}
vi.mock('../../../src/data/mode', async original => ({...await original<object>(), getMode: () => 'live'}))
vi.mock('../../../src/data/authBoundary', async original => ({...await original<object>(), authOwner: () => 'fixture-owner'}))

const original = window.location.href
let host: HTMLDivElement, root: Root, entry: typeof import('../../../src/features/habits/entry')
class Screen extends Component<{children: ReactNode}, {failed: boolean}> {
  state = {failed: false}
  static getDerivedStateFromError() { return {failed: true} }
  render() { return this.state.failed ? <p>Couldn’t open this screen</p> : this.props.children }
}
const Where = () => { const {pathname, search} = useLocation(); return <p>{pathname + search}</p> }
const show = (part: ReactNode, at = '/') => act(async () => root.render(<MemoryRouter initialEntries={[at]}><Screen><h1>Today</h1>{part}</Screen></MemoryRouter>))
// Two automatic retries, 500 and 1500 ms apart.
const wait = () => act(async () => { await vi.advanceTimersByTimeAsync(2500) })
const press = (text: string) => act(async () => [...document.querySelectorAll('button')].find(node => node.textContent?.startsWith(text))!.click())

beforeEach(async () => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true})
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {configurable: true, value(this: HTMLDialogElement) { this.open = true }},
    close: {configurable: true, value(this: HTMLDialogElement) { this.open = false }},
  })
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  history.replaceState({}, '', '/?flags=habitGoals')
  localStorage.clear(); file.available = false; file.reads = 0
  vi.resetModules()
  vi.doMock('../../../src/features/habits/Goals', () => {
    file.reads++
    if (!file.available) throw Error('Failed to fetch dynamically imported module')
    return {GoalsPage: () => <p>Goal list</p>, GoalsRoute: () => <p>Goal route</p>, HabitToday: () => <p>Selected goals row</p>}
  })
  entry = await import('../../../src/features/habits/entry')
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount()); host.remove()
  vi.doUnmock('../../../src/features/habits/Goals'); vi.useRealTimers(); vi.restoreAllMocks(); history.replaceState({}, '', original)
})
const choose = () => localStorage.setItem('lemma.habit-goals.v1.fixture-owner', JSON.stringify({meta: {daily: {name: 'Daily', today: true}}}))

describe('Goals file on Today', () => {
  it('recovers by itself from a dropped connection', async () => {
    await show(<entry.HabitToday/>)
    file.available = true
    await wait()
    expect(host.textContent).toBe('TodaySelected goals row')
  })
  it('keeps Today open and shows nothing to an owner without selected goals', async () => {
    await show(<entry.HabitToday/>); await wait()
    expect(host.textContent).toBe('Today')
    expect(file.reads).toBe(3)
  })
  it('keeps a failure in the goals row, and Retry opens it', async () => {
    choose()
    await show(<entry.HabitToday/>); await wait()
    expect(host.textContent).toBe('TodayCouldn’t open Goals and habits.Retry')
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
    file.available = true
    await press('Retry'); await wait()
    expect(host.textContent).toBe('TodaySelected goals row')
  })
  it('keeps a failure inside the Goals and habits sheet', async () => {
    await show(<entry.GoalsEntry/>)
    await press('Goals and habits'); await wait()
    expect(host.querySelector('h1')?.textContent).toBe('Today')
    expect(document.body.textContent).toContain('Couldn’t open Goals and habits.')
    file.available = true
    await press('Retry'); await wait()
    expect(document.body.textContent).toContain('Goal list')
  })
  it('keeps the app and its navigation when the Goals and habits route cannot open', async () => {
    await show(<nav>Today Study<entry.GoalsRoute/></nav>, '/insights?section=goals&range=7'); await wait()
    expect(host.querySelector('h1')?.textContent).toBe('Today')
    expect(host.textContent).toContain('Today Study')
    const sheet = () => document.querySelector('dialog')
    expect(sheet()?.querySelector('[role="alert"]')?.textContent).toBe('Couldn’t open Goals and habits.')
    file.available = true
    await press('Retry'); await wait()
    expect(sheet()).toBeNull(); expect(host.textContent).toContain('Goal route')
  })
  it('closes a Goals and habits route that could not open', async () => {
    await show(<><entry.GoalsRoute/><Where/></>, '/insights?section=goals&range=7'); await wait()
    await act(async () => document.querySelector<HTMLButtonElement>('dialog button[aria-label^="Close"], dialog button[aria-label^="Back"]')!.click())
    expect(host.textContent).toContain('/insights?range=7')
    expect(host.textContent).not.toContain('Couldn’t open')
  })
})
