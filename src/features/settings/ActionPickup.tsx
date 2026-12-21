import { useState } from 'react'
import type { HostStatus } from '../../workflows/hosts'
import { pickupLine, stopPickup, usePickup } from '../../workflows/hosts/pickupStatus'
import { TestConsultation } from '../search/AgentReview'

const label = { active:'Active session', scheduled:'Scheduled', manual:'Manual' }

export function ActionPickup({host,enabled}:{host:HostStatus;enabled:boolean}) {
  const status = usePickup(enabled && host.state === 'verified' ? {
    binding:host.binding_id, provider:host.provider, installation:host.installation_ref,
    workspace:host.workspace_ref, task:host.task_ref,
  } : undefined)
  const [message,say] = useState('')
  const [busy,setBusy] = useState(false)
  async function stop() {
    setBusy(true)
    try {
      await stopPickup(host.binding_id)
      say('Stopped listening. Pending requests stay available.')
    } catch { say('Could not confirm Stop. Check the connection and retry.') }
    finally { setBusy(false) }
  }
  return <section aria-label="Request pickup">
    {enabled && <>
      <p>Pickup · {pickupLine(status)}</p>
      {status?.disconnected && status.mode && <p>Not connected. The request can still be picked up.</p>}
      {!!status?.modes.length && <p>{status.modes.map(mode=>label[mode]).join(' · ')}</p>}
      <p>Last pickup test · {status?.tested ? new Date(status.tested).toLocaleString() : 'Not verified'}</p>
      <TestConsultation binding={host.binding_id}/>
    </>}
    <button type="button" className="v8-control" disabled={busy} onClick={()=>void stop()}>Stop pickup</button>
    <p role="status">{message}</p>
  </section>
}
