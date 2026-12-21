import {useEffect, useRef, useState} from 'react'
import {openDecision, type Phone} from '../../data/workflows/decision'
import {matchDecision, stale, unresolved, type Destination, type RunProjection, type RunStore} from '../../data/workflows/runModel'
import {title} from './outline'
import {reviewRepair} from './repair'

type Props = {store: RunStore; run: RunProjection; active: () => boolean}

export function Decision({store, run, active, phone, target}: Props & {phone: Phone; target: Destination}) {
  const busy = useRef(false)
  const [report, say] = useState('')
  if (!matchDecision(target, run)) return <p role="status">This Inbox link is stale. Refresh the original request.</p>
  if (run.state !== 'needs_owner') return null
  if (!run.decision || !phone.available()) return <p>Review the current request in Inbox on your enrolled phone.</p>
  async function inspect() {
    if (busy.current || !active()) return
    busy.current = true
    say('Checking the current Inbox request…')
    try {
      const opened = await openDecision(store, target, run, phone, active)
      if (opened) {
        say('Sent to the phone for review. Refresh to check the result.')
        return
      }
    } catch { /* No native action follows a stale or inaccessible request. */ }
    busy.current = false
    say('Request changed or unavailable. Refresh before reviewing.')
  }
  return <section aria-label="Inbox decision">
    <p>A signature is required on your enrolled phone.</p>
    {!busy.current && <button type="button" onClick={inspect}>Open Drive on phone</button>}
    {report && <p role="status">{report}</p>}
  </section>
}

type Review = Awaited<ReturnType<typeof reviewRepair>>

export function Repairs({store, run, active}: Props) {
  const [revisions, options] = useState<number[]>()
  const [review, show] = useState<Review>()
  const [message, say] = useState('')
  const alive = useRef(true)
  const request = useRef(0)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; request.current++ }
  }, [])
  async function load(revision?: number) {
    const attempt = ++request.current
    const current = () => alive.current && active() && attempt === request.current
    show(undefined)
    say('Checking published revisions…')
    try {
      if (revision) {
        const result = await reviewRepair(store, run, revision)
        if (current()) { show(result); say('') }
      } else {
        const saved = await store.list()
        if (!current()) return
        const versions = saved.filter(item => item.plan.plan_id === run.plan_id && item.plan.revision > run.revision)
          .map(item => item.plan.revision)
        options(versions)
        say(versions.length ? '' : 'No newer saved revision for this plan.')
      }
    } catch {
      if (current()) say('The run or revision changed. Refresh before reviewing.')
    }
  }
  if (stale(run) || !['paused','needs_owner','needs_reconciliation','failed'].includes(run.state)) return null
  return <section aria-label="Repair review">
    <h3>Proposed repairs</h3>
    <button type="button" onClick={() => load()}>Find saved revisions</button>
    {message && <p role="status">{message}</p>}
    {revisions?.map(v => <button key={v} type="button" onClick={() => load(v)}>Compare v{v}</button>)}
    {review && <>
      <h4>Current v{review.base.revision} → Proposed v{review.next.revision}</h4>
      <ul>{review.diff.map(item => <li key={item.id}>
        <strong>{item.id}</strong>
        <details><summary>Before · {item.before ? title(item.before.kind) + ' at ' + (item.from! + 1) : 'Absent'}</summary>
          <pre>{JSON.stringify(item.before, null, 2)}</pre></details>
        <details><summary>Proposed · {item.after ? title(item.after.kind) + ' at ' + (item.to! + 1) : 'Removed'}</summary>
          <pre>{JSON.stringify(item.after, null, 2)}</pre></details>
      </li>)}</ul>
      {review.fields.map(key => <details key={key}>
        <summary>Changed {title(key)}</summary>
        <p>Before</p><pre>{JSON.stringify(review.base[key], null, 2)}</pre>
        <p>Proposed</p><pre>{JSON.stringify(review.next[key], null, 2)}</pre>
      </details>)}
      <p>Deadline change · {review.next.budgets.deadline_ms - review.base.budgets.deadline_ms} ms</p>
      <p>New permissions · {review.next.permitted_operations.filter(op =>
        !review.base.permitted_operations.includes(op)).join(', ') || 'None'}</p>
      <p>{review.cursor ? 'Possible resume point · ' + review.cursor : 'Start a fresh run after review.'}</p>
      {unresolved(run) && <p>Resolve the outstanding effect before starting again.</p>}
      <h4>Simulation only</h4>
      <ul>{review.samples.map(sample => <li key={sample.scenario}>
        {sample.scenario} · {title(sample.state)} · maximum {sample.maximum.steps} steps
      </li>)}</ul>
      <p>Review does not apply a change. A plan change and subsequent effects need fresh authorization.</p>
      <button type="button" onClick={() => show(undefined)}>Close comparison</button>
    </>}
  </section>
}
