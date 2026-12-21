import type {PlanRevision} from '../../contracts'
import {unresolved, type RunProjection} from '../../data/workflows/runModel'
import {ResultSlot,runSummary} from '../widgets/ResultView'
import {rows, title} from './outline'

export function time(value: string) {
  return Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : 'Unavailable'
}

export function RunFacts({run, plan}: {run: RunProjection; plan?: PlanRevision}) {
  const current = plan && rows(plan.root).find(node => node.node_id === run.node_id)
  const alias = current && 'alias' in current ? current.alias : undefined
  const resource = alias && plan?.resources.find(item => item.alias === alias)
  const needs = resource && ['tab', 'file'].includes(resource.kind) ? 'Visible phone and current target permission' :
    resource && resource.kind === 'agent' ? 'Approved workspace and available agent' :
    run.state === 'needs_owner' ? 'Enrolled phone and owner signature' : 'Current grants at the next step'
  const receipts = run.effects.filter(effect => !!effect.result_ref)
  return <>
    <p>{title(run.plan_id)} · v{run.revision} · {title(run.state)}</p>
    <p>Step {run.node_id} {current && '· ' + title(current.kind)}</p>
    {run.loop_path.length > 0 && <p>Pass {run.loop_path.map(pass => pass + 1).join(' / ')}</p>}
    <p>Bound resource · {resource ? resource.alias + ' · ' + resource.kind + ' v' + resource.version :
      current ? 'No direct resource' : 'Unavailable'}</p>
    <p>Requires · {needs}</p>
    {current && current.kind === 'wait' && <p>Waiting for {title(current.signal)}</p>}
    <p>Next eligible wake · {run.next_wake ? time(run.next_wake) : 'No scheduled wake'}</p>
    <p>Deadline · {time(run.deadline)}</p>
    {unresolved(run) && <p role="alert">An issued operation is unresolved. Check the destination before continuing. It will not be replayed.</p>}
    <h3>Activity</h3>
    {!run.events.length ? <p>No recorded transitions yet.</p> : <ol>
      {run.events.map(event => <li key={event.version}>
        <time dateTime={event.at}>{time(event.at)}</time> · {event.node_id} · {title(event.state)}
      </li>)}
    </ol>}
    <h3>Effects</h3>
    {!run.effects.length ? <p>No requests issued.</p> : <ul>
      {run.effects.map((effect, i) => <li key={i}>{effect.node_id} · {title(effect.operation)} · {title(effect.state)}</li>)}
    </ul>}
    <h3>Outputs</h3>
    {!receipts.length ? <p>No confirmed output yet.</p> : <table>
      <caption>Confirmed references at revision {run.revision}</caption>
      <thead><tr><th scope="col">Step</th><th scope="col">Result reference</th></tr></thead>
      <tbody>{receipts.map((effect, i) => <tr key={i}>
        <th scope="row">{effect.node_id}</th><td>{effect.result_ref}</td>
      </tr>)}</tbody>
    </table>}
    <ResultSlot placement="run" slot={run.run_id} summary={runSummary(run)}/>
  </>
}
