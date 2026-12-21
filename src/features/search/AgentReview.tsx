import {pickupLine,refreshPickup,usePickup} from '../../workflows/hosts/pickupStatus'
import {useEffect,useRef,useState,type ReactNode} from 'react'
import {reviewable,type ReviewRequest} from './reviewAction'
import {agentGate,consultationStore,moneyPrompts,sendFields,testText,
  type BarReceipt,type Workspace,type MoneyViewIntent} from '../../data/workflows/consultation'
import {draftStore,type Draft} from '../../data/workflows/drafts'
import type {MoneyViewReply} from '../../workflows/hosts/proposal'
import {Button} from '../../ui/v7/Controls'
import {Sheet} from '../../ui/v7/Sheet'
import {Editor} from '../workflows/Editor'
import {rows,title} from '../workflows/outline'
import {parseMoneyIntent} from './moneyIntent'
import '../workflows/editor.css'
import './agent-review.css'

export type {MoneyViewIntent,MoneyViewReply}
export interface ViewProps {
  intent:MoneyViewIntent; revision:number; onReview:(reply:MoneyViewReply)=>void; onClose:()=>void
}
type BarProps={revision:number; request?:ReviewRequest; frame?:(button:ReactNode)=>ReactNode}
type Props=BarProps & {view?:ViewProps; probe?:string; setup?:()=>void}
const hostName=(value:Workspace['provider'])=>value==='codex'?'Codex':'Claude Code'
const time=(instant:string)=>new Date(instant).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const waiting=(row:BarReceipt|null)=>row?.status==='Queued' || row?.status==='Picked up'
const receiptLabel=(row:BarReceipt)=>'Reply from '+hostName(row.provider)+(row.late?' · arrived late':'')
function safeText(text:string) {
  return !parseMoneyIntent(text) && !/(?:₹|\b(?:bank|money|account|balance|spent|upi|inr|rupees?)\b|\d{8,})/i.test(text)
}

/** No search string, selected file or Money object is accepted at this boundary. */
function Request({view,probe,setup,revision,request,frame}:Props) {
  const [store]=useState(consultationStore)
  const [open,show]=useState(!!view)
  const [hosts,list]=useState<Workspace[]>([])
  const [binding,choose]=useState(probe??'')
  const [row,setRow]=useState<BarReceipt|null>(null)
  const [message,say]=useState('')
  const [busy,working]=useState(false)
  const [delayed,delay]=useState(false)
  const [connected,online]=useState(true)
  const [draft,edit]=useState<Draft>()
  const [text,write]=useState(view?moneyPrompts[view.intent]:probe?testText:'')
  const purpose=probe?'probe':view?'view':'plan'
  const command=useRef('')
  const sequence=useRef(0)
  const selected=hosts.find(h=>h.binding===(row?.binding??binding))
  const pickup=usePickup(open ? selected : undefined)
  const valid=()=>store.current() && (!request || request.current())
  const current=(n:number)=>n===sequence.current && valid()
  const loaded=(next:BarReceipt|null) => {
    if (!next || probe && next.binding!==probe || next.purpose!==purpose) return
    if (view && (next.revision!==revision || next.text!==moneyPrompts[view.intent])) return
    if (request && next.reply && !reviewable(next,request,revision)) {
      setRow({...next,reply:null,text:null,late:true})
      return
    }
    setRow(next)
  }
  useEffect(()=>{
    if (!valid()) return
    const n=++sequence.current
    Promise.all([store.hosts(),store.receipt()]).then(([all,prior])=>{
      if (!current(n)) return
      const eligible=all.filter(host=>probe?probe===host.binding:!!host.verified)
      list(eligible)
      choose(eligible[0]?.binding??'')
      if (prior && (prior.late || prior.status!=='Cancelled' && prior.status!=='Expired')) loaded(prior)
    }).catch(()=>{if(current(n)) online(false)})
    return ()=>{ sequence.current++ }
  },[store,revision,probe])
  useEffect(()=>{
    if (!row || !waiting(row)) return
    const timer=setTimeout(()=>delay(true),3000)
    const poll=setInterval(()=>{
      if (document.hidden) return
      const n=sequence.current
      store.receipt(row.id).then(next=>{
        if (current(n)) {online(true);if (!waiting(next) || next?.status!==row.status) loaded(next)}
      }).catch(()=>{if(current(n)) online(false)})
    },15000)
    return ()=>{clearTimeout(timer);clearInterval(poll)}
  },[row?.id,row?.status,store])
  useEffect(()=>{
    if (!row || row.status==='Cancelled' || row.status==='Expired') return
    const timer=setTimeout(()=>setRow({...row,status:'Expired',text:null,reply:null}),Math.max(0,Date.parse(row.expires)-Date.now()))
    return ()=>clearTimeout(timer)
  },[row])
  if (!valid()) return null
  function close() {show(false);view?.onClose()}
  async function execute(action:()=>Promise<BarReceipt|null>,after?:(r:BarReceipt)=>void) {
    if (busy || !valid()) return
    const n=++sequence.current
    working(true)
    say('')
    try {
      const next=await action()
      if (!current(n)) return
      if (!next || next.purpose!==purpose || next.revision!==revision && after && next.status!=='Cancelled')
        throw new Error('Stale request')
      online(true)
      loaded(next)
      if (after) after(next)
    } catch {
      if (current(n)) {online(false);say('Could not confirm this request. Check the workspace and try again. Only one request can wait at a time.')}
    } finally { if (current(n)) working(false) }
  }
  const send=()=>execute(()=>{
    command.current ||= crypto.randomUUID()
    delay(false)
    return store.send(sendFields(binding,command.current,revision,purpose,text))
  })
  const discard=()=>row && execute(()=>store.cancel(row.id),()=>{
    refreshPickup()
    setRow(null)
    command.current=''
    close()
  })
  const review=()=>row && execute(()=>store.receipt(row.id),fresh=>{
    if (!fresh.reply || fresh.late || !row.reply || fresh.id!==row.id || fresh.epoch!==row.epoch ||
      fresh.reply.envelope.result_ref!==row.reply.envelope.result_ref) return
    if (request && (!reviewable(fresh,request,revision) || fresh.candidate!==row.candidate ||
      fresh.binding!==row.binding || fresh.task!==row.task || fresh.provider!==row.provider ||
      fresh.text!==row.text || JSON.stringify(fresh.reply)!==JSON.stringify(row.reply))) return
    const {plan,result}=fresh.reply
    if (view && result.kind==='View') {view.onReview(result);return}
    if (plan && result.kind==='Workflow') {
      const next={id:fresh.id,task:fresh.task,plan}
      draftStore().save(next)
      edit(next)
    }
  })
  const invalid=!view && !probe && !safeText(text)
  const answer=row?.reply?.result
  const heading=draft?'Workflows':row?.reply?'Review plan':row?'Agent request':'Review request'
  const label=row?.late?receiptLabel(row):probe?'Test pickup':row?.reply?receiptLabel(row):row?'Agent request':
    hosts.length?'Ask a workspace':'Connect a workspace'
  const launch=<Button size="large" onClick={()=>{
    if (!valid()) return
    if (!row && !hosts.length && setup) setup()
    else show(true)
  }}>{label}</Button>
  return <>
    {!view && (frame?frame(launch):launch)}
    {open && <Sheet open title={heading} onClose={close} page="Workspace">
      <div className="bar-agent">
        {message && <p role="status">{message}</p>}
        {draft ? <div className="workflow-library"><Editor value={draft.plan} close={close}
          change={plan=>{
            const next={...draft,plan}
            try {draftStore().save(next);edit(next)} catch {say('Could not save this draft on the device.')}
          }} publish={()=>undefined} unavailable="Open the saved draft in Workflows to choose a publishing task." busy={false}/></div>
        : row ? <>
          <p className="bar-agent-state">{row.status}</p>
          {row.late ? <p>{receiptLabel(row)}. The result was discarded.</p> :
            waiting(row) ? <>
              <h3>Waiting for {hostName(row.provider)}</h3>
              <ol><li>Request queued</li><li>{row.status==='Picked up'?'Picked up':pickupLine(pickup)}</li>
                <li>Review the reply before {time(row.expires)}</li></ol>
              {(!connected || pickup?.disconnected || !pickup?.mode) && <p>Not connected. Your request is still here.</p>}
              {pickup?.lastPickup && <p>Last pickup {time(pickup.lastPickup)}</p>}
              <details><summary>Pick up this request</summary>
                <p>In the attached task, use the verified connection. Include this request ID in workflow.claim under pickup.request_id.</p>
                <code>{row.id}</code>
                {probe && <p>Report the test reply in the task, then cancel this test here to verify the connection.</p>}
              </details>
              <Button size="large" onClick={close}>Continue searching</Button>
              {delayed && <><Button size="large" onClick={close}>Continue locally</Button>
                <Button size="large" onClick={close}>Check later</Button></>}
              <Button size="large" disabled={busy} onClick={()=>void execute(()=>store.receipt(row.id))}>Check now</Button>
              <Button size="large" disabled={busy} onClick={()=>void discard()}>Cancel request</Button>
            </> : probe && row.reply ? <>
              <p>Test reply received from {hostName(row.provider)}. Cancel this test to verify Stop.</p>
              <Button size="large" disabled={busy} onClick={()=>void discard()}>Cancel test and verify</Button>
            </> : answer?.kind==='Clarify' ? <>
              <h3>{answer.prompt}</h3>
              {answer.authorizedChoices.map(c=><Button key={c.candidateRef} onClick={close}>{c.title}</Button>)}
              <Button onClick={()=>void discard()}>Discard</Button>
            </> : row.reply ? <>
              <p className="bar-agent-state">Draft · {hostName(row.provider)}</p>
              {row.reply.plan && <>
                <h3>{title(row.reply.plan.plan_id)}</h3><p>{row.text}</p>
                <ol>{rows(row.reply.plan.root).map(step=>
                  <li key={step.node_id}>{title(step.kind)} · {'alias' in step ? step.alias : 'This device'}</li>)}</ol>
                <p>10 min · 1 run</p>
              </>}
              {answer?.kind==='Unavailable' && <p>{answer.message}</p>}
              <p className="bar-agent-note">Review the draft first. Nothing has been published or started.</p>
              <Button size="large" disabled={busy} onClick={()=>void discard()}>Discard</Button>
              {(row.reply.plan || view && answer?.kind==='View') && <Button size="large" variant="primary" disabled={busy}
                onClick={()=>void review()}>{view?'Review view':'Review in Workflows'}</Button>}
            </> : <p>The original request can still be edited locally.</p>}
          {(row.status==='Expired' || row.status==='Cancelled') &&
            <Button size="large" onClick={()=>{setRow(null);command.current=''}}>Continue locally</Button>}
        </> : !hosts.length ? <>
          <h3>Connect a workspace</h3>
          <p>Verify pickup in Settings first. You can continue here with local actions.</p>
          <Button size="large" onClick={close}>Continue locally</Button>
        </> : <>
          <h3>Choose a workspace</h3>
          {hosts.length===1?<strong>{hostName(hosts[0].provider)} · {hosts[0].workspace}</strong>:
            <div role="group" aria-label="Workspace">{hosts.map(h=><Button key={h.binding} size="large"
              aria-pressed={h.binding===binding} disabled={busy}
              onClick={()=>{choose(h.binding);command.current=''}}>{hostName(h.provider)} · {h.workspace}</Button>)}</div>}
          <p>Installation · {selected?.installation}</p>
          <label>Text to share<textarea rows={4} maxLength={800} readOnly={!!view || !!probe} disabled={busy}
            value={text} onChange={e=>{write(e.target.value);command.current=''}}/></label>
          {invalid && <p>Money details stay on this device. Remove private financial information.</p>}
          <p>Pickup · {pickupLine(pickup)}</p>
          {pickup?.disconnected && pickup.mode && <p>Not connected. You can still use the tested fallback.</p>}
          {pickup?.lastPickup && <p>Last pickup {time(pickup.lastPickup)}</p>}
          {!probe && !pickup?.mode && <p>Test pickup in Settings first.</p>}
          <p>Access · This request only</p>
          <p className="bar-agent-note">Only the reviewed text goes to this workspace. It cannot read your files, Money entries,
            browsing tabs or search history. The request expires in at most 10 minutes.</p>
          <Button size="large" disabled={busy} onClick={close}>Cancel</Button>
          <Button size="large" variant="primary" disabled={!selected || busy || !text.trim() || invalid || (!probe && !pickup?.mode)}
            onClick={()=>void send()}>Send request</Button>
        </>}
      </div>
    </Sheet>}
  </>
}

export function PlanRequest(props:BarProps & {setup:()=>void}) {
  return agentGate()?<Request {...props}/>:null
}
export function TestConsultation({binding}:{binding:string}) {
  return agentGate()?<Request revision={1} probe={binding}/>:null
}
export function MoneyViewReview(view:ViewProps) {
  return agentGate()?<Request key={view.intent+'-'+view.revision} revision={view.revision} view={view}/>:null
}
