import {useCallback, useEffect, useRef, useState, useSyncExternalStore} from 'react'
import {Link} from 'react-router'
import {useSurfaceBeta} from '../../app/surfaceBeta'
import type {PlanRevision} from '../../contracts'
import {authGeneration, authOwner, onAccountChange} from '../../data/authBoundary'
import {enrolledPhone, type Phone} from '../../data/workflows/decision'
import {
  resolveRun, runPath, sameRun, savedPlan, stale, terminal, unresolved,
  type Destination, type RunProjection, type RunStore,
} from '../../data/workflows/runModel'
import {isFlagOn} from '../../flags'
import {title} from './outline'
import {Decision, Repairs} from './RunReview'
import {RunFacts, time} from './RunFacts'
import './runs.css'

type Props = {target: Destination; store: RunStore; phone?: Phone}

export function RunList({task, store}: {task: string; store: RunStore}) {
  const [runs, render] = useState<RunProjection[]>()
  const [error, unavailable] = useState(false)
  useEffect(() => {
    let active = true, busy = false
    async function refresh() {
      if (busy || document.hidden) return
      busy = true
      try {
        const result = await store.runs()
        if (active) { render(result); unavailable(false) }
      } catch {
        if (active) { render(undefined); unavailable(true) }
      } finally { busy = false }
    }
    void refresh()
    const id = setInterval(refresh, 15_000)
    document.addEventListener('visibilitychange', refresh)
    return () => { active = false; clearInterval(id); document.removeEventListener('visibilitychange', refresh) }
  }, [store])
  return <section aria-label="Runs">
    <h2>Runs</h2>
    {error ? <p role="status">Run status unavailable.</p> : !runs ? <p role="status">Loading runs…</p> :
      !runs.length ? <p>No runs yet.</p> : <ul>{runs.map(run => <li key={run.run_id}>
        <Link to={runPath(task, run.run_id)}>{title(run.plan_id)} · v{run.revision} · {title(run.state)}</Link>
        {stale(run) ? ' · Stale' : run.next_wake && ' · Next eligible ' + time(run.next_wake)}
      </li>)}</ul>}
  </section>
}

type Snapshot = {run: RunProjection; plan?: PlanRevision}
type StopState = 'idle' | 'pending' | 'sending' | 'confirmed'

function OwnerRun({target, store, phone = enrolledPhone}: Props) {
  const generation = authGeneration()
  const owner = authOwner()
  const key = 'lemma.workflows.stop.' + encodeURIComponent(owner!) + '.' + target.task + '.' + target.run
  const [stop, setStop] = useState<StopState>(() => {
    try { return localStorage.getItem(key) === 'pending' ? 'pending' : 'idle' }
    catch { return 'idle' }
  })
  const [snapshot, replace] = useState<Snapshot>()
  const [error, report] = useState('')
  const [hint, explain] = useState('')
  const [changing, setChanging] = useState(false)
  const [hidden, conceal] = useState(document.hidden)
  const last = useRef<RunProjection | undefined>(undefined)
  const stopping = useRef(stop)
  const mounted = useRef(false)
  const request = useRef(0)
  const current = () => mounted.current && generation === authGeneration() && owner === authOwner()
  const enabled = isFlagOn('workflows')
  const refresh = useCallback(async () => {
    const ticket = ++request.current
    const live = () => mounted.current && generation === authGeneration() && owner === authOwner() &&
      request.current === ticket && !document.hidden
    if (!live()) return
    try {
      const run = await resolveRun(store, target.run)
      if (!live()) return
      if (terminal(run.state)) {
        if (stopping.current !== 'idle') setStop(stopping.current = 'confirmed')
        try { localStorage.removeItem(key) } catch { /* Last known status stays visible. */ }
      }
      const plan = isFlagOn('workflows') && !stale(run) ? await savedPlan(store, run).catch(() => undefined) : undefined
      if (live()) { last.current = run; replace({run, plan}); report('') }
    } catch {
      if (live()) {
        last.current = undefined
        replace(undefined)
        report('Run status unavailable. Check the connection and refresh before continuing.')
      }
    }
  }, [generation, owner, target.run, store, key])
  useEffect(() => {
    mounted.current = true
    function visibility() {
      conceal(document.hidden)
      if (document.hidden) { request.current++; last.current = undefined; replace(undefined) }
      else void refresh()
    }
    function offline() {
      request.current++
      last.current = undefined
      replace(undefined)
      report('Disconnected. Confirm any outstanding effect before continuing.')
    }
    void refresh()
    const id = setInterval(refresh, 10_000)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', offline)
    return () => {
      mounted.current = false
      request.current++
      clearInterval(id)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', offline)
    }
  }, [refresh])

  async function stopRun() {
    if (!current() || stopping.current === 'sending' || stopping.current === 'confirmed') return
    setStop(stopping.current = 'sending')
    request.current++
    try { localStorage.setItem(key, 'pending') } catch { /* Keep the pending action visible for this visit. */ }
    try {
      await store.stop(target.run)
      if (!current()) return
      // The cancellation epoch is not a terminal status. Only the owner
      // projection can acknowledge Stop and release the durable marker.
      await refresh()
    } catch { /* Retry must remain explicit after a transport failure. */ }
    if (current() && stopping.current === 'sending') setStop(stopping.current = 'pending')
  }

  const run = snapshot?.run
  const active = () => current() && !document.hidden && stopping.current === 'idle' && isFlagOn('workflows') &&
    !!run && !!last.current && sameRun(run, last.current) && !stale(last.current)
  async function pause(paused: boolean) {
    if (!run || !active() || changing || stale(run) || (!paused && (!run.can_resume || unresolved(run)))) return
    setChanging(true)
    explain('')
    try {
      const fresh = await resolveRun(store, target.run)
      if (!active() || !sameRun(run, fresh) || stale(fresh) ||
          (!paused && (!fresh.can_resume || unresolved(fresh)))) throw new Error('Changed')
      await store.setPaused(run.run_id, run.epoch, run.version, paused)
    } catch {
      if (current()) explain('The run changed or the device is unavailable. Check the latest state.')
    } finally {
      if (current()) {
        await refresh()
        setChanging(false)
      }
    }
  }
  if (hidden) return null
  const controls = run && stop === 'idle' && !terminal(run.state) && !stale(run) && enabled
  return <section aria-label="Workflow run" className="workflow-library workflow-run">
    <Link to="/life?section=workflows">Back to workflows</Link>
    <div className="workflow-fields">
      {stop === 'sending' && <p role="status">Stop pending. Waiting for confirmation.</p>}
      {stop === 'pending' && <>
        <p role="alert">Stop pending. No confirmation yet. Reconnect and retry Stop.</p>
        <button type="button" onClick={stopRun}>Retry Stop</button>
      </>}
      {stop === 'confirmed' && <p role="status">Stop acknowledged. Check the final state below.</p>}
      {stop === 'idle' && (!run || !terminal(run.state)) && <button type="button" onClick={stopRun}>Stop</button>}
      {changing ? <p role="status">Checking run state…</p> : controls &&
        (run.state !== 'paused' ? <button type="button" onClick={() => pause(true)}>Pause</button> :
          run.owner_paused && run.can_resume && !unresolved(run) ?
            <button type="button" onClick={() => pause(false)}>Resume</button> :
            <p>Resolve any outstanding effect and recheck the device before resuming.</p>)}
      <button type="button" onClick={refresh}>Refresh</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {hint && <p role="status">{hint}</p>}
    {!run && !error && <p role="status">Checking live run…</p>}
    {!enabled ? <p>Workflows are off. Stop is still available for active runs.</p> : run &&
      (stale(run) ? <>
        <p role="status">Stale run. Recheck the task and current device permissions.</p>
        {unresolved(run) && <p role="alert">An issued operation remains unresolved. Check the destination before retrying.</p>}
      </> : <>
        <RunFacts run={run} plan={snapshot.plan}/>
        {snapshot.plan && stop === 'idle' && !changing && <div key={[run.generation, run.epoch, run.version].join('/')}>
          <Decision store={store} run={run} phone={phone} target={target} active={active}/>
          <Repairs store={store} run={run} active={active}/>
        </div>}
      </>)}
  </section>
}

export function RunPage(props: Props) {
  useSurfaceBeta()
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration)
  if (!authOwner()) return <p>Sign in to check your run.</p>
  return <OwnerRun key={[generation, props.target.task, props.target.run].join('/')} {...props}/>
}
