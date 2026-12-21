import {useId, useLayoutEffect, useRef, useState, useSyncExternalStore} from 'react'
import {subscribeSurfaceBeta} from '../../app/surfaceBetaPreference'
import {tutorLocalScopeActive} from '../../data/tutor/local-storage'
import {lessonPackage} from '../../data/tutor/lesson-parameters'
import {isFlagOn} from '../../flags'
import {WidgetProposals} from '../widgets'
import './tutorResult.css'

type Scope = {ownerId:string; generation:number; checkpointId:string}
function subscribe(notify:()=>void) {
  const unsubscribe=subscribeSurfaceBeta(notify)
  window.addEventListener('offline',notify)
  window.addEventListener('online',notify)
  return ()=>{
    unsubscribe()
    window.removeEventListener('offline',notify)
    window.removeEventListener('online',notify)
  }
}
function enabled() {
  return isFlagOn('customViews') && isFlagOn('tutorWidgets') && navigator.onLine!==false &&
    typeof Worker==='function' && !!globalThis.crypto?.subtle
}

/** The checkpoint can review proposals before a connector has attached a view.
 * This host has neither the draft nor a send, grade or source-reading callback. */
export default function TutorLessonViews({scope}:{scope:Scope}) {
  const available=useSyncExternalStore(subscribe,enabled,()=>false)
  if (!available || !tutorLocalScopeActive(scope)) return null
  return <LessonReview scope={scope}/>
}

function LessonReview({scope}:{scope:Scope}) {
  const panel=useId()
  const [open,setOpen]=useState(false)
  const mounted=useRef(false)
  useLayoutEffect(()=>{
    mounted.current=true
    return ()=>{mounted.current=false}
  },[])
  const live=()=>mounted.current && enabled() && tutorLocalScopeActive(scope)
  return <div className="tutor-result tutor-view-review" data-tutor-review=""
    onPointerDown={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()}
    onContextMenu={event=>event.stopPropagation()}>
    <button type="button" className="v7-button v7-secondary" aria-expanded={open}
      aria-controls={open ? panel : undefined} onClick={()=>setOpen(!open && live())}>
      {open ? 'Close lesson views' : 'Review lesson views'}
    </button>
    {open && <section id={panel} aria-label="Lesson views for this checkpoint">
      <p>Try a view with sample data before allowing it here. Views use lesson values from a reply and cannot read your draft.</p>
      <WidgetProposals placement="tutor" slot={scope.checkpointId}
        canReview={artifact=>live() && lessonPackage(artifact,scope.checkpointId)}/>
    </section>}
  </div>
}
