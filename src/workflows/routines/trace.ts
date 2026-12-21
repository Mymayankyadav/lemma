import type {PlanNode, PlanRevision, PlanType, PlanUnit} from '../../contracts'

export const windowMs = 15 * 60_000
export const maxActions = 24
type Kind = 'observe' | 'wait' | 'transform' | 'consult' | 'branch' | 'write' | 'notify'
export type Action = Readonly<{
  kind: Kind
  step: number
  value_type: PlanType
  unit: PlanUnit
  delay: number
  version: number
  target?: 'tab' | 'file'
  uncertain: boolean
}>
type Event = {
  owner: string
  session: string
  scope: 'personal' | 'private'
  secret: boolean
  related: boolean
  evidence: boolean
  effectEvidence?: boolean
  node: string
  at: number
}

function flatten(nodes: readonly PlanNode[]): PlanNode[] {
  return nodes.flatMap(n => [n, ...(n.kind === 'repeat' ? flatten(n.body.nodes) :
    n.kind === 'branch' ? [...flatten(n.then_block.nodes), ...flatten(n.else_block.nodes)] : [])])
}

/** No literal value, source name, alias, approval, receipt or absolute clock
 * crosses this boundary. The step ordinal preserves repeated references. */
function project(plan: PlanRevision, step: number, node: PlanNode, evidence: boolean): Action | null {
  const field = node.kind === 'transform' || node.kind === 'consult' ? node.inputs[0] :
    node.kind === 'observe' ? node.outputs[0] : undefined
  if (field?.value_type === 'capture' || (node.kind === 'observe' && node.effect !== 'read')) return null
  const base = {step, value_type: field?.value_type ?? 'text', unit: field?.unit ?? 'none', delay: 0,
    version: 1, uncertain: !evidence}
  switch (node.kind) {
    case 'wait': return {...base, kind: node.kind, delay: node.timeout_ms, uncertain: !evidence || node.signal !== 'time'}
    case 'observe': {
      const source = plan.resources.find(r => r.alias === node.alias)
      if (!source || (source.kind !== 'tab' && source.kind !== 'file')) return null
      return {...base, kind: node.kind, target: source.kind, version: source.version, uncertain: !evidence || node.outputs.length !== 1}
    }
    case 'transform':
    case 'consult': return {...base, kind: node.kind, uncertain: !evidence || node.inputs.length !== 1 ||
      (node.kind === 'transform' && node.operation !== 'map_fields')}
    case 'branch': return {...base, kind: node.kind, value_type: 'boolean', uncertain: true}
    case 'write': return {...base, kind: node.kind, value_type: 'document', version: node.expected_version}
    case 'notify': return {...base, kind: node.kind}
    // A stage or decision is never reusable evidence of permission.
    default: return null
  }
}

/** Only a caller that owns a selected, validated session gets a writer.
 * A closed or revoked writer cannot be reopened by delayed deliveries. */
export function recordWindow(owner: string, session: string, plan: PlanRevision,
  current: () => boolean, now = Date.now, storage = sessionStorage) {
  if (!owner || !session || !current()) throw new Error('Choose an active session.')
  const start = now(), stop = start + windowMs
  const key = 'lemma.routine.' + crypto.randomUUID()
  const nodes = flatten(plan.root.nodes)
  const trace: Action[] = []
  let state: 'active' | 'closed' | 'discarded' = 'active'
  let last = start
  function discard() {
    trace.length = 0
    state = 'discarded'
    try { storage.removeItem(key) } catch { /* Drop the memory copy even if storage has been disabled. */ }
  }
  function record(event: Event, snapshot: boolean) {
    const time = now()
    if (!current()) { discard(); return false }
    // A validated run snapshot may arrive after expiry. Its events must still
    // have occurred inside the original window. Live writers close on time.
    if (state !== 'active' || time < last || (!snapshot && time >= stop) || trace.length >= maxActions ||
        event.owner !== owner || event.session !== session || event.related !== true ||
        event.scope !== 'personal' || event.secret !== false || !Number.isSafeInteger(event.at) ||
        event.at < last || event.at >= stop || event.at > time) return false
    const index = nodes.findIndex(node => node.node_id === event.node)
    if (index < 0) return false
    const node = nodes[index]
    const external = node.effect !== 'none' && node.effect !== 'wait'
    const action = project(plan, index, node, event.evidence === true && (!external || event.effectEvidence === true))
    if (!action) return false
    last = event.at
    trace.push(Object.freeze(action))
    try { storage.setItem(key, JSON.stringify(trace)) }
    catch { discard(); throw new Error('Session storage is unavailable.') }
    return true
  }
  function finish(): readonly Action[] {
    if (!current()) discard()
    if (state === 'discarded') return []
    state = 'closed'
    return trace.slice()
  }
  return {
    append: (event: Event) => record(event, false),
    appendSnapshot: (event: Event) => record(event, true),
    deadline: stop, finish, discard, count: () => trace.length,
  }
}

export type Group = {index: number; width: number; count: number}

/** Prefer the shortest repeated block. Never infer over a trimmed gap,
 * uncertain step, changed selector or different typed reference. */
export function groups(trace: readonly Action[], include: readonly boolean[]): Group[] {
  const parts: Group[] = []
  for (let index = 0; index < trace.length;) {
    if (!include[index]) { index++; continue }
    let part = {index, width: 1, count: 1}
    for (let width = 1; index + 2 * width <= trace.length; width++) {
      const equal = (pass: number) => Array.from({length: width}, (_, j) => index + j).every(i => {
        const other = i + width * pass
        return include[i] && include[other] && !trace[i].uncertain &&
          JSON.stringify(trace[i]) === JSON.stringify(trace[other])
      })
      if (equal(1)) {
        let count = 2
        while (count < 12 && equal(count)) count++
        part = {index, width, count}
        break
      }
    }
    parts.push(part)
    index += part.width * part.count
  }
  return parts
}
