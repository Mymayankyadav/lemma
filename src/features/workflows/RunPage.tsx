import {useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode} from 'react'
import {Link,useNavigate} from 'react-router'
import {ChevronLeft, ChevronRight, FileText, Globe, Pause, Play, RefreshCw, Square, Timer} from 'lucide-react'
import {StatusBadge} from '../../ui/v7/Status'
import {Banner} from '../../ui/v7/components'
import {routinesOn} from '../../workflows/routineFlags'
import {useSurfaceBeta} from '../../app/surfaceBeta'
import type {PlanRevision} from '../../contracts'
import {authGeneration, authOwner, onAccountChange} from '../../data/authBoundary'
import {inspectBound,resumeReviewed,type ReviewedInputs} from '../../data/workflows/resumeBound'
import {standardResume} from '../../data/workflows/reviewInputs'
import {driveOffer, openDrive, type DriveOffer} from '../../data/workflows/driveRun'
import {enrolledPhone, type Phone} from '../../data/workflows/decision'
import {
  resolveRun, runPath, sameRun, savedPlan, stale, terminal, unresolved,
  type Destination, type RunProjection, type RunStore,
} from '../../data/workflows/runModel'
import {isFlagOn} from '../../flags'
import {title} from './outline'
import {Decision, Repairs} from './RunReview'
import {Act, Copy, RoundIcon, time} from './Look'
import {RunFacts} from './RunFacts'

type Props = {target: Destination; store: RunStore; phone?: Phone}

export type LibraryView = 'active' | 'routines' | 'history'
/** One poll for every view of the task's runs. `children` stand between the open runs and the last result. */
export function RunList({task, store, view = 'active', children}: {
  task: string; store: RunStore; view?: LibraryView; children?: ReactNode
}) {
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
  const review = (run: RunProjection) => !terminal(run.state) &&
    (stale(run) || unresolved(run) || run.state === 'needs_owner' || run.state === 'paused')
  const needs = runs?.filter(review) ?? [], going = runs?.filter(run => !terminal(run.state) && !review(run)) ?? []
  const ended = runs?.filter(run => terminal(run.state)) ?? []
  const last = ended.reduce<RunProjection | undefined>((best, run) => !best || at(run) > at(best) ? run : best, undefined)
  const paused = needs.every(run => run.state === 'paused' && !stale(run))
  const ends = (run: RunProjection) => <RunLink key={run.run_id} task={task} run={run} icon={run.state === 'done' ? FileText : Square}/>
  return <>
    <section aria-label="Runs" className="wf-group" hidden={view !== 'active'}>
      {needs.length > 0 ? <div className="wf-head"><h2 className="wf-title">Needs you</h2>
        <span className="wf-pill" data-tone="warn">{needs.length} {paused ? 'paused' : 'to review'}</span></div> :
        <h2 className={going.length ? 'wf-title' : 'wf-section'}>Runs</h2>}
      {error ? <p role="status" className="wf-support">Run status unavailable.</p> : !runs ? <p role="status" className="wf-support">Loading runs…</p> :
        !runs.length && <p className="wf-support">No runs yet.</p>}
      {needs.map(run => <article key={run.run_id} className="wf-card">
        <div className="wf-head"><h3 className="wf-strong wf-cap">{title(run.plan_id)}</h3>
          {!!at(run) && <time className="wf-support" dateTime={new Date(at(run)).toISOString()}>{time(new Date(at(run)).toISOString())}</time>}</div>
        <p className="wf-support">{stale(run) ? 'Stale run. Recheck the task and current device permissions.' :
          unresolved(run) ? 'An issued operation is unresolved. Check the destination before continuing.' :
          run.state === 'needs_owner' ? 'Review the next decision on your phone.' :
          'Paused at ' + title(run.node_id) + (run.next_wake ? '. Next eligible ' + time(run.next_wake) : '') + '.'}</p>
        <Link className="wf-act wf-act-soft" to={runPath(task, run.run_id)}
          aria-label={'Review ' + title(run.plan_id) + ' v' + run.revision}>Review</Link>
      </article>)}
      {going.length > 0 && needs.length > 0 && <h3 className="wf-section">Running</h3>}
      {going.length > 0 && <ul className="wf-rows">{going.map(run => <RunLink key={run.run_id} task={task} run={run} icon={Timer}/>)}</ul>}
    </section>
    {children}
    {last && <section aria-label="Last result" className="wf-group" hidden={view !== 'active'}>
      <h2 className="wf-eyebrow">Last result</h2><ul className="wf-rows" data-bare="">{ends(last)}</ul>
    </section>}
    <section aria-label="Finished runs" className="wf-group" hidden={view !== 'history'}>
      <h2 className="wf-title">Finished runs</h2>
      {error ? <p role="status" className="wf-support">Run status unavailable.</p> : !ended.length ?
        <p className="wf-support">No finished run for this task yet.</p> : <ul className="wf-rows">{ended.map(ends)}</ul>}
    </section>
  </>
}

/** When the run last changed, 0 when it recorded nothing yet. */
const at = (run: RunProjection) => Date.parse(run.events.at(-1)?.at ?? '') || 0

function RunLink({task, run, icon}: {task: string; run: RunProjection; icon: typeof Timer}) {
  return <li><Link className="wf-row" to={runPath(task, run.run_id)}><RoundIcon icon={icon}/>
    <Copy name={<span className="wf-cap">{title(run.plan_id)}</span>} detail={<>
      v{run.revision} · {title(run.state)}{terminal(run.state) ? !!at(run) && ' · ' + time(new Date(at(run)).toISOString()) :
        run.next_wake && ' · Next eligible ' + time(run.next_wake)}</>}/>
    <ChevronRight className="wf-arrow" aria-hidden="true"/></Link></li>
}

type Snapshot = {run: RunProjection; plan?: PlanRevision; drive?: DriveOffer; inputs?: ReviewedInputs}
type StopState = 'idle' | 'pending' | 'sending' | 'confirmed'

function OwnerRun({target, store, phone = enrolledPhone}: Props) {
  const navigate = useNavigate()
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
  const opening = useRef(false)
  const toggling = useRef(false)
  const [recheck, hold] = useState(false)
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
      if (live()) {
        last.current = run
        replace({run, plan})
        report('')
        if (plan && stopping.current==='idle') {
          if (run.state==='paused' && !standardResume(plan)) {
            const inputs=await inspectBound(target.task,run,plan,()=>live() && stopping.current==='idle')
            if (inputs && live()) replace({run,plan,inputs})
          } else {
            const drive=await driveOffer(store,target,run,plan,live)
            if (drive && live()) replace({run,plan,drive})
          }
        }
      }
    } catch {
      if (live()) {
        last.current = undefined
        replace(undefined)
        report('Run status unavailable. Check the connection and refresh before continuing.')
      }
    }
  }, [generation, owner, target, store, key])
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
  async function handoff() {
    if (!run || !snapshot?.drive || !snapshot.plan || !active() || changing || opening.current) return
    opening.current=true
    setChanging(true)
    explain('')
    try {
      const opened=await openDrive(store,target,run,snapshot.plan,snapshot.drive,active)
      if (!opened && active()) explain('Drive unavailable or the run changed. Check the latest state here.')
    } finally {
      opening.current=false
      if (current()) { setChanging(false); void refresh() }
    }
  }
  async function pause(paused: boolean) {
    if (!run || !active() || changing || toggling.current || stale(run) ||
        (!paused && (recheck || !run.can_resume || unresolved(run) ||
          (!standardResume(snapshot?.plan) && !snapshot?.inputs)))) return
    toggling.current=true
    setChanging(true)
    explain('')
    try {
      if (!paused) {
        const plan=await savedPlan(store,run)
        if (!active() || JSON.stringify(plan)!==JSON.stringify(snapshot?.plan)) throw new Error('Changed')
        if (!standardResume(plan)) {
          if (!snapshot?.inputs) throw new Error('Changed')
          const result=await resumeReviewed(store,target.task,run,plan,snapshot.inputs,active)
          if (current() && stopping.current==='idle' && result!=='resumed') {
            hold(true)
            explain(result==='uncertain'?'Checking what happened… Refresh this run before continuing.':
              'The required file changed. Refresh this run before continuing.')
          }
          return
        }
      }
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
      toggling.current=false
    }
  }
  if (hidden) return null
  const display = routinesOn() && run
  const label = !display ? '' : unresolved(display) || display.state==='needs_owner' ? 'Needs review' :
    display.state==='done' ? 'Finished' : terminal(display.state) ? 'Stopped' :
    display.state==='paused' || display.state==='pending' ? 'Paused' : 'Running'
  const inputHold = run?.state==='paused' && !standardResume(snapshot?.plan) && !snapshot?.inputs
  const controls = run && stop === 'idle' && !terminal(run.state) && !stale(run) && enabled
  const facts = enabled && run && !stale(run)
  return <section aria-label="Workflow run" className="workflow-library workflow-run">
    <div className="wf-top">
      <Link className="wf-back" to="/life?section=workflows"><ChevronLeft aria-hidden="true"/>Back to workflows</Link>
      <Act look="quiet" icon={RefreshCw} onClick={async()=>{
        await refresh()
        if (current() && last.current && !document.hidden) {hold(false);explain('')}
      }}>Refresh</Act>
    </div>
    {(display || facts) && <header className="wf-group">
      <div className="wf-head">
        {facts && <div className="wf-named"><h2 className="wf-title wf-cap">{title(run.plan_id)}</h2>
          <span className="wf-support">v{run.revision}</span></div>}
        {display ? <StatusBadge tone={label==='Finished'?'success':label==='Needs review'||display.state==='paused'?'warning':'info'}>{label}</StatusBadge> :
          run && <span className="wf-pill wf-cap">{title(run.state)}</span>}
      </div>
      {display && (unresolved(display)?<p role="status" className="wf-lead">Checking what happened…</p>:
        display.state==='pending'?<p className="wf-lead">Waiting for your phone</p>:
        display.state==='paused' && !inputHold && !display.can_resume?<p className="wf-lead">Paused — open Drive to continue</p>:
        display.state==='needs_owner'?<p className="wf-lead">Review the next decision on your phone.</p>:null)}
    </header>}
    {stop === 'sending' && <p role="status" className="wf-note" data-tone="warn">Stop pending. Waiting for confirmation.</p>}
    {stop === 'pending' && <p role="alert" className="wf-note" data-tone="warn">Stop pending. No confirmation yet. Reconnect and retry Stop.</p>}
    {stop === 'confirmed' && <p role="status" className="wf-note" data-tone="grey">Stop acknowledged. Check the final state below.</p>}
    {error && <p role="alert" className="wf-note" data-tone="warn">{error}</p>}
    {hint && <p role="status" className="wf-note" data-tone="grey">{hint}</p>}
    {!run && !error && <p role="status" className="wf-support">Checking live run…</p>}
    {display && display.state==='done' && !unresolved(display) &&
      <Banner tone="good" action="Done" onAction={()=>void navigate('/life?section=workflows')}>
        Run finished. Confirmed outputs · {display.effects.filter(e=>e.result_ref).length}
      </Banner>}
    {!enabled ? <p className="wf-note" data-tone="grey">Workflows are off. Stop is still available for active runs.</p> : run &&
      (stale(run) ? <>
        <p role="status" className="wf-note" data-tone="grey">Stale run. Recheck the task and current device permissions.</p>
        {unresolved(run) && <p role="alert" className="wf-note" data-tone="warn">An issued operation remains unresolved. Check the destination before retrying.</p>}
      </> : <>
        <RunFacts run={run} plan={snapshot.plan}/>
        {snapshot.plan && stop === 'idle' && !changing && <div className="wf-group" key={[run.generation, run.epoch, run.version].join('/')}>
          <Decision store={store} run={run} phone={phone} target={target} active={active}/>
          <Repairs store={store} run={run} active={active}/>
        </div>}
      </>)}
    {controls && snapshot?.inputs && !recheck && !changing &&
      <p className="wf-support">Required inputs verified · {snapshot.inputs.rows.map(row=>row.port).join(', ')}</p>}
    {inputHold && controls && !changing && <p role="status" className="wf-note" data-tone="grey">{snapshot?.plan?'The required file could not be verified.':'The saved plan is unavailable.'} This run stays paused. Stop is still available. {snapshot?.plan && 'For a replacement, review and approve the new file version in a new run.'}</p>}
    {controls && !changing && run.state === 'paused' && !inputHold && !recheck && !(run.owner_paused && run.can_resume && !unresolved(run)) &&
      <p className="wf-support">Resolve any outstanding effect and recheck the device before resuming.</p>}
    <div className="wf-actions" data-dock={run && terminal(run.state) ? undefined : ''}>
      {changing ? <p role="status">Checking run state…</p> : controls &&
        (run.state !== 'paused' ? <Act look="soft" icon={Pause} onClick={() => pause(true)}>Pause</Act> :
          inputHold || recheck ? <Act look="soft" icon={Play} disabled>Resume</Act> :
          run.owner_paused && run.can_resume && !unresolved(run) &&
            <Act look="soft" icon={Play} onClick={() => pause(false)}>Resume</Act>)}
      {display && (terminal(display.state) || stop!=='idle') && <Act look="outline" icon={Square} disabled>Stop</Act>}
      {stop === 'pending' && <Act look="outline" icon={Square} onClick={stopRun}>Retry Stop</Act>}
      {stop === 'idle' && (!run || !terminal(run.state)) && <Act look="outline" icon={Square} onClick={stopRun}>Stop</Act>}
      {display && controls && snapshot?.drive && !changing &&
        <Act look="main" icon={Globe} onClick={handoff}>Open Drive</Act>}
    </div>
  </section>
}

export function RunPage(props: Props) {
  useSurfaceBeta()
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration)
  if (!authOwner()) return <p>Sign in to check your run.</p>
  return <OwnerRun key={[generation, props.target.task, props.target.run].join('/')} {...props}/>
}
