import { isFlagOn } from '../../flags'
import { onAccountChange } from '../authBoundary'
import type { WidgetAuthority } from '../widgets'
import { readTutorWidgetRef, type TutorWidgetRef } from '../../../supabase/functions/_shared/tutor-widget'
import { tutorLocalScopeActive, subscribeTutorLocalCleanup, tutorStorageOwner } from './local-storage'
import type { SavedTutorTurn, TutorThreadView, TutorMessageRef } from './manual-api'

type Scope = Readonly<{ownerId:string;generation:number;checkpointId:string;sittingId?:string}>
export type TutorWidgetTarget = Scope & Readonly<{
  threadId:string;turnId:string;messageId:string;widgetRef:TutorWidgetRef
}>
type Binding = {turnId:string;messageId:string;widgetRef:TutorWidgetRef}

function eligible(scope:Scope) {
  return !scope.sittingId && isFlagOn('tutorWidgets') && isFlagOn('customViews') && tutorLocalScopeActive(scope)
}

// No metadata from local storage, pasted text, or the transcript alone is trusted.
export function withoutTutorWidgets(thread:TutorThreadView):TutorThreadView {
  return {...thread,turns:thread.turns.map(turn=>{
    if (turn.status!=='completed' || !Object.hasOwn(turn.finalReply,'widgetRef')) return turn
    const {widgetRef:_,...finalReply}=turn.finalReply
    return {...turn,finalReply}
  })}
}

async function currentBindings(scope:Scope,threadId:string,turns:string[]):Promise<Binding[]> {
  if (!eligible(scope) || !threadId || !turns.length) return []
  const {getMoneyOwnerSession}=await import('../money/session')
  const session=await getMoneyOwnerSession()
  const current=()=>eligible(scope) && session.owner===scope.ownerId && session.generation===scope.generation && !!session.sessionId
  const found:Binding[]=[]
  for (let i=0;i<turns.length;i+=100) {
    if (!current()) return []
    session.assertCurrent()
    const ids=turns.slice(i,i+100)
    const {data,error}=await session.client.rpc('tutor_widget_refs',{
      p_checkpoint:scope.checkpointId,p_thread:threadId,p_turns:ids,
    })
    session.assertCurrent()
    if (!current() || error || !Array.isArray(data) || data.length>ids.length) return []
    for (const row of data) {
      const widgetRef=readTutorWidgetRef(row?.widgetRef)
      if (widgetRef && ids.includes(row.turnId) && typeof row.messageId==='string') {
        found.push({turnId:row.turnId,messageId:row.messageId,widgetRef})
      }
    }
  }
  return found
}

export async function tutorThreadWidgets(scope:Scope,raw:TutorThreadView):Promise<TutorThreadView> {
  const thread=withoutTutorWidgets(raw)
  const threadId=thread.head.threadId
  if (!threadId || thread.offline || !eligible(scope)) return thread
  const candidate=(turn:SavedTutorTurn)=>turn.status==='completed' && turn.threadId===threadId &&
    turn.finalReply.turnId===turn.id && turn.finalReply.provenance?.kind==='connector' &&
    !turn.questionDeleted && !turn.replyDeleted
  try {
    const rows=await currentBindings(scope,threadId,thread.turns.filter(candidate).map(t=>t.id))
    if (!rows.length || !eligible(scope)) return thread
    const byTurn=new Map(rows.map(row=>[row.turnId,row]))
    if (byTurn.size!==rows.length) return thread
    return {...thread,turns:thread.turns.map(turn=>{
      if (turn.status!=='completed' || !candidate(turn)) return turn
      const row=byTurn.get(turn.id)
      if (!row || row.messageId!==turn.finalReply.messageId || !turn.finalReply.body.includes(row.widgetRef.fallback)) return turn
      return {...turn,finalReply:{...turn.finalReply,widgetRef:row.widgetRef}}
    })}
  } catch { return thread } // Text is complete even if the extension is unavailable.
}

const deletions=new EventTarget()
const deletionKey=(scope:Scope,kind:TutorMessageRef['kind'],id:string)=>
  JSON.stringify([scope.ownerId,scope.checkpointId,kind,id])
export function invalidateTutorWidgets(scope:Scope,messages:readonly TutorMessageRef[]) {
  for (const {kind,id} of messages) deletions.dispatchEvent(new Event(deletionKey(scope,kind,id)))
}

/** Resolve only the exact signed package and durable reply. Recheck both before
 * a read, after computation, and immediately before a host action. */
export async function resolveTutorWidget(target:TutorWidgetTarget,authority:WidgetAuthority) {
  const reference=readTutorWidgetRef(target.widgetRef)
  if (!reference || !eligible(target) || authority.revoked.aborted) return null
  const scope=Object.freeze({...target,widgetRef:reference})
  const {checkpointId,threadId,turnId,messageId,widgetRef}=scope
  const lifetime=new AbortController()
  const revoked=lifetime.signal
  const dispose=()=>lifetime.abort()
  const allowed=()=>!revoked.aborted && !authority.revoked.aborted && eligible(scope)
  const check=()=>{if (!allowed()) dispose()}
  const unsubscribe=onAccountChange(check)
  const cleanup=subscribeTutorLocalCleanup(check)
  revoked.addEventListener('abort',()=>{unsubscribe();cleanup()},{once:true})
  authority.revoked.addEventListener('abort',dispose,{once:true,signal:revoked})
  deletions.addEventListener(deletionKey(scope,'reply',messageId),dispose,{signal:revoked})
  deletions.addEventListener(deletionKey(scope,'question',turnId),dispose,{signal:revoked})

  window.addEventListener('storage',event=>{
    if (!event.key?.endsWith(':removed-messages') || !event.newValue ||
        tutorStorageOwner(event.key)!==scope.ownerId) return
    try {
      const removed:unknown=JSON.parse(event.newValue)
      if (Array.isArray(removed) && (removed.includes('reply:'+messageId) || removed.includes('question:'+turnId))) dispose()
    } catch { /* The server independently checks durable deletion markers. */ }
  },{signal:revoked})

  async function bound() {
    if (allowed()) {
      try {
        const rows=await currentBindings(scope,threadId,[turnId])
        const ref=rows[0]?.widgetRef
        if (allowed() && rows.length===1 && rows[0].messageId===messageId &&
            ref.id===widgetRef.id && ref.revision===widgetRef.revision &&
            ref.digest===widgetRef.digest && ref.fallback===widgetRef.fallback) return true
      } catch { /* Fail closed on a lost owner session or unavailable binding. */ }
    }
    dispose()
    return false
  }
  try {
    if (!await bound()) return null
    const {resolveWidget}=await import('../widgets')
    if (!allowed()) { dispose(); return null }
    const widget=await resolveWidget(widgetRef,{placement:'tutor',slot:checkpointId},{
      hostVersion:authority.hostVersion,revoked,
      allowed:(artifact,slot,digest)=>allowed() && authority.allowed(artifact,slot,digest),
      subscribe:notify=>authority.subscribe(notify),
    })
    if (!widget || !widget.compatible || !await bound() || !widget.grant.authorized(widget.view)) {
      widget?.dispose()
      dispose()
      return null
    }
    widget.grant.revoked.addEventListener('abort',dispose,{once:true,signal:revoked})
    return {
      ...widget,dispose,
      async revalidate() {
        if (await widget.revalidate() && await bound() && widget.grant.authorized(widget.view)) return true
        dispose()
        return false
      },
      async calculate(read:Parameters<typeof widget.calculate>[0]) {
        if (!await bound()) return 'unknown' as const
        try {
          const result=await widget.calculate(read)
          if (await bound() && widget.grant.authorized(widget.view)) return result
        } catch { /* Stop a failed worker or revoked input read without hiding the explanation. */ }
        dispose()
        return 'unknown' as const
      },
    }
  } catch { dispose(); return null }
}
