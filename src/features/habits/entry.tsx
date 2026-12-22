import {Component, Suspense, useState, useSyncExternalStore, type ReactNode} from 'react'
import {useLocation} from 'react-router'
import {createLazyModule, lazyFromModule, resetFailedLazyComponents} from '../../app/lazyModule'
import {authOwner, onAccountChange} from '../../data/authBoundary'
import {getMode} from '../../data/mode'
import {isFlagOn} from '../../flags'
import {Sheet} from '../../ui/v7/Sheet'
import './goals.css'

const goals = createLazyModule(() => import('./Goals'))
const Page = lazyFromModule(() => goals.read().then(module => ({default: module.GoalsPage})))
const Route = lazyFromModule(() => goals.read().then(module => ({default: module.GoalsRoute})))
const Today = lazyFromModule(() => goals.read().then(module => ({default: module.HabitToday})))
const waiting = <p role="status">Opening goals…</p>
/** A failure stays in the goals row or sheet. `shown` leaves it out where no goals would appear. */
class GoalsBoundary extends Component<{children: ReactNode; shown?: () => boolean}, {failed: boolean}> {
  state = {failed: false}
  static getDerivedStateFromError() { return {failed: true} }
  render() {
    if (!this.state.failed) return this.props.children
    if (this.props.shown && !this.props.shown()) return null
    return <div className="habit-goals"><p role="alert">Couldn’t open Goals and habits.</p>
      <div className="habit-actions"><button type="button" onClick={() => { resetFailedLazyComponents(); this.setState({failed: false}) }}>Retry</button></div></div>
  }
}
function savedForToday(owner: string) {
  try { return localStorage.getItem(`lemma.habit-goals.v1.${owner}`)?.includes('"today":true') ?? false } catch { return false }
}
/** Keep the calculation and editing modules out of the ordinary Today/navigation path. */
export function GoalsRoute() {
  const {pathname, search} = useLocation()
  if (!isFlagOn('habitGoals') || pathname !== '/insights' || new URLSearchParams(search).get('section') !== 'goals') return null
  return <Suspense fallback={waiting}><Route/></Suspense>
}
export function GoalsEntry() {
  const [open, setOpen] = useState(false)
  if (!isFlagOn('habitGoals')) return null
  return <><button type="button" className="habit-entry" onClick={() => setOpen(true)}>Goals and habits<span>Choose activities and review each period</span></button>
    <Sheet open={open} onClose={() => setOpen(false)} title="Goals and habits" page="Progress" full>
      {open && <GoalsBoundary><Suspense fallback={waiting}><Page/></Suspense></GoalsBoundary>}
    </Sheet></>
}
export function HabitToday() {
  const owner = useSyncExternalStore(change => onAccountChange(change), authOwner, () => null)
  if (!owner || getMode() !== 'live' || !isFlagOn('habitGoals')) return null
  return <GoalsBoundary key={owner} shown={() => savedForToday(owner)}><Suspense fallback={null}><Today/></Suspense></GoalsBoundary>
}
