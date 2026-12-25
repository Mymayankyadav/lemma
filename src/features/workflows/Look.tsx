import type {ComponentProps, ReactNode} from 'react'
import {ChevronRight, type LucideIcon} from 'lucide-react'
import type {PlanNode, PlanRevision} from '../../contracts'
import {Button} from '../../ui/v7/Controls'
import {rows, stepNames, title} from './outline'
import './editor.css'

export type Look = 'main' | 'soft' | 'outline' | 'plain' | 'quiet'
/** The app's button in the shapes these screens use. The label is always text. */
export function Act({look = 'plain', icon: Icon, children, className = '', ...props}:
  Omit<ComponentProps<typeof Button>, 'variant'> & {look?: Look; icon?: LucideIcon}) {
  return <Button size="large" variant={look === 'main' ? 'primary' : 'secondary'} {...props}
    className={('wf-act wf-act-' + look + ' ' + className).trim()}>
    {Icon && <Icon aria-hidden="true"/>}{children}</Button>
}

export function RoundIcon({icon: Icon}: {icon: LucideIcon}) {
  return <span className="wf-icon" aria-hidden="true"><Icon/></span>
}
export function Copy({name, detail}: {name: ReactNode; detail?: ReactNode}) {
  return <span className="wf-copy"><strong>{name}</strong>{detail && <span>{detail}</span>}</span>
}

/** One section that opens in place: icon, name, its present value and an arrow. */
export function Fold({icon, name, detail, value, children}: {
  icon: LucideIcon; name: string; detail?: ReactNode; value?: ReactNode; children: ReactNode
}) {
  return <details className="wf-fold">
    <summary><RoundIcon icon={icon}/><span className="wf-copy"><span>{name}</span>{detail && <span>{detail}</span>}</span>
      {value && <span className="wf-value">{value}</span>}<ChevronRight className="wf-arrow" aria-hidden="true"/></summary>
    <div className="wf-fold-body">{children}</div>
  </details>
}

export function Note({tone = 'soft', children}: {tone?: 'soft' | 'grey' | 'good' | 'warn'; children: ReactNode}) {
  return <div className="wf-note" data-tone={tone}>{children}</div>
}

/** Short on the day itself, with the date on any other day. */
export function time(value: string) {
  const date = new Date(value), now = new Date()
  if (!Number.isFinite(date.getTime())) return 'Unavailable'
  const clock = date.toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'})
  if (date.toDateString() === now.toDateString()) return clock
  return date.toLocaleDateString(undefined, {day: 'numeric', month: 'short',
    ...(date.getFullYear() !== now.getFullYear() && {year: 'numeric'})}) + ', ' + clock
}

export function span(ms: number) {
  const [size, unit] = ms >= 3_600_000 && ms % 3_600_000 === 0 ? [3_600_000, 'hour'] :
    ms >= 60_000 && ms % 60_000 === 0 ? [60_000, 'minute'] : ms >= 1000 && ms % 1000 === 0 ? [1000, 'second'] : [1, 'ms']
  const count = Math.round(ms / Number(size))
  return count + ' ' + unit + (unit === 'ms' || count === 1 ? '' : 's')
}

/** A step the owner named keeps its name. A generated ID is replaced by the kind of step. */
export const stepTitle = (node: PlanNode) => node.kind === 'start' ? 'Start' :
  /^step\d+_/.test(node.node_id) || node.node_id === 'end' ? stepNames[node.kind] : title(node.node_id)

const names = (list: readonly {name: string}[]) => list.map(item => title(item.name)).join(', ')
export function stepDetail(node: PlanNode, plan: PlanRevision): string {
  switch (node.kind) {
    case 'start': return plan.trigger.kind === 'manual' ? 'You start it' : 'Starts by ' + title(plan.trigger.kind)
    case 'end': return node.outputs.length ? 'Results · ' + names(node.outputs) : 'Finish'
    case 'group': return 'Read up to five pages while I watch'
    case 'observe': return title(node.effect) + ' ' + title(node.alias) + (node.outputs.length ? ' · ' + names(node.outputs) : '')
    case 'branch': return 'If unknown, ' + title(node.predicate.on_unknown)
    case 'repeat': return node.rule.kind === 'fixed' ? node.rule.count + (node.rule.count === 1 ? ' time' : ' times') :
      'While true · up to ' + node.max_passes + ' passes'
    case 'wait': return node.signal === 'time' ? span(node.timeout_ms) : 'For ' + title(node.signal) + ' · up to ' + span(node.timeout_ms)
    case 'consult': return title(node.alias) + ' · up to ' + span(node.timeout_ms)
    case 'parallel': return node.assignments.length + ' agents, read only'
    case 'transform': return title(node.operation) + ' · ' + title(node.output.name)
    case 'stage':
    case 'write': return 'To ' + title(node.alias) + ' · version ' + node.expected_version
    case 'request_approval': return 'Up to ' + span(node.timeout_ms)
    case 'notify': return 'Send one message'
  }
}

export const stepCount = (plan: PlanRevision) => {
  const count = rows(plan.root).filter(node => node.kind !== 'start' && node.kind !== 'end').length
  return count + (count === 1 ? ' step' : ' steps')
}
export const startName = (plan: PlanRevision) => plan.trigger.kind === 'manual' ? 'Manual start' : 'Starts by ' + title(plan.trigger.kind)
