import {useState} from 'react'
import type {PlanBlock, PlanNode, PlanRevision} from '../../contracts'
import {children, newStep, replaceRows, stepNames, type Change, type Step} from './outline'
import {StepEditor} from './StepEditor'

type Issue = {row: string; message: string}
type Props = {plan: PlanRevision; block: PlanBlock; change: Change; issue?: Issue; parent?: PlanNode}

function Insert({label, add}: {label: string; add: (kind: Step) => void}) {
  const [open, show] = useState(false)
  return open ? <fieldset><legend>{label}</legend>
    <div className="workflow-fields">{(Object.keys(stepNames) as Step[]).map(kind =>
      <button type="button" key={kind} onClick={() => { show(false); add(kind) }}>{stepNames[kind]}</button>)}
      <button type="button" onClick={() => show(false)}>Cancel insertion</button></div>
  </fieldset> : <button type="button" className="workflow-add" aria-label={label} onClick={() => show(true)}>+ Add step</button>
}

export function Outline({plan, block, change, issue, parent}: Props) {
  const {nodes} = block
  function update(index: number, count: number, replacement?: PlanNode) {
    const next = [...nodes]
    next.splice(index, count, ...(replacement ? [replacement] : []))
    change(replaceRows(plan, block, next))
  }
  function move(index: number, to: number) {
    const next = [...nodes]
    next.splice(to, 0, ...next.splice(index, 1))
    change(replaceRows(plan, block, next))
  }
  function nest(index: number, child: PlanBlock) {
    const owner = nodes[index - 1]
    const expanded = {nodes: [...child.nodes, nodes[index]]}
    const copy = [...nodes]
    if (owner.kind === 'repeat') copy[index - 1] = {...owner, body: expanded}
    if (owner.kind === 'branch') copy[index - 1] = child === owner.then_block ?
      {...owner, then_block: expanded} : {...owner, else_block: expanded}
    copy.splice(index, 1)
    change(replaceRows(plan, block, copy))
  }
  const first = parent ? 0 : 1
  // Only the final root End is pinned. Paths nested in a block may end early.
  const last = !parent && nodes.at(-1)?.kind === 'end' ? nodes.length - 2 : nodes.length - 1
  return <ol className="workflow-outline" aria-label={parent ? 'Nested steps' : 'Steps'}>
    {nodes.map((node, index) => {
      const id = node.node_id
      const name = node.kind === 'start' ? 'Start' : stepNames[node.kind]
      const movable = index >= first && index <= last
      const issueHere = issue?.row === id
      return <li key={id}>
        {index >= first && <Insert label={'Insert before ' + id} add={kind => update(index, 0, newStep(kind, plan, node))}/>}
        <div className="workflow-row" id={'step-' + id} data-invalid={issueHere || undefined}>
          <details>
            <summary aria-keyshortcuts={movable ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
              onKeyDown={event => {
                if (!movable || !event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
                event.preventDefault()
                const to = index + (event.key === 'ArrowUp' ? -1 : 1)
                if (to >= first && to <= last) move(index, to)
              }}>{name} · {id}</summary>
            <StepEditor node={node} plan={plan} set={value => update(index, 1, value)}/>
          </details>
          {issueHere && <p role="alert">{issue.message}</p>}
          {movable && <div className="workflow-fields">
            {index > first && <button type="button" aria-label={'Move up ' + id} onClick={() => move(index, index - 1)}>Move up</button>}
            {index < last && <button type="button" aria-label={'Move down ' + id} onClick={() => move(index, index + 1)}>Move down</button>}
            {index > first && children(nodes[index - 1]).map((child, j) =>
              <button key={j} type="button" aria-label={'Move ' + id + ' into ' + nodes[index - 1].node_id + ' ' + (j + 1)}
                onClick={() => nest(index, child)}>Move into {nodes[index - 1].kind === 'repeat' ? 'repeat' : j ? 'otherwise' : 'if'}</button>)}
            <button type="button" aria-label={'Remove ' + id} onClick={() => update(index, 1)}>Remove</button>
          </div>}
          {children(node).map((child, j) =>
            <fieldset key={j}><legend>{node.kind === 'repeat' ? 'Repeat body' : j ? 'Otherwise' : 'If true'}</legend>
              <Outline plan={plan} block={child} parent={node} issue={issue} change={change}/>
            </fieldset>)}
        </div>
      </li>
    })}
    {last === nodes.length - 1 && <li>
      <Insert label={'Append to ' + (parent?.node_id ?? 'workflow')} add={kind => update(nodes.length, 0, newStep(kind, plan))}/>
    </li>}
  </ol>
}
