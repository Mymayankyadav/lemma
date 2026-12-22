import {useState} from 'react'
import {ChevronRight, Plus} from 'lucide-react'
import type {PlanBlock, PlanNode, PlanRevision} from '../../contracts'
import {children, newStep, replaceRows, stepNames, type Change, type Step} from './outline'
import {Act, stepDetail, stepTitle} from './Look'
import {StepEditor} from './StepEditor'

type Issue = {row: string; message: string}
type Props = {plan: PlanRevision; block: PlanBlock; change: Change; issue?: Issue; parent?: PlanNode}

function Insert({label, add, small = false}: {label: string; add: (kind: Step) => void; small?: boolean}) {
  const [open, show] = useState(false)
  return open ? <fieldset className="wf-form wf-kinds"><legend>{label}</legend>
    <div>{(Object.keys(stepNames) as Step[]).map(kind =>
      <Act key={kind} onClick={() => { show(false); add(kind) }}>{stepNames[kind]}</Act>)}</div>
    <Act look="quiet" onClick={() => show(false)}>Cancel insertion</Act>
  </fieldset> : small ? <button type="button" className="wf-insert" aria-label={label} title={label} onClick={() => show(true)}><Plus aria-hidden="true"/></button> :
    <Act className="workflow-add" icon={Plus} aria-label={label} onClick={() => show(true)}>Add step</Act>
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
      const kind = node.kind === 'start' ? 'Start' : stepNames[node.kind]
      const movable = index >= first && index <= last
      const issueHere = issue?.row === id
      return <li key={id}>
        {index >= first && <Insert small={!!parent || index <= last} label={'Insert before ' + id} add={kind => update(index, 0, newStep(kind, plan, node))}/>}
        <div className="workflow-row" id={'step-' + id} data-invalid={issueHere || undefined}>
          <details>
            <summary aria-keyshortcuts={movable ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
              onKeyDown={event => {
                if (!movable || !event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
                event.preventDefault()
                const to = index + (event.key === 'ArrowUp' ? -1 : 1)
                if (to >= first && to <= last) move(index, to)
              }}><span className="wf-dot" aria-hidden="true">{index + 1}</span>
              <span className="wf-copy"><strong className="wf-cap">{stepTitle(node)}</strong><span className="wf-cap">{stepDetail(node, plan)}</span></span>
              <ChevronRight className="wf-arrow" aria-hidden="true"/></summary>
            <div className="wf-step-body">
              <p className="wf-support">{kind} · {id}</p>
              <StepEditor node={node} plan={plan} set={value => update(index, 1, value)}/>
              {movable && <div className="workflow-fields wf-tools">
                {index > first && <Act look="quiet" aria-label={'Move up ' + id} onClick={() => move(index, index - 1)}>Move up</Act>}
                {index < last && <Act look="quiet" aria-label={'Move down ' + id} onClick={() => move(index, index + 1)}>Move down</Act>}
                {index > first && children(nodes[index - 1]).map((child, j) =>
                  <Act look="quiet" key={j} aria-label={'Move ' + id + ' into ' + nodes[index - 1].node_id + ' ' + (j + 1)}
                    onClick={() => nest(index, child)}>Move into {nodes[index - 1].kind === 'repeat' ? 'repeat' : j ? 'otherwise' : 'if'}</Act>)}
                <Act look="quiet" aria-label={'Remove ' + id} onClick={() => update(index, 1)}>Remove</Act>
              </div>}
            </div>
          </details>
          {issueHere && <p role="alert" className="wf-note" data-tone="warn">{issue.message}</p>}
          {children(node).map((child, j) =>
            <fieldset key={j} className="wf-nest"><legend>{node.kind === 'repeat' ? 'Repeat body' : j ? 'Otherwise' : 'If true'}</legend>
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
