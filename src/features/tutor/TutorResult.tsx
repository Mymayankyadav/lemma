import {useContext, useEffect, useLayoutEffect, useRef, useState} from 'react'
import {subscribeSurfaceBeta} from '../../app/surfaceBetaPreference'
import {isFlagOn} from '../../flags'
import {lessonPackage, lessonParameters} from '../../data/tutor/lesson-parameters'
import {resolveTutorWidget, type TutorWidgetTarget} from '../../data/tutor/widgets'
import {HOST_VERSION} from '../../data/widgets/package'
import {SharedView, type Projection} from '../widgets'
import {access} from '../widgets/access'
import {TutorSelection} from './TutorMessageSelection'
import './tutorResult.css'

type Widget = NonNullable<Awaited<ReturnType<typeof resolveTutorWidget>>>
type Result = {widget:Widget; data:Projection}
type Draft = {
  version:object
  remaining:number
  append(text:string, current:()=>boolean):Promise<boolean>
}
type Props = {target:TutorWidgetTarget; draft?:Draft}

function enabled() {
  return isFlagOn('customViews') && isFlagOn('tutorWidgets') && typeof Worker === 'function' && !!globalThis.crypto?.subtle
}

async function load(target:TutorWidgetTarget, signal:AbortSignal):Promise<Result|null> {
  if (!enabled()) return null
  const widget=await resolveTutorWidget(target,{
    hostVersion:HOST_VERSION,revoked:signal,subscribe:subscribeSurfaceBeta,
    allowed:(artifact,slot,digest)=>enabled() && slot.placement==='tutor' && slot.slot===target.checkpointId &&
      digest===target.widgetRef.digest && lessonPackage(artifact,target.checkpointId),
  })
  if (!widget) return null
  let labels:string[] | undefined
  const data=await widget.calculate(async inputs=>{
    const parsed=lessonParameters(inputs,target.widgetRef.fallback)
    labels=parsed.labels
    return parsed.bindings
  })
  if (signal.aborted || data==='unknown' || !data.labels.length || widget.grant.revoked.aborted) {
    widget.dispose()
    return null
  }
  // Map retains order. A fold or a shortened, filtered result gets only its
  // own generic output labels, never invented or misaligned input coordinates.
  if (labels && labels.length===data.labels.length) return {widget,data:{...data,labels}}
  return {widget,data}
}

/** Keyed by the host to the durable reply and package digest. Only explicit
 * confirmation can call the narrow draft callback. This view has no send API. */
export default function TutorResult({target,draft}:Props) {
  const selecting=!!useContext(TutorSelection)?.selected.size
  const [result,setResult]=useState<Result|null>()
  const [removed,setRemoved]=useState(false)
  const [notice,setNotice]=useState('')
  const root=useRef<HTMLDivElement>(null)
  const submitting=useRef(false)
  const current=useRef<object|undefined>(undefined)
  useLayoutEffect(()=>{
    current.current=selecting ? undefined : draft?.version
    return ()=>{current.current=undefined}
  },[draft?.version,selecting])

  const {ownerId,generation,checkpointId,threadId,turnId,messageId,widgetRef}=target
  const {id,revision,digest,fallback}=widgetRef
  useEffect(()=>{
    if (removed) return
    const lifetime=new AbortController()
    const signal=lifetime.signal
    const value={ownerId,generation,checkpointId,threadId,turnId,messageId,widgetRef:{id,revision,digest,fallback}}
    void load(value,signal).then(next=>{
      if (signal.aborted) {next?.widget.dispose(); return}
      if (next) next.widget.grant.revoked.addEventListener('abort',()=>{if (!signal.aborted) setResult(null)},{once:true,signal})
      setResult(next)
    },()=>{if (!signal.aborted) setResult(null)})
    return ()=>lifetime.abort()
  },[ownerId,generation,checkpointId,threadId,turnId,messageId,id,revision,digest,fallback,removed])

  if (removed || result===undefined || selecting || !enabled()) return null
  if (!result) return <p className="tutor-result-note">Interactive view unavailable. See the example in the reply.</p>
  const {widget,data}=result
  const slot={placement:'tutor' as const,slot:checkpointId}
  async function confirm(text:string) {
    if (!draft || submitting.current || !text || text.length>draft.remaining) return
    const valid=()=>current.current===draft.version && access(slot,widget.grant,widget.view)==='live' &&
      !root.current?.closest('.lemma-tutor')?.querySelector('[data-tutor-editing]')
    if (!valid()) {setNotice('Finish the current edit and review the result again.');return}
    submitting.current=true
    setNotice('Checking access…')
    try {
      if (!await widget.revalidate()) { setResult(null); return }
      const saved=valid() && await draft.append(text,valid)
      setNotice(saved ? 'Added to your draft. Review it before sending.' : 'Your draft changed. Review the result again.')
    } catch {
      setNotice('Could not update the draft. Review your current answer.')
    } finally { submitting.current=false }
  }
  return <div ref={root} className="tutor-result" data-tutor-widget=""
    onPointerDown={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()}
    onContextMenu={event=>event.stopPropagation()}>
    <SharedView {...slot} view={widget.view} grant={widget.grant} data={data}
      draft={draft && {version:draft.version,remaining:draft.remaining}}
      addToDraft={draft ? text=>{void confirm(text)} : undefined}
      remove={()=>{widget.dispose();setRemoved(true)}}/>
    {notice && <p role="status">{notice}</p>}
  </div>
}
