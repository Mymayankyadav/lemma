import {useEffect, useRef, useState} from 'react'
import {openDecision, type Phone} from '../../data/workflows/decision'
import {matchDecision, stale, unresolved, type Destination, type RunProjection, type RunStore} from '../../data/workflows/runModel'
import {ChevronRight, Globe, Wrench} from 'lucide-react'
import {Act, RoundIcon, span} from './Look'
import {title} from './outline'
import {reviewRepair} from './repair'

type Props = {store: RunStore; run: RunProjection; active: () => boolean}

export function Decision({store, run, active, phone, target}: Props & {phone: Phone; target: Destination}) {
  const busy = useRef(false)
  const [report, say] = useState('')
  if (!matchDecision(target, run)) return <p role="status" className="wf-note" data-tone="warn">This Inbox link is stale. Refresh the original request.</p>
  if (run.state !== 'needs_owner') return null
  if (!run.decision || !phone.available()) return <p className="wf-note" data-tone="soft">Review the current request in Inbox on your enrolled phone.</p>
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
  return <section aria-label="Inbox decision" className="wf-card">
    <p className="wf-strong">A signature is required on your enrolled phone.</p>
    {!busy.current && <Act look="soft" icon={Globe} onClick={inspect}>Open Drive on phone</Act>}
    {report && <p role="status" className="wf-support">{report}</p>}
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
  const value = (item: unknown) => <pre>{JSON.stringify(item, null, 2)}</pre>
  return <section aria-label="Repair review" className="wf-group">
    <div className="wf-card">
      <div className="wf-row"><RoundIcon icon={Wrench}/><h3 className="wf-strong">Proposed repairs</h3></div>
      {message && <p role="status" className="wf-support">{message}</p>}
      <div className="wf-actions"><Act look="soft" onClick={() => load()}>Find saved revisions</Act>
        {revisions?.map(v => <Act key={v} look="outline" onClick={() => load(v)}>Compare v{v}</Act>)}</div>
    </div>
    {review && <>
      <h4 className="wf-title" data-small="">Current v{review.base.revision} → Proposed v{review.next.revision}</h4>
      {review.diff.length > 0 && <ul className="wf-rows">{review.diff.map(item => <li key={item.id} className="wf-change">
        <strong className="wf-cap">{title(item.id)}</strong>
        <span className="wf-eyebrow">Before</span>
        <details><summary><span>{item.before ? title(item.before.kind) + ' at ' + (item.from! + 1) : 'Absent'}</span><ChevronRight className="wf-arrow" aria-hidden="true"/></summary>
          {value(item.before)}</details>
        <span className="wf-eyebrow">Proposed</span>
        <details data-next=""><summary><span>{item.after ? title(item.after.kind) + ' at ' + (item.to! + 1) : 'Removed'}</span><ChevronRight className="wf-arrow" aria-hidden="true"/></summary>
          {value(item.after)}</details>
      </li>)}</ul>}
      {review.fields.length > 0 && <div className="wf-rows">{review.fields.map(key => <details key={key} className="wf-fold">
        <summary><span className="wf-copy"><span>Changed {title(key)}</span></span><ChevronRight className="wf-arrow" aria-hidden="true"/></summary>
        <div className="wf-fold-body"><p className="wf-eyebrow">Before</p>{value(review.base[key])}
          <p className="wf-eyebrow">Proposed</p>{value(review.next[key])}</div>
      </details>)}</div>}
      <section className="wf-card">
        <h4 className="wf-strong">Simulation only</h4>
        <dl className="wf-facts">
          {review.samples.map(sample => <div key={sample.scenario}>
            <dt><span className="wf-cap">{sample.scenario}</span></dt><dd className="wf-value"><span className="wf-cap">{title(sample.state)}</span> · maximum {sample.maximum.steps} steps</dd>
          </div>)}
          <div><dt>Deadline change</dt><dd className="wf-value">{review.next.budgets.deadline_ms === review.base.budgets.deadline_ms ? 'Unchanged' :
            (review.next.budgets.deadline_ms > review.base.budgets.deadline_ms ? '+' : '−') +
              span(Math.abs(review.next.budgets.deadline_ms - review.base.budgets.deadline_ms))}</dd></div>
          <div><dt>New permissions</dt><dd className="wf-value">{review.next.permitted_operations.filter(op =>
            !review.base.permitted_operations.includes(op)).join(', ') || 'None'}</dd></div>
        </dl>
      </section>
      <p className="wf-support">{review.cursor ? 'Possible resume point · ' + review.cursor : 'Start a fresh run after review.'}</p>
      {unresolved(run) && <p className="wf-support">Resolve the outstanding effect before starting again.</p>}
      <p className="wf-note" data-tone="soft">Review does not apply a change. A plan change and subsequent effects need fresh authorization.</p>
      <Act look="plain" onClick={() => show(undefined)}>Close comparison</Act>
    </>}
  </section>
}
