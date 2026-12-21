import {isFlagOn} from '../../flags'
import {driveRequestLink} from '../../features/proposals/aiInboxModel'
import {isNative} from '../../platform/native'
import type {ApprovalInboxRow} from '../approval-inbox'
import {authGeneration, authOwner} from '../authBoundary'
import {getMoneyOwnerSession} from '../money/session'
import {matchDecision, resolveRun, sameRun, stale, unresolved, type Destination, type RunProjection, type RunStore} from './runModel'

async function inboxRow(id: string): Promise<ApprovalInboxRow | null> {
  const session = await getMoneyOwnerSession()
  if (!session.sessionId || authOwner() !== session.owner) return null
  const {data, error} = await session.client.from('approval_inbox').select('*')
    .eq('family', 'drive_request').eq('request_id', id).maybeSingle()
  session.assertCurrent()
  return error ? null : data
}

export type Phone = {
  available: () => boolean
  lookup: typeof inboxRow
  open: (link: string) => void
}
export const enrolledPhone: Phone = {
  available: () => isNative() && isFlagOn('driveTasks'),
  lookup: inboxRow,
  open: link => window.location.assign(link),
}

/** A single native handoff. No web approval, denial, edit, signing or Inbox write. */
export async function openDecision(store: RunStore, target: Destination, seen: RunProjection, phone: Phone,
  active: () => boolean) {
  const owner = authOwner(), generation = authGeneration(), d = seen.decision
  const allowed = () => !!owner && authOwner() === owner && authGeneration() === generation &&
    isFlagOn('workflows') && active() && phone.available()
  if (!allowed() || !d || !matchDecision(target, seen) || seen.state !== 'needs_owner' ||
      stale(seen) || unresolved(seen)) return false
  const row = await phone.lookup('drive_request:' + d.id + ':' + d.revision)
  if (!allowed() || !row || row.family !== 'drive_request' || row.preview?.task !== target.task ||
      row.preview.id !== d.id || row.preview.revision !== d.revision || row.preview.digest !== d.digest) return false
  const current = await resolveRun(store, target.run)
  const link = driveRequestLink(row, Date.now())
  if (!allowed() || !link || !sameRun(current, seen) || stale(current) || unresolved(current) ||
      current.decision?.id !== d.id || current.decision.revision !== d.revision ||
      current.decision.digest !== d.digest) return false
  phone.open(link)
  return true
}
