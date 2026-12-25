import {Check, CircleAlert, Square} from 'lucide-react'
import type {PlanRevision} from '../../contracts'
import {terminal, unresolved, type RunProjection} from '../../data/workflows/runModel'
import {ResultSlot,runSummary} from '../widgets/ResultView'
import {stepDetail, stepTitle, time} from './Look'
import {rows, title} from './outline'

type Event = RunProjection['events'][number]
const shown = 4

function Steps({events, from, run, name, detail}: {
  events: readonly Event[]; from: number; run: RunProjection; name: (id: string) => string; detail: (id: string) => string
}) {
  return <ol className="wf-steps" start={from + 1}>{events.map((event, i) => {
    const current = !terminal(run.state) && from + i === run.events.length - 1
    const Icon = ['failed', 'needs_reconciliation'].includes(event.state) ? CircleAlert :
      ['stopped', 'expired'].includes(event.state) ? Square : Check
    return <li key={event.version} data-state={current ? 'current' : Icon === Check ? 'done' : 'ended'}>
      <span className="wf-dot" aria-hidden="true">{current ? from + i + 1 : <Icon/>}</span>
      <span className="wf-copy"><strong><time dateTime={event.at}>{time(event.at)}</time> · <span className="wf-cap">{name(event.node_id)}</span></strong>
        <span className="wf-cap">{[(current || event.state !== 'running' || !detail(event.node_id)) && title(event.state),
          detail(event.node_id)].filter(Boolean).join(' · ')}</span></span>
    </li>
  })}</ol>
}

export function RunFacts({run, plan}: {run: RunProjection; plan?: PlanRevision}) {
  const current = plan && rows(plan.root).find(node => node.node_id === run.node_id)
  const alias = current && 'alias' in current ? current.alias : undefined
  const resource = alias && plan?.resources.find(item => item.alias === alias)
  const needs = resource && ['tab', 'file', 'tab_group'].includes(resource.kind) ? 'Visible phone and current target permission' :
    resource && resource.kind === 'agent' ? 'Approved workspace and available agent' :
    run.state === 'needs_owner' ? 'Enrolled phone and owner signature' : 'Current grants at the next step'
  const name = (id: string) => {
    const node = plan && rows(plan.root).find(item => item.node_id === id)
    return node ? stepTitle(node) : title(id)
  }
  const detail = (id: string) => {
    const node = plan && rows(plan.root).find(item => item.node_id === id)
    return plan && node && node.kind !== 'end' ? stepDetail(node, plan) : ''
  }
  const receipts = run.effects.filter(effect => !!effect.result_ref)
  const earlier = Math.max(0, run.events.length - shown)
  return <>
    {unresolved(run) && <p role="alert" className="wf-note" data-tone="warn">An issued operation is unresolved. Check the destination before continuing. It will not be replayed.</p>}
    <dl className="wf-card wf-facts">
      <div><dt><strong>Next eligible wake</strong></dt><dd className={run.next_wake ? 'wf-clock' : undefined}>{run.next_wake ? time(run.next_wake) : 'No scheduled wake'}</dd></div>
      <div><dt>Deadline</dt><dd><strong>{time(run.deadline)}</strong></dd></div>
    </dl>
    <section className="wf-group">
      <h3 className="wf-eyebrow">Activity</h3>
      {!run.events.length ? <p className="wf-support">No recorded transitions yet.</p> : <>
        {earlier > 0 && <details className="wf-more"><summary>Show {earlier} earlier</summary>
          <Steps events={run.events.slice(0, earlier)} from={0} run={run} name={name} detail={detail}/></details>}
        <Steps events={run.events.slice(earlier)} from={earlier} run={run} name={name} detail={detail}/>
      </>}
    </section>
    <section className="wf-card">
      <h3 className="wf-eyebrow">Current step</h3>
      <p className="wf-strong"><span className="wf-cap">{name(run.node_id)}</span>{current && ' · ' + title(current.kind)}</p>
      {(run.loop_path.length > 0 || current?.kind === 'wait') && <p className="wf-support">
        {run.loop_path.length > 0 && <span>Pass {run.loop_path.map(pass => pass + 1).join(' / ')}</span>}
        {run.loop_path.length > 0 && current?.kind === 'wait' && ' · '}
        {current?.kind === 'wait' && <span>Waiting for {title(current.signal)}</span>}</p>}
      <dl className="wf-facts">
        <div><dt>Bound resource</dt><dd>{resource ? resource.alias + ' · ' + resource.kind + ' v' + resource.version :
          current ? 'No direct resource' : 'Unavailable'}</dd></div>
        <div><dt>Requires</dt><dd>{needs}</dd></div>
      </dl>
    </section>
    <section className="wf-card">
      <h3 className="wf-eyebrow">Effects</h3>
      {!run.effects.length ? <p className="wf-support">No requests issued.</p> : <ul className="wf-lines">
        {run.effects.map((effect, i) => <li key={i}><strong className="wf-cap">{name(effect.node_id)}</strong>{' · ' + title(effect.operation) + ' · ' + title(effect.state)}</li>)}
      </ul>}
      <h3 className="wf-eyebrow">Outputs</h3>
      {!receipts.length ? <p className="wf-support">No confirmed output yet.</p> : <table>
        <caption>Confirmed references at revision {run.revision}</caption>
        <thead><tr><th scope="col">Step</th><th scope="col">Result reference</th></tr></thead>
        <tbody>{receipts.map((effect, i) => <tr key={i}>
          <th scope="row" className="wf-cap">{name(effect.node_id)}</th><td>{effect.result_ref}</td>
        </tr>)}</tbody>
      </table>}
    </section>
    <ResultSlot placement="run" slot={run.run_id} summary={runSummary(run)}/>
  </>
}
