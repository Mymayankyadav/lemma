import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { authGeneration, onAccountChange } from '../../data/authBoundary'
import { comparePackages, prepareReview, revokeWidget, rollbackWidget, widgetVersions,
  type Version, type WidgetPackage, type WidgetRef, type WidgetSlot } from '../../data/widgets'
import { measures } from '../../data/habits/registry'
import { isFlagOn } from '../../flags'
import { subscribeSurfaceBeta } from '../../app/surfaceBetaPreference'
import { GrantReview } from './SharedView'
import './widgets.css'

const WidgetMeasures = lazy(()=>import('./WidgetMeasures'))

type Props = WidgetSlot & {
  id?: string
  canReview?: (artifact: WidgetPackage) => boolean
  /** Additional opt-in. A Tutor parameter review never confers this permission. */
  allowTutorMeasures?: () => boolean
  onChange?: () => void
  requestRevision?: (ref: WidgetRef) => void
}
type Ready = Awaited<ReturnType<typeof prepareReview>>
const enabled = () => isFlagOn('customViews')
const matches = (slot: WidgetSlot, props: Props) => slot.placement===props.placement && slot.slot===props.slot

/** Hosts mount this beside the unmodified goal, run or Tutor reply. Review has
 * no reader for live inputs and no path to send a message to an agent. */
export function WidgetProposals(props: Props) {
  const generation = useSyncExternalStore(onAccountChange,authGeneration,authGeneration)
  const on = useSyncExternalStore(subscribeSurfaceBeta,enabled,()=>false)
  return <OwnerVersions key={JSON.stringify([generation,props.id,props.placement,props.slot,on])} {...props} on={on}/>
}

function OwnerVersions(props: Props & {on: boolean}) {
  const [versions,setVersions] = useState<Version[]>([])
  const [measuring,setMeasuring] = useState<string>()
  const [loaded,setLoaded] = useState(false)
  const host = useRef(props)
  useLayoutEffect(()=>{host.current=props},[props])
  function accepts(artifact:WidgetPackage, check: Props['canReview']) {
    try { return check ? check(artifact)===true : props.placement!=='tutor' }
    catch { return false }
  }
  const [refresh,setRefresh] = useState(0)
  const [review,setReview] = useState<Ready>()
  const [message,setMessage] = useState('')
  const [busy,setBusy] = useState(false)
  const controller = useRef(new AbortController())
  useEffect(()=>{
    const active = new AbortController()
    controller.current = active
    return ()=>active.abort()
  },[])
  useEffect(()=>{
    let active = true
    void widgetVersions(props.id).then(rows=>{
      if (!active) return
      setVersions(rows.filter(row=>row.slots.some(s=>matches(s,props))))
      setLoaded(true)
    },()=>{ if (active) setMessage('Could not load widget versions.') })
    return ()=>{active=false}
  },[refresh,props.id,props.placement,props.slot])
  async function run(action: () => Promise<Ready | void>) {
    if (busy) return
    setReview(undefined)
    setMeasuring(undefined)
    setBusy(true)
    setMessage('')
    try {
      const tested = await action()
      if (controller.current.signal.aborted) return
      if (tested) setReview(tested)
      else {
        setRefresh(n=>n+1)
        props.onChange?.()
        setMessage('Widget decision saved.')
      }
    } catch { setMessage('The check failed. Your current version is unchanged.') }
    finally { setBusy(false) }
  }
  if (!props.on && !versions.some(v=>v.slots.some(s=>matches(s,props) && s.expires_ms && !s.revoked))) return null
  return <section className="shared-widget" aria-label="Widget versions">
    <h3>Widget versions</h3>
    <p role="status">{busy ? 'Checking package…' : message}</p>
    {loaded && !versions.length && <p>No widget versions have been proposed for this placement.</p>}
    {versions.map(version=>{
      const slot = version.slots.find(s=>matches(s,props))!
      const active = versions.find(v=>v.id===version.id && v.digest===slot.current)
      const currentSlot = active?.slots.find(s=>matches(s,props))
      const diff = active && active !== version && comparePackages(active.artifact,version.artifact)
      const granted = slot.expires_ms!==null && !slot.revoked
      if (!props.on && !granted) return null
      const available = props.on && accepts(version.artifact,props.canReview)
      const eligible = () => !controller.current.signal.aborted && enabled() && accepts(version.artifact,host.current.canReview)
      const canRollback = granted && active && active.revision>version.revision && diff && !diff.wider &&
        slot.expires_ms!>Date.now() && slot.expires_ms!<=(currentSlot?.expires_ms ?? 0)
      const {manifest,inputs,output} = version.artifact
      // Search and Money own their one active result and its explicit read.
      const requestable = slot.placement!=='search.result' && slot.placement!=='money.widget' &&
        active===version && granted && !slot.denied && slot.expires_ms!>Date.now() &&
        inputs.some(field=>Object.hasOwn(measures,field.source)) &&
        (slot.placement!=='tutor' || props.allowTutorMeasures!==undefined)
      const authorized = () => {
        try { return eligible() && (slot.placement!=='tutor' || host.current.allowTutorMeasures?.()===true) }
        catch { return false }
      }
      return <article key={version.digest}>
        <h4>{manifest.title} · v{version.revision}{active===version && ' · Pinned'}</h4>
        <p>{slot.placement} · {slot.slot} · {manifest.history_days} days · {manifest.purpose}</p>
        {props.on && !available && <p>Review is unavailable for this placement.</p>}
        {available && <>
          <ul>{inputs.map(field=><li key={field.alias}>{field.alias} · {field.source} · {field.field}
            {' '}({field.unit}, {field.shape}{field.nullable && ', nullable'})</li>)}</ul>
          <p>Output · {output.field} ({output.unit}, {output.shape})</p>
          <p>Requested placements · {manifest.placements.map(s=>s.placement+' / '+s.slot).join(', ')}</p>
          {diff && <details>
            <summary>Changed from v{active.revision} · {diff.changed.join(', ') || 'Revision only'}</summary>
            <div className="widget-version-compare">
              {[active,version].map(item=><section key={item.digest} aria-label={'Version '+item.revision}>
                <h5>Version {item.revision}</h5>
                <p>Package digest · {item.digest}</p>
                <pre>{JSON.stringify({
                  manifest:item.artifact.manifest,inputs:item.artifact.inputs,output:item.artifact.output,
                  calculation:JSON.parse(item.artifact.calculation),layout:JSON.parse(item.artifact.layout),
                  fixtures:item.artifact.fixtures,
                },null,2)}</pre>
              </section>)}
            </div>
          </details>}
          {diff && diff.wider && <p role="status">A broader scope needs a separate owner grant.</p>}
          {slot.revoked && <p>Revoked</p>}{slot.denied && <p>Denied</p>}
          {granted && <p>Access ends {new Date(slot.expires_ms!).toLocaleString()}</p>}
          {!granted && !slot.revoked && !slot.denied && !(diff && diff.wider) &&
            (!active || active.revision<version.revision) && <button disabled={busy} type="button"
              onClick={()=>void run(()=>prepareReview(version,slot,currentSlot?.expires_ms ?? Date.now()+86400000,controller.current.signal,eligible))}>
              Test and review v{version.revision}</button>}
          {props.requestRevision && <button type="button" disabled={busy} onClick={()=>eligible() && props.requestRevision?.({
            id:version.id,revision:version.revision,digest:version.digest,
          })}>Request changes</button>}
          {canRollback && <button type="button" disabled={busy}
            onClick={()=>void run(()=>rollbackWidget(version,slot,active.digest,eligible))}>Roll back to v{version.revision}</button>}
          {requestable && !review && <button type="button" disabled={busy} aria-expanded={measuring===version.digest}
            onClick={()=>setMeasuring(current=>current===version.digest ? undefined : version.digest)}>
            {measuring===version.digest ? 'Close measure access' : 'Review measure access'}</button>}
          {requestable && !review && measuring===version.digest &&
            <Suspense fallback={<p role="status">Loading measure choices…</p>}>
              <WidgetMeasures version={version} slot={slot} authorized={authorized}
                revoke={()=>void run(()=>revokeWidget(version,slot))}/>
            </Suspense>}
          {review?.view.digest===version.digest && <GrantReview {...review}
            decide={(decision,digest)=>void run(()=>review.choose(decision,digest))}/>}
        </>}
        {granted && <button type="button" disabled={busy} onClick={()=>void run(()=>revokeWidget(version,slot))}>
          Revoke v{version.revision}</button>}
      </article>
    })}
  </section>
}
