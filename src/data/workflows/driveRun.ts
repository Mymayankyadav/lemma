import type {PlanRevision} from '../../contracts'
import {platformPort} from '../../platform/port'
import {isFlagOn} from '../../flags'
import {validId, validRef} from '../../workflows/hosts/adapters'
import {routinesOn} from '../../workflows/routineFlags'
import {authGeneration, authOwner} from '../authBoundary'
import {standardResume} from './reviewInputs'
import {phonePlan, type PhoneContext} from './routines'
import {
  matchDecision, resolveRun, runPath, sameRun, savedPlan, stale, terminal, unresolved,
  type Destination, type RunProjection, type RunStore,
} from './runModel'

export const receiptKey=(owner:string)=>'lemma.workflows.lastRun.'+encodeURIComponent(owner)
const canonical=(run:unknown):run is string=>validId(run) && run===run.toLowerCase()
export function priorRun(owner:string) {
  try {
    const prior=JSON.parse(localStorage.getItem(receiptKey(owner))??'null')
    if (validRef(prior?.task) && canonical(prior?.run)) return runPath(prior.task,prior.run)
  } catch { /* The server run list remains authoritative. */ }
  return null
}

type DriveStore=RunStore & {phoneContext?:()=>Promise<PhoneContext|null>}
type Host={nativePromise(plugin:'LemmaLife',method:'lifeCapabilities'|'browserDrive',
  args:Record<string,string>):Promise<unknown>}
type Capability={ok?:unknown;bridgeVersion?:unknown;enabled?:unknown;capabilities?:{browserDrive?:{available?:unknown}}}

// A48 is an optional extension. The shared port checks the trusted webview
// and native promise headers. Availability also requires the current receiver.
function driveHost() {
  const life=platformPort.life as unknown as {supports:(name:'lifeCapabilities'|'browserDrive')=>boolean}
  if (life.supports('browserDrive')!==true || life.supports('lifeCapabilities')!==true) return
  return (window as Window & {Capacitor?:Host}).Capacitor
}
function permitted(owner:string|null, generation:number, target:Destination, run:RunProjection, active:()=>boolean) {
  return !!owner && owner===authOwner() && generation===authGeneration() && active() && !document.hidden &&
    navigator.onLine && routinesOn() && isFlagOn('driveTasks') && validRef(target.task) && canonical(target.run) &&
    priorRun(owner)===runPath(target.task,target.run) && matchDecision(target,run) &&
    !terminal(run.state) && !stale(run) && !unresolved(run)
}

export async function driveOffer(store:DriveStore, target:Destination, run:RunProjection, plan:PlanRevision,
  active:()=>boolean) {
  const owner=authOwner(), generation=authGeneration()
  const allowed=()=>permitted(owner,generation,target,run,active)
  try {
    if (!store.phoneContext || !allowed() || !phonePlan(plan) ||
        (run.state==='paused' && !standardResume(plan))) return
    const host=driveHost()
    if (!host) return
    const reply=await host.nativePromise('LemmaLife','lifeCapabilities',{}) as Capability
    if (!allowed() || reply?.ok!==true || reply.enabled!==true || reply.bridgeVersion!==4 ||
        reply.capabilities?.browserDrive?.available!==true) return
    const phone=await store.phoneContext()
    if (phone && allowed() && host===driveHost() && validId(phone.browser_session_ref) &&
        validRef(phone.participant_ref) && phone.generation===run.generation &&
        Date.parse(phone.expires_at)>Date.now()) return {host,phone}
  } catch { /* No receiver. The run page and Stop remain available. */ }
}
export type DriveOffer=NonNullable<Awaited<ReturnType<typeof driveOffer>>>

/** Only the two identifiers cross the optional bridge. Native Drive resolves
 * the selected tab and owns all approvals. A refusal never triggers a retry. */
export async function openDrive(store:DriveStore, target:Destination, seen:RunProjection,
  plan:PlanRevision, shown:DriveOffer, active:()=>boolean) {
  const owner=authOwner(), generation=authGeneration()
  const allowed=()=>permitted(owner,generation,target,seen,active)
  try {
    if (!allowed()) return false
    const fresh=await driveOffer(store,target,seen,plan,allowed)
    if (!fresh || fresh.host!==shown.host || fresh.phone.browser_session_ref!==shown.phone.browser_session_ref ||
        fresh.phone.participant_ref!==shown.phone.participant_ref || !(Date.parse(shown.phone.expires_at)>Date.now())) return false
    const [run,pinned]=await Promise.all([resolveRun(store,target.run),savedPlan(store,seen)])
    if (!allowed() || !sameRun(run,seen) || !matchDecision(target,run) || stale(run) || unresolved(run) ||
        run.decision?.id!==seen.decision?.id || run.decision?.revision!==seen.decision?.revision ||
        run.decision?.digest!==seen.decision?.digest || JSON.stringify(pinned)!==JSON.stringify(plan) ||
        !(Date.parse(fresh.phone.expires_at)>Date.now()) || driveHost()!==fresh.host) return false
    const reply=await fresh.host.nativePromise('LemmaLife','browserDrive',{task:target.task,run:target.run})
    return !!reply && typeof reply==='object' && 'ok' in reply && reply.ok===true
  } catch { return false }
}
