import { isFlagOn } from '../../flags'
import { authGeneration, authOwner, onAccountChange } from '../authBoundary'
import { getMode } from '../mode'
import { getMoneyOwnerSession } from '../money/session'
import { runCalculation, type Bindings, type Scalar } from '../../widgets/calculation'
import { readLayout, type Projection } from '../../widgets/view/layout'
import type { ViewGrant, ViewPackage } from '../../features/widgets/access'
import { HOST_VERSION, packageDigest, readPackage, testPackage, validSlot,
  type WidgetPackage, type WidgetRef, type WidgetSlot } from './package'

export { comparePackages, readPackage, type WidgetPackage, type WidgetRef, type WidgetSlot } from './package'
type SlotInfo = WidgetSlot & { current: string | null, expires_ms: number | null, revoked: boolean, denied: boolean }
export type Version = WidgetRef & {
  artifact: WidgetPackage
  source: string
  passed: number
  slots: SlotInfo[]
}
export interface WidgetAuthority {
  hostVersion: number
  revoked: AbortSignal
  /** Must check source permissions, masks and host eligibility synchronously. */
  allowed(artifact: WidgetPackage, slot: WidgetSlot, digest: string): boolean
  subscribe(notify: () => void): () => void
}
const scopedPlacement=(slot: WidgetSlot)=>slot.placement==='search.result'||slot.placement==='money.widget'
const digestPattern = /^[0-9a-f]{64}$/
const changed = new EventTarget()
function guard() {
  const owner = authOwner(), generation = authGeneration()
  if (!owner || getMode() !== 'live') throw Error('Sign in to manage views')
  return { owner, generation, current: () => owner === authOwner() && generation === authGeneration() && getMode() === 'live' }
}
async function rpc(name: 'widget_versions' | 'widget_current' | 'widget_decide' |
  'widget_placement_status' | 'widget_placement_current' | 'widget_placement_decide', args: Record<string,unknown>, eligible?:()=>boolean) {
  const token = guard()
  const session = await getMoneyOwnerSession()
  if (!token.current() || session.owner !== token.owner || !session.sessionId) throw Error('Session changed')
  session.assertCurrent()
  if (eligible && !eligible()) throw Error('Review unavailable')
  const { data, error } = await session.client.rpc(name,args)
  session.assertCurrent()
  if (error || !token.current()) throw Error('Widget unavailable')
  return data as unknown
}

export async function widgetVersions(id?: string): Promise<Version[]> {
  const token = guard()
  const rows = await rpc('widget_versions',{ p_widget:id ?? null })
  if (!Array.isArray(rows)) throw Error('Invalid widget history')
  const versions: Version[] = []
  for (const row of rows) {
    // A corrupt or forward-only proposal cannot block access to the last good pin.
    try {
      const artifact = readPackage(row.source)
      if ((id && id !== artifact.id) || row.digest !== await packageDigest(row.source) ||
        row.passed !== artifact.fixtures.length || !Array.isArray(row.slots) ||
        !row.slots.every((slot: SlotInfo) => validSlot(slot) && artifact.manifest.placements.some(s =>
          s.placement === slot.placement && s.slot === slot.slot) && (slot.current === null || digestPattern.test(slot.current)) &&
          (slot.expires_ms === null || Number.isSafeInteger(slot.expires_ms)) &&
          typeof slot.revoked === 'boolean' && typeof slot.denied === 'boolean')) continue
      versions.push({ id:artifact.id, revision:artifact.revision, artifact, source:row.source,
        digest:row.digest, passed:row.passed, slots:row.slots })
    } catch { continue }
  }
  if (versions.some(v=>v.slots.some(s=>scopedPlacement(s)))) {
    const statuses=await rpc('widget_placement_status',{p_widget:id??null})
    if (!Array.isArray(statuses)) throw Error('Invalid placement status')
    for(const v of versions) for(const slot of v.slots) if (scopedPlacement(slot)) {
      const status=statuses.find(s=>s.id===v.id && s.digest===v.digest && s.placement===slot.placement && s.slot===slot.slot)
      if (status && Number.isSafeInteger(status.expires_ms) && typeof status.revoked==='boolean') {
        slot.expires_ms=status.expires_ms
        slot.revoked=status.revoked
      }
    }
  }
  if (!token.current()) throw Error('Session changed')
  return versions
}
const sourceName = (artifact: WidgetPackage) => 'Widget · ' + artifact.id
const period = (artifact: WidgetPackage) => artifact.manifest.history_days + ' days'
function projection(artifact: WidgetPackage, values: Scalar[], sample: boolean): Projection {
  const { field, unit } = artifact.output
  return {
    source:sourceName(artifact), period:period(artifact), asOf:sample ? 'Synthetic sample' : new Date().toISOString(),
    labels:values.map((_, i) => (sample ? 'Sample ' : 'Row ') + (i+1)),
    series:[{ field, label:artifact.manifest.title, unit, values }],
  }
}

function sameSlot(a: WidgetSlot, b: WidgetSlot) { return a.placement===b.placement && a.slot===b.slot }
function exactView(candidate: ViewPackage, expected: ViewPackage) {
  return candidate.id===expected.id && candidate.revision===expected.revision && candidate.digest===expected.digest &&
    candidate.calculation===expected.calculation && candidate.layout===expected.layout
}
function viewOf(artifact: WidgetPackage, digest: string): ViewPackage {
  return Object.freeze({ id:artifact.id, revision:artifact.revision, digest, calculation:artifact.calculation,
    layout:artifact.layout })
}
function grantInfo(artifact: WidgetPackage, slot: WidgetSlot, digest: string) {
  return { placement:slot.placement, slot:slot.slot, digest, purpose:artifact.manifest.purpose,
    source:sourceName(artifact), period:period(artifact),
    fields:Object.freeze([Object.freeze({field:artifact.output.field,unit:artifact.output.unit})]) }
}

async function decide(ref: WidgetRef, slot: WidgetSlot, action: 'accept' | 'rollback' | 'deny' | 'revoke',
  prior: string | null, expires: number | null, eligible?:()=>boolean) {
  if (!validSlot(slot) || !digestPattern.test(ref.digest) ||
    ((action==='accept' || action==='rollback') && !isFlagOn('customViews'))) throw Error('Invalid decision')
  const allowed = await rpc(scopedPlacement(slot)?'widget_placement_decide':'widget_decide',{ p_widget:ref.id, p_digest:ref.digest, p_placement:slot.placement,
    p_slot:slot.slot, p_action:action, p_prior:prior, p_expires_ms:expires },eligible)
  if (allowed !== true) throw Error('Decision refused')
  if (action !== 'deny') changed.dispatchEvent(new Event(slotKey(ref,slot)))
}
const slotKey = (ref: WidgetRef, slot: WidgetSlot) => JSON.stringify([ref.id,slot.placement,slot.slot])
export const revokeWidget = (ref: WidgetRef, slot: WidgetSlot) => decide(ref,slot,'revoke',null,null)
export const rollbackWidget = (target: WidgetRef, slot: WidgetSlot, currentDigest: string, eligible?:()=>boolean) =>
  decide(target,slot,'rollback',currentDigest,null,eligible)

export async function prepareReview(version: Version, slot: WidgetSlot, expiresAt: number, signal: AbortSignal, eligible:()=>boolean = ()=>true) {
  const token = guard()
  const selected = version.slots.find(s=>sameSlot(s,slot))
  if (!selected || !eligible() || !isFlagOn('customViews') || !Number.isSafeInteger(expiresAt) || expiresAt<=Date.now()) {
    throw Error('Review unavailable')
  }
  const prior = selected.current
  const target = {placement:slot.placement,slot:slot.slot}
  const tested = await testPackage(version.source, request=>runCalculation(request,signal))
  const { artifact, digest, passed } = tested
  const fixture = projection(artifact,tested.sample,true)
  if (!eligible() || digest !== version.digest || passed !== version.passed || !token.current() || signal.aborted ||
    !artifact.manifest.placements.some(s=>sameSlot(s,target)) || !readLayout(artifact.layout,fixture)) {
    throw Error('Review unavailable')
  }
  const view = viewOf(artifact,digest)
  const review: ViewGrant = Object.freeze<ViewGrant>({
    ...grantInfo(artifact,target,digest), owner:token.owner, generation:token.generation, expiresAt, revoked:signal,
    authorized:candidate=>token.current() && !signal.aborted && eligible() && isFlagOn('customViews') && exactView(candidate,view),
    subscribe:notify=>onAccountChange(notify),
  })
  return {
    ...target, view, review, fixture, tests:{passed,total:artifact.fixtures.length},
    async choose(decision:'allow' | 'deny', expected: string) {
      if (!review.authorized(view) || digest !== expected || expiresAt<=Date.now()) throw Error('Stale review')
      await decide(view,target,decision==='allow'?'accept':'deny',prior,expiresAt,eligible)
    },
  }
}

/** Resolve the current owner pin. Host permission is independent of package
 * approval. The returned renderer receives only a post-calculation projection. */
export async function resolveWidget(ref: WidgetRef, slot: WidgetSlot, authority: WidgetAuthority) {
  const token = guard()
  if (!validSlot(slot) || !digestPattern.test(ref.digest) || authority.revoked.aborted) return null
  const id = ref.id, digest = ref.digest, revision = ref.revision
  const target = Object.freeze({placement:slot.placement,slot:slot.slot})
  const args = {p_widget:id,p_digest:digest,p_placement:target.placement,p_slot:target.slot}
  const currentRpc=scopedPlacement(target)?'widget_placement_current':'widget_current'
  const data = await rpc(currentRpc,args) as {
    source:string,revision:number,digest:string,expires_ms:number,enabled:boolean
  } | null
  if (!data || data.digest!==digest || data.revision!==revision || !Number.isSafeInteger(data.expires_ms) ||
      typeof data.source!=='string' || await packageDigest(data.source)!==digest) return null
  const artifact = readPackage(data.source)
  if (artifact.id!==id || artifact.revision!==revision || !artifact.manifest.placements.some(s=>sameSlot(s,target))) return null
  const compatible = data.enabled===true && Number.isSafeInteger(authority.hostVersion) && authority.hostVersion>=HOST_VERSION
  const view = viewOf(artifact,digest)
  const cancel = new AbortController()
  const signal = cancel.signal
  const allowed = () => token.current() && !authority.revoked.aborted && !signal.aborted && data.expires_ms>Date.now() &&
    authority.allowed(readPackage(data.source),target,digest)===true
  if (!allowed()) return null
  const key = slotKey(view,target)
  const clear = () => cancel.abort()
  authority.revoked.addEventListener('abort',clear,{once:true,signal})
  changed.addEventListener(key,clear,{once:true,signal})
  const grant: ViewGrant = Object.freeze({
    ...grantInfo(artifact,target,digest), owner:token.owner, generation:token.generation, expiresAt:data.expires_ms,
    revoked:signal, tableOnly:!compatible, authorized:(candidate: ViewPackage) => exactView(candidate,view) && allowed(),
    subscribe:(notify: () => void) => authority.subscribe(notify),
  })
  async function revalidate() {
    if (!allowed()) return false
    try {
      const fresh = await rpc(currentRpc,args) as typeof data
      if (fresh && fresh.source===data?.source && fresh.digest===digest && fresh.expires_ms===grant.expiresAt &&
          fresh.enabled===data?.enabled && allowed()) return true
    } catch { /* A stale or unavailable grant conceals the projection. */ }
    clear()
    return false
  }
  return {
    view, grant, revalidate, dispose:clear, compatible,
    async calculate(read: (inputs: WidgetPackage['inputs'], signal: AbortSignal) => Promise<Bindings>): Promise<Projection | 'unknown'> {
      if (!compatible || !isFlagOn('customViews') || !await revalidate()) return 'unknown'
      const values = await read(readPackage(data.source).inputs,signal)
      if (!allowed()) return 'unknown'
      const result = await runCalculation({source:view.calculation,bindings:JSON.stringify(values)},signal)
      if (!result.ok || result.type.shape!==artifact.output.shape || result.type.unit!==artifact.output.unit ||
        result.type.nullable!==artifact.output.nullable || !await revalidate()) return 'unknown'
      return projection(artifact,(Array.isArray(result.value) ? result.value : [result.value]) as Scalar[],false)
    },
  }
}
