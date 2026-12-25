import {readProposal, readShareScope, type Proposal, type ShareScope} from './proposal.ts'
export type Provider = 'claude_code' | 'codex'
export type Mode = 'pull' | 'manual' | 'wake'
export interface HostIdentity {
  provider: Provider
  installation_ref: string
  workspace_ref: string
  host_task_ref: string
}
export interface Binding extends HostIdentity {
  binding_id: string
  mode: Mode
  owner: string
  expires_ms: number
}
type Tool = 'workflow.claim' | 'workflow.report'
interface Capabilities extends HostIdentity {
  owner: string
  tools: readonly string[]
  modes: readonly Mode[]
  authenticated: boolean
  expires_ms: number
  revoked: boolean
}
interface Ticket { event_id: string, binding_id: string, expires_ms: number }
export interface HostRuntime {
  /** Read this from the installed task, never from plan input. */
  probe(): Promise<Capabilities>
  call(tool: Tool, fields: Record<string, unknown>): Promise<unknown>
  /** Optional provider transport must authenticate and atomically consume the event. */
  consumeVerifiedTrigger?(event: Ticket): Promise<boolean>
}
export interface Consultation {
  request_id: string
  input_ref: string
  kind: 'start' | 'consult'
  deadline_ms: number
  scope?: ShareScope
}
export type Answer = { result_ref: string; proposal?: Proposal } | { quota: true }
export type Pickup =
  | { status: 'unsupported' | 'unverified' | 'expired' | 'idle' | 'phone_pending' | 'denied' }
  | { status: 'backoff', retry_at: string }
  | { status: 'reported', receipt_id: string, synthetic: boolean }

export const validRef = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{8,96}$/.test(value)
export const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
const record = (v: unknown): v is Record<string,unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const stamp = (v: unknown) => typeof v === 'string' ? Date.parse(v) : NaN
const sequence = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 2147483647

function adapter(provider: Provider, runtime: HostRuntime, now = Date.now) {
  async function probe(binding: Binding) {
    const capabilities = await runtime.probe()
    if (provider !== binding.provider || capabilities.provider !== provider || !capabilities.authenticated ||
        capabilities.revoked || !binding.owner || binding.owner !== capabilities.owner || !validId(binding.binding_id) ||
        !(['installation_ref','workspace_ref','host_task_ref'] as const).every(key =>
          validRef(binding[key]) && binding[key] === capabilities[key])) return 'denied'
    if (!(binding.expires_ms > now() && capabilities.expires_ms > now())) return 'expired'
    if (!capabilities.tools.includes('workflow.claim') || !capabilities.tools.includes('workflow.report') ||
        !capabilities.modes.includes(binding.mode) ||
        (binding.mode === 'wake' && !runtime.consumeVerifiedTrigger)) return 'unsupported'
    return 'available'
  }
  async function pickup(binding: Binding, answer: (job: Consultation) => Promise<Answer>,
    event?: Ticket): Promise<Pickup> {
    const status = await probe(binding)
    if (status !== 'available') return { status }
    if (binding.mode === 'wake' && (!event || !validId(event.event_id) || event.binding_id !== binding.binding_id ||
      !(event.expires_ms > now()) || !await runtime.consumeVerifiedTrigger?.(event))) return { status: 'unsupported' }
    const { binding_id, mode, installation_ref, workspace_ref, host_task_ref } = binding
    const identity = { binding_id, provider, mode, installation_ref, workspace_ref, host_task_ref }
    const job = await runtime.call('workflow.claim', identity)
    if (!record(job)) return { status: 'denied' }
    if (job.status === 'idle' || job.status === 'phone_pending' || job.status === 'unverified') return { status: job.status }
    if (job.status === 'backoff' && typeof job.retry_at === 'string' && stamp(job.retry_at) > now()) {
      return { status: 'backoff', retry_at: job.retry_at }
    }
    const synthetic = job.kind === 'probe'
    if (job.status !== 'claimed' || !validId(job.request_id) || !validId(job.lease_id) || !validRef(job.input_ref) ||
        !sequence(job.revision) || !sequence(job.epoch) || job.reply_schema !== (synthetic ? 'echo_ref' : 'result_ref') ||
        (synthetic ? job.revision !== 0 || job.epoch !== 0 : job.revision === 0)) return { status: 'denied' }
    const deadline_ms = Math.min(stamp(job.lease_until), stamp(job.deadline), binding.expires_ms)
    if (!(deadline_ms > now())) return { status: 'expired' }
    const scope = 'scope' in job ? readShareScope(job.scope,job.request_id,job.epoch as number,now()) : null
    if ('scope' in job && (!scope || job.kind !== 'consult' || job.input_ref !== job.request_id)) return {status:'denied'}
    let reply: Answer
    if (synthetic) reply = { result_ref: job.input_ref }
    else if (job.kind === 'consult' || job.kind === 'start') {
      reply = await answer({ request_id: job.request_id, input_ref: job.input_ref, kind: job.kind, deadline_ms, ...(scope && {scope}) })
    } else return { status: 'denied' }
    if (!record(reply)) return {status:'denied'}
    if (scope && !('quota' in reply)) {
      if (Object.keys(reply).length !== 2 || !readProposal(reply.proposal,scope,now()) ||
          reply.proposal?.envelope.result_ref !== reply.result_ref) return {status:'denied'}
    } else if (Object.keys(reply).length !== 1 ||
        !('quota' in reply ? reply.quota === true : validRef(reply.result_ref))) return { status: 'denied' }
    const current = await probe(binding)
    if (current !== 'available') return { status: current }
    if (deadline_ms <= now()) return { status: 'expired' }
    const result = await runtime.call('workflow.report', {
      ...identity, lease_id: job.lease_id, request_id: job.request_id, epoch: job.epoch, revision: job.revision,
      ...('quota' in reply ? { outcome: 'quota' } : { outcome: 'ok', result_ref: reply.result_ref, ...(scope && {proposal:reply.proposal}) }),
    })
    if (!record(result)) return { status: 'denied' }
    if (result.status === 'backoff' && typeof result.retry_at === 'string' && stamp(result.retry_at) > now()) {
      return { status: 'backoff', retry_at: result.retry_at }
    }
    if (result.status !== 'reported' || !validId(result.receipt_id) || 'quota' in reply) return { status: 'denied' }
    return { status: 'reported', receipt_id: result.receipt_id, synthetic }
  }
  return { probe, pickup }
}

export const claudeCodeAdapter = (runtime: HostRuntime, now?: () => number) => adapter('claude_code', runtime, now)
export const codexAdapter = (runtime: HostRuntime, now?: () => number) => adapter('codex', runtime, now)
