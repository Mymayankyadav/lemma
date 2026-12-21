import {lazy, Suspense, useState, useSyncExternalStore} from 'react'
import {useLocation} from 'react-router'
import {authOwner, onAccountChange} from '../../data/authBoundary'
import {getMode} from '../../data/mode'
import {isFlagOn} from '../../flags'
import {Sheet} from '../../ui/v7/Sheet'
import './goals.css'

const Page = lazy(() => import('./Goals').then(module => ({default: module.GoalsPage})))
const Route = lazy(() => import('./Goals').then(module => ({default: module.GoalsRoute})))
const Today = lazy(() => import('./Goals').then(module => ({default: module.HabitToday})))
const waiting = <p role="status">Opening goals…</p>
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
      {open && <Suspense fallback={waiting}><Page/></Suspense>}
    </Sheet></>
}
export function HabitToday() {
  const owner = useSyncExternalStore(change => onAccountChange(change), authOwner, () => null)
  if (!owner || getMode() !== 'live' || !isFlagOn('habitGoals')) return null
  return <Suspense fallback={null}><Today/></Suspense>
}
