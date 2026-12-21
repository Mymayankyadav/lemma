import {isFlagOn} from '../../flags'
import {addDays, studyDay} from '../../lib/calendar'
import type {Bindings, Scalar} from '../../widgets/calculation'
import {authGeneration, authOwner} from '../authBoundary'
import {subscribeDeviceSession} from '../deviceSession'
import {approveMeasure, type MeasureAccess, type MeasureScope} from '../habits'
import {measures, validDay, validScope} from '../habits/registry'
import {approveMoney, isMoneyScope, type MoneyScope, type MoneySources} from '../money/measures'
import type {MoneyMeasureStamp} from '../../contracts'
import {resolveWidget, type Version} from './index'
import {HOST_VERSION, readPackage, validSlot, type WidgetSlot} from './package'

type Source = {alias:string; series:boolean; scopes:(MeasureScope|MoneyScope)[]}
export type MeasureRequest = {
  start:string; last:string; zone:string; sources:Source[]; money:boolean; share:boolean
  /** Original civil day for a weekly total whose disclosed end can be in the future. */
  anchor?:string
}
type Consent = {moneySources?:MoneySources; current:()=>boolean; moneyVisible:()=>boolean; signal:AbortSignal}
const registered = (id:string): id is keyof typeof measures => Object.hasOwn(measures,id)

/** A cash projection runs from today through Sunday. The serving goal uses
 * the whole civil week. Both sources provide one total, never daily rows. */
export function moneyWeek(measure:string,day:string) {
  if (measure!=='money.available' && measure!=='money.goal') return null
  const untilMonday=7-(new Date(day+'T00:00:00Z').getUTCDay()+6)%7
  return {start_on:measure==='money.goal'?addDays(day,untilMonday-7):day,end_on:addDays(day,untilMonday)}
}

/** Build the disclosed window without opening any provider. A scalar gets one
 * aggregate. A series requests a separate, explicitly listed civil day per row. */
export function measureRequest(version: Version, slot: WidgetSlot, last:string, zone:string): MeasureRequest | null {
  if (!validSlot(slot) || !validDay(last)) return null
  try { if (last > studyDay(Date.now(),zone,0)) return null } catch { return null }
  const {inputs,manifest} = readPackage(version.source)
  if (!manifest.placements.some(s=>s.slot===slot.slot && s.placement===slot.placement)) return null
  const week=slot.placement==='money.widget' ? moneyWeek(slot.slot,last) : null
  if (week && (inputs.length!==1 || inputs[0].source!==slot.slot || inputs[0].shape!=='scalar' ||
      manifest.history_days!==(slot.slot==='money.goal'?7:1))) return null
  const start = week?.start_on ?? addDays(last,1-manifest.history_days)
  if (!validDay(start)) return null
  const sources:Source[] = []
  let money = false, share = false
  for (const input of inputs) {
    if (!registered(input.source)) return null
    const spec = measures[input.source]
    const series = input.shape === 'series'
    if (spec.required_grant !== 'owner') {
      // A47's only widget purpose in these placements is a single shared
      // site summary for Tutor. Never substitute a goal or workflow grant.
      if (spec.sensitivity !== 'site' || slot.placement !== 'tutor' || share ||
          (series && manifest.history_days !== 1)) return null
      share = true
    }
    if (spec.sensitivity === 'money') money = true
    if ((slot.placement==='search.result'||slot.placement==='money.widget') && spec.sensitivity!=='money') return null
    const scopes = Array.from({length:series ? manifest.history_days : 1},(_,i): MeasureScope | MoneyScope =>
      Object.freeze({measure_id:spec.measure_id,unit:spec.unit,alias:input.alias,
        start_on:addDays(start,i),end_on:week?.end_on ?? addDays(series ? start : last,i+1),zone,
        window:!week && (series || start===last) ? 'day' : 'rolling',purpose:'widget',placement:slot.placement==='search.result'?'search':slot.placement==='money.widget'?'money':slot.placement,
        binding:version.digest}) as MeasureScope|MoneyScope)
    if (!scopes.every(scope=>isMoneyScope(scope)||validScope(scope))) return null
    sources.push({alias:input.alias,series,scopes})
  }
  if (week) return {start,last:addDays(week.end_on,-1),anchor:last,zone,sources,money,share}
  return {start,last,zone,sources,money,share}
}

const reason = (code:string) => code==='hidden' ? 'Values hidden.' :
  code==='denied' ? 'Measure access denied.' : 'A complete reading is unavailable.'

/** Only an owner action enters this path. Re-derive the exact request from
 * the signed package. No grant, site alias or provider response enters code. */
export async function readWidgetMeasures(version:Version, slot:WidgetSlot, disclosed:MeasureRequest, consent:Consent) {
  const target = Object.freeze({placement:slot.placement,slot:slot.slot})
  const requested = measureRequest(version,target,disclosed.anchor ?? disclosed.last,disclosed.zone)
  if (!requested || JSON.stringify(requested)!==JSON.stringify(disclosed)) throw Error('Scope changed.')
  const owner = authOwner(), generation = authGeneration()
  const {source,digest} = version
  const grants:Pick<MeasureAccess,'remove'>[] = []
  const stamps:MoneyMeasureStamp[] = []
  const live = new AbortController()
  let expiresAt = Date.now()+60_000
  const current = () => !!owner && owner===authOwner() && generation===authGeneration() &&
    !consent.signal.aborted && !live.signal.aborted && Date.now()<expiresAt &&
    isFlagOn('customViews') && isFlagOn('habitGoals') &&
    (target.placement!=='money.widget' || isFlagOn('moneyWorkspace')) &&
    (target.placement!=='search.result' || (isFlagOn('actionBar') && isFlagOn('universalSearch'))) &&
    (target.placement!=='run' || isFlagOn('workflows')) &&
    document.visibilityState==='visible' && consent.current() &&
    (!requested.money || (isFlagOn('money') && consent.moneyVisible()))
  const close = () => live.abort()
  if (!current()) throw Error('Measure access denied.')
  const unsubscribe = subscribeDeviceSession(close)
  const timeout = setTimeout(close,60_000)
  live.signal.addEventListener('abort',()=>{
    unsubscribe()
    clearTimeout(timeout)
    for (const access of grants.splice(0)) void access.remove(false).catch(()=>false)
  },{once:true})
  consent.signal.addEventListener('abort',close,{once:true,signal:live.signal})
  document.addEventListener('visibilitychange',close,{signal:live.signal})
  window.addEventListener('pagehide',close,{signal:live.signal})
  try {
    const pin = await resolveWidget(version,target,{
      hostVersion:HOST_VERSION,revoked:live.signal,subscribe:subscribeDeviceSession,
      allowed:(artifact,selected,actual) => current() && actual===digest &&
        selected.placement===target.placement && selected.slot===target.slot &&
        JSON.stringify(artifact)===JSON.stringify(readPackage(source)),
    })
    if (!pin || !pin.compatible || !current()) throw Error('Widget permission unavailable.')
    expiresAt = Math.min(expiresAt,pin.grant.expiresAt)
    pin.grant.revoked.addEventListener('abort',close,{once:true,signal:live.signal})
    const data = await pin.calculate(async ()=>{
      const bindings:Bindings = Object.create(null)
      for (const request of requested.sources) {
        const values:Scalar[] = []
        for (const scope of request.scopes) {
          if (!current() || !await pin.revalidate()) throw Error('Scope changed.')
          if (isMoneyScope(scope)) {
            const money = await approveMoney(scope,expiresAt,{
              current, signal:live.signal, moneyVisible:consent.moneyVisible, unmount:close,
              sources:consent.moneySources,
            })
            if (!money) throw Error(consent.moneyVisible() ? 'Access removed' : 'Amount hidden')
            grants.push(money)
            const reading = await money.read()
            if (reading.coverage !== 'complete') throw Error(reading.text)
            if (!current() || !await pin.revalidate()) throw Error('Access removed')
            stamps.push(reading.stamp)
            values.push(reading.value)
            continue
          }
          const grant = await approveMeasure(scope,expiresAt,{moneyVisible:consent.moneyVisible})
          if (!grant.approved) throw Error(reason(grant.coverage))
          if (!current()) {
            await grant.access.remove(false)
            throw Error('Scope changed.')
          }
          grants.push(grant.access)
          if (!await pin.revalidate()) throw Error('Scope changed.')
          const reading = await grant.access.read()
          if (!current() || reading.coverage!=='complete') throw Error(reason(reading.coverage))
          expiresAt = Math.min(expiresAt,reading.as_of+60_000)
          values.push(reading.value)
        }
        bindings[request.alias]={unit:request.scopes[0].unit,value:request.series ? values : values[0]}
      }
      return bindings
    })
    if (!current() || data==='unknown') throw Error('A complete reading is unavailable.')
    const expiry = setTimeout(close,Math.max(0,expiresAt-Date.now()))
    live.signal.addEventListener('abort',()=>clearTimeout(expiry),{once:true})
    return {pin,data,close,expiresAt,moneyStamps:Object.freeze(stamps)}
  } catch (error) {
    close()
    throw error
  }
}
