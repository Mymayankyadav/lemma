import { useEffect, useState, useSyncExternalStore } from 'react'
import { authGeneration, authOwner, onAccountChange } from '../../data/authBoundary'
import { getMode } from '../../data/mode'
import { getMoneyOwnerSession } from '../../data/money/session'
import { agentGate, type Workspace } from '../../data/workflows/consultation'
import { validId } from './adapters'
import { selectPickup, type PickupProof } from './pickup'

type StatusRow = PickupProof & { binding_expires: string; paused: boolean }
export type Selection = ReturnType<typeof selectPickup>
type Target = Pick<Workspace,'binding'|'provider'|'installation'|'workspace'|'task'>
const validTarget = (target?: Target) => target && validId(target.binding)
const refresh = new EventTarget()
export const refreshPickup = () => refresh.dispatchEvent(new Event('pickup'))

async function ownerCall(binding?: string) {
  const owner = authOwner(), generation = authGeneration()
  function check() {
    if (!owner || authOwner() !== owner || authGeneration() !== generation || getMode() !== 'live' ||
      (binding ? !validId(binding) : !agentGate())) throw new Error('Pickup unavailable')
  }
  check()
  const session = await getMoneyOwnerSession()
  session.assertCurrent()
  check()
  if (!session.sessionId || session.owner !== owner) throw new Error('Account changed')
  const {data,error} = binding
    ? await session.client.rpc('action_bar_pickup_stop',{p_binding:binding})
    : await session.client.rpc('action_bar_pickup_status',{})
  session.assertCurrent()
  check()
  if (error) throw new Error('Could not verify pickup')
  return data
}

export async function stopPickup(binding: string) {
  if (!validId(binding) || await ownerCall(binding) !== true) throw new Error('Stop unconfirmed')
  refreshPickup()
}

export function selectedPickup(target: Target, owner: string, rows: StatusRow[], now: number) {
  const matches = rows.filter(p => p && p.owner === owner && p.binding_id === target.binding &&
    p.installation_ref === target.installation && p.workspace_ref === target.workspace &&
    p.provider === target.provider && p.task_ref === target.task)
  const row = matches[0]
  if (!row) return null
  return selectPickup({
    binding:{ owner, provider:target.provider, binding_id:target.binding, mode:row.wire_mode,
      installation_ref:target.installation, workspace_ref:target.workspace,
      host_task_ref:row.host_task_ref, expires_ms:Date.parse(row.binding_expires) },
    paused:row.paused, revoked:false, generation:row.generation, participant_epoch:row.participant_epoch,
    task_ref:target.task,
  },matches,now)
}

/** Read only. Visibility changes discard old responses and recheck the owner.
 * A UI refresh cannot claim work, renew a heartbeat or resubmit a request. */
export function usePickup(target?: Target) {
  const generation = useSyncExternalStore(onAccountChange,authGeneration,authGeneration)
  const [snapshot,set] = useState<{generation:number; rows:StatusRow[]; owner:string}|null>(null)
  const [now,tick] = useState(Date.now)
  const enabled = !!validTarget(target) && agentGate()
  useEffect(() => {
    if (!enabled) { set(null); return }
    let serial = 0
    const read = () => {
      const n = ++serial, owner = authOwner()
      if (!owner || document.hidden || !navigator.onLine) { set(null); return }
      void ownerCall().then(rows => {
        if (n === serial && Array.isArray(rows)) {
          set({generation,rows,owner})
          tick(Date.now())
        } else if (n === serial) set(null)
      }).catch(() => { if (n === serial) set(null) })
    }
    read()
    const timer = setInterval(read,15000)
    refresh.addEventListener('pickup',read)
    document.addEventListener('visibilitychange',read)
    window.addEventListener('offline',read)
    window.addEventListener('online',read)
    return () => {
      serial++
      clearInterval(timer)
      refresh.removeEventListener('pickup',read)
      document.removeEventListener('visibilitychange',read)
      window.removeEventListener('offline',read)
      window.removeEventListener('online',read)
    }
  },[generation,enabled,target?.binding])
  useEffect(() => {
    const dates = snapshot?.rows.flatMap(p => [p?.expires_at,p?.heartbeat_until,p?.next_at,p?.binding_expires])
      .flatMap(at => at && Date.parse(at)>now ? [Date.parse(at)] : []) ?? []
    if (!dates.length) return
    const timer = setTimeout(() => tick(Date.now()),Math.max(1,Math.min(...dates)-Date.now()))
    return () => clearTimeout(timer)
  },[snapshot,now])
  return enabled && target && !document.hidden && navigator.onLine && snapshot?.generation === generation && snapshot.owner === authOwner()
    ? selectedPickup(target,snapshot.owner,snapshot.rows,Math.max(now,Date.now())) : null
}

const time = (instant:string) => new Date(instant).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
export function pickupLine(state: Selection|null) {
  if (state?.mode === 'active' && state.until) return 'Active now · until ' + time(state.until)
  if (state?.mode === 'scheduled' && state.next) return 'Scheduled · next at ' + time(state.next)
  return state?.mode === 'manual' ? 'Manual' : 'Not connected'
}
