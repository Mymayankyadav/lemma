import {useEffect, useRef, useState} from 'react'
import type {PlanRevision} from '../../contracts'
import {workflowStore, type WorkflowRunView} from '../../data/workflows'
import {available, beginCapture, type HistoryBackend} from '../../data/workflows/capture'
import {windowMs, type Action} from '../../workflows/routines/trace'
import {ChevronRight, CircleDot} from 'lucide-react'
import {Act, Copy, RoundIcon} from './Look'
import {title} from './outline'
import {ReviewHistory} from './ReviewHistory'

type Recorder = Awaited<ReturnType<typeof beginCapture>>
export function History({task, convert, backend = workflowStore}: {
  task: string; convert: (plan: PlanRevision) => void; backend?: (task: string) => HistoryBackend
}) {
  const [store] = useState(() => backend(task))
  const [options, list] = useState<WorkflowRunView[]>()
  const [selected, choose] = useState('')
  const [recorder, setRecorder] = useState<Recorder>()
  const [trace, review] = useState<readonly Action[]>()
  const [message, say] = useState('')
  const [busy, wait] = useState(false)
  const active = useRef<Recorder | undefined>(undefined)
  const request = useRef(0)
  function close(note = '') {
    request.current++
    active.current?.discard()
    active.current = undefined
    setRecorder(undefined); review(undefined); choose(''); list(undefined); say(note); wait(false)
  }
  useEffect(() => {
    const clear = () => close()
    window.addEventListener('pagehide', clear)
    return () => {
      window.removeEventListener('pagehide', clear)
      request.current++
      active.current?.discard()
    }
  }, [])
  async function open() {
    const ticket = ++request.current
    wait(true)
    try {
      const rows = (await store.runs()).filter(available)
      if (ticket !== request.current) return
      list(rows.map(row => ({...row, events: [], effects: [], decision: null})))
      say(rows.length ? '' : 'No active session is available for this task.')
    } catch { if (ticket === request.current) close('Reconnect to check eligible sessions.') }
    finally { if (ticket === request.current) wait(false) }
  }
  async function begin() {
    const row = options?.find(item => item.run_id === selected)
    if (!row || busy) return
    const ticket = ++request.current
    wait(true)
    try {
      const writer = await beginCapture(store, row)
      if (ticket !== request.current) { writer.discard(); return }
      active.current = writer
      setRecorder(writer)
      say('Recording · 0 actions')
    } catch { if (ticket === request.current) close('Session unavailable. Browser and capture sessions are excluded.') }
    finally { if (ticket === request.current) wait(false) }
  }
  const pending = useRef<ReturnType<Recorder['update']> | undefined>(undefined)
  const stopping = useRef(false)
  async function sample(writer: Recorder, finish = false) {
    if (active.current !== writer || stopping.current || (pending.current && !finish)) return
    if (finish) { stopping.current = true; writer.endWindow(); wait(true) }
    try {
      // A poll may have captured its snapshot before Stop. Drain it first,
      // then read once more with the cutoff frozen and the version advanced.
      if (pending.current) {
        await pending.current
        if (active.current !== writer) return
      }
      pending.current = writer.update()
      const status = await pending.current
      if (active.current !== writer || (stopping.current && !finish)) return
      if (status.done || finish) {
        stopping.current = true
        review(writer.finish())
        say('Recording ended.')
        wait(false)
      } else say('Recording · ' + status.count + ' actions')
    } catch { if (active.current === writer) close('Access changed or history is incomplete. Recording discarded.') }
    finally { if (active.current === writer) pending.current = undefined }
  }
  useEffect(() => {
    pending.current = undefined
    stopping.current = !!trace
    if (!recorder) return
    const timer = setInterval(() => {
      if (!trace) void sample(recorder)
      else void recorder.verify().catch(() => {
        if (active.current === recorder) close('Access changed. Recording discarded.')
      })
    }, trace ? 15_000 : 4_000)
    const expiry = setTimeout(() => {
      if (!trace) void sample(recorder, true)
      else close('Review expired. Recording discarded.')
    }, windowMs)
    return () => { clearInterval(timer); clearTimeout(expiry) }
  }, [recorder, trace])
  async function edit(plan: PlanRevision) {
    if (!recorder || busy) return
    wait(true)
    try {
      await recorder.verify()
      if (active.current !== recorder) return
      close()
      convert(plan)
    } catch { if (active.current === recorder) close('Source changed. Recording discarded.') }
  }
  return <section aria-label="Create from history" className="wf-group">
    {!options && <div className="wf-rows"><button type="button" className="wf-row" disabled={busy} onClick={open}>
      <RoundIcon icon={CircleDot}/><span className="wf-copy"><strong>Create from history</strong></span><ChevronRight className="wf-arrow" aria-hidden="true"/></button></div>}
    {message && <p role="status" className="wf-note" data-tone="grey">{message}</p>}
    {options && !trace && <div className="wf-card">
      <div className="wf-row"><RoundIcon icon={CircleDot}/><Copy name="Record new workflow actions"
        detail="In one session, for up to 15 minutes or 24 actions."/></div>
      <label>Session to record<select disabled={busy || !!recorder} value={selected} onChange={e => choose(e.target.value)}>
        <option value="">Select a run</option>
        {options.map(r => <option key={r.run_id} value={r.run_id}>{title(r.plan_id)} v{r.revision} · {r.run_id.slice(0, 8)}</option>)}
      </select></label>
      <p className="wf-note" data-tone="soft">No browser history, values, screen images or approvals. Leaving this page discards the recording.</p>
      <div className="wf-actions">
        <Act look="plain" onClick={() => close()}>Cancel recording</Act>
        {recorder ? <Act look="main" disabled={busy} onClick={() => sample(recorder, true)}>Stop recording</Act> :
          <Act look="main" disabled={!selected || busy} onClick={begin}>Record selected session</Act>}
      </div>
    </div>}
    {trace && <fieldset disabled={busy} className="wf-bare"><legend className="wf-hidden">Review before conversion</legend>
      <ReviewHistory trace={trace} discard={() => close()} convert={edit}/>
    </fieldset>}
  </section>
}
