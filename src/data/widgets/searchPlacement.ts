import type { SearchWidgetPlacement } from '../../contracts'
import { isFlagOn } from '../../flags'
import { authGeneration, authOwner, onAccountChange } from '../authBoundary'
import { subscribeDeviceSession } from '../deviceSession'
import { getMode } from '../mode'
import { getApi } from '..'
import { getStudyApi } from '../study'
import { ownerZone } from '../../lib/format'
import { almanacPeriod, groupDays, stackColumns } from '../../features/insights/v7/progressModel'
import { LIMITS } from '../../widgets/calculation/types'
import { label, type Projection } from '../../widgets/view/layout'
import { HOST_VERSION, readPackage, validSlot, type WidgetPackage, type WidgetSlot } from './package'
import { resolveWidget, type Version } from './index'

export const searchEnabled=()=>isFlagOn('customViews') && isFlagOn('actionBar') && isFlagOn('universalSearch')
export const studyPlacement={placement:'search.result',slot:'study.week'} as const

export function searchRef(v:Version,slot:string,now=Date.now()): SearchWidgetPlacement|null {
  if (!searchEnabled() || !validSlot({placement:'search.result',slot}) ||
    !/^[a-f0-9]{64}$/.test(v.digest) || v.revision!==v.artifact.revision || v.id!==v.artifact.id ||
    v.artifact.host_version!==HOST_VERSION || v.passed!==v.artifact.fixtures.length) return null
  const target=v.slots.find(s=>s.placement==='search.result' && s.slot===slot)
  if (!target || target.revoked || target.denied || target.current!==v.digest || !target.expires_ms ||
      !Number.isSafeInteger(target.expires_ms) || target.expires_ms<=now) return null
  return {protocol_version:3,version:1,placement:'search.result',slot,id:v.id,revision:v.revision,digest:v.digest}
}

export function supportsSearch(pkg:WidgetPackage,slot:string) {
  if (!pkg.manifest.placements.some(place=>place.placement==='search.result' && place.slot===slot)) return false
  if (slot==='study.week') return pkg.inputs.length===1 && pkg.inputs[0].source==='study.week'
  return slot.startsWith('money.') && pkg.inputs.length===1 && pkg.inputs[0].source===slot
}

/** A query never leaves Search. The narrow source request contains only the
 * approved week and subject totals. No entry or subject IDs enter a layout. */
async function readWeek(current:()=>boolean) {
  const api=getApi()
  const now=new Date()
  const zone=ownerZone(await api.getSettings())
  if (!current()) throw Error('Source unavailable')
  const week=almanacPeriod(now,zone,1)
  const [entries,subjects]=await Promise.all([getStudyApi().listStudyEntries(week.span),api.listSubjects()])
  if (!current()) throw Error('Source unavailable')
  const columns=stackColumns(entries,groupDays(week.days,1),zone,now.toISOString())
  const keys=[...new Set(columns.flatMap(day=>Object.keys(day.bySubject)))]
  if (columns.length!==7 || keys.length*7>LIMITS.rows) throw Error('Week unavailable')
  const names=keys.map(key=>key==='unassigned'?'No subject':subjects.find(s=>s.id===key)?.name??'Other subject')
  if (!names.every(label) || new Set(names).size!==names.length) throw Error('Week unavailable')
  return {labels:columns.flatMap(()=>names),values:columns.flatMap(day=>keys.map(key=>day.bySubject[key]??0))}
}

export async function openStudyResult(version:Version,signal:AbortSignal) {
  const ref=searchRef(version,studyPlacement.slot)
  const owner=authOwner(),generation=authGeneration()
  if (!ref || !owner || getMode()!=='live') return null
  const allowed=()=>searchEnabled() && owner===authOwner() && generation===authGeneration() && !signal.aborted &&
    document.visibilityState==='visible'
  const pin=await resolveWidget(ref,studyPlacement,{
    hostVersion:HOST_VERSION,revoked:signal,
    allowed:(pkg:WidgetPackage,target:WidgetSlot,digest:string)=>allowed() && digest===ref.digest &&
      target.placement===ref.placement && target.slot===ref.slot && supportsSearch(pkg,ref.slot),
    subscribe:notify=>{
      const auth=onAccountChange(notify),device=subscribeDeviceSession(notify)
      return ()=>{auth();device()}
    },
  })
  if (!pin || !allowed()) {pin?.dispose();return null}
  let data:Projection|'unknown'='unknown'
  try {
    const current=()=>allowed() && !pin.grant.revoked.aborted && Date.now()<pin.grant.expiresAt
    const source=readPackage(version.source)
    if (pin.compatible && supportsSearch(source,ref.slot) && await pin.revalidate()) {
      const rows=await readWeek(current)
      const result=await pin.calculate(async inputs=>{
        if (!current() || inputs.length!==1 || inputs[0].source!=='study.week') throw Error('Source unavailable')
        return {[inputs[0].alias]:{unit:'minutes',value:rows.values}}
      })
      if (result!=='unknown' && result.series[0].values.length===rows.labels.length &&
          result.series[0].values.every((n,i)=>n===rows.values[i])) data={...result,labels:rows.labels}
    }
    if (!current()) {pin.dispose();return null}
  } catch {
    if (!allowed() || pin.grant.revoked.aborted) {pin.dispose();return null}
  }
  return {pin,data}
}
