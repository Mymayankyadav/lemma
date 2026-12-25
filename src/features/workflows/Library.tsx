import {useEffect, useState, useSyncExternalStore, type ReactNode} from 'react'
import {ChevronDown, ChevronRight, FilePenLine, ListChecks, Plus, RefreshCw} from 'lucide-react'
import {useSurfaceBeta} from '../../app/surfaceBeta'
import type {PlanRevision} from '../../contracts'
import {authGeneration, authOwner, onAccountChange} from '../../data/authBoundary'
import {checkPlanSave} from '../../data/habits/workflowLinks'
import {workflowStore, type SavedWorkflow} from '../../data/workflows'
import {draftStore, type Draft} from '../../data/workflows/drafts'
import {isFlagOn} from '../../flags'
import type {WorkflowTaskContext as Context} from '../../workflows/hosts'
import {validatePlan} from '../../workflows/plan'
import {blankPlan, title} from './outline'
import {RoutineStarter,type prefillRoutine} from './RoutineStarter'
import {History} from './History'
import {RunByName} from './RunByName'
import {Editor} from './Editor'
import type {LibraryView} from './RunPage'
import {Act, Copy, RoundIcon, startName, stepCount} from './Look'
import {checkedFiles, chooseFile} from '../../data/workflows/reviewInputs'
import './editor.css'

type Backend = Pick<ReturnType<typeof workflowStore>, 'list' | 'publish' | 'setEnabled'>
type Props = {
  starter?: ReturnType<typeof prefillRoutine>
  discover: () => Promise<Context[]>
  runs?: (task: string, view: LibraryView, routines: ReactNode) => ReactNode
  store?: (task: string) => Backend
}

function load(store: ReturnType<typeof draftStore>) {
  try { return {items: store.list(), message: ''} }
  catch { return {items: [], message: 'Local drafts could not be read. Check this device’s storage.'} }
}

function OwnerLibrary({discover, runs, starter, store = workflowStore}: Props) {
  const [dismissed,dismiss]=useState<typeof starter>()
  const [local] = useState(draftStore)
  const [restored] = useState(() => load(local))
  const [drafts, setDrafts] = useState<Draft[]>(restored.items)
  const [message, say] = useState(restored.message)
  const [editing, edit] = useState<string>()
  const [view, choose] = useState<LibraryView>('active')
  const [search, find] = useState('')
  const [tasks, setTasks] = useState<Context[]>([])
  const [selected, select] = useState('')
  const [saved, list] = useState<SavedWorkflow[]>([])
  const [problem, explain] = useState('Looking for eligible tasks…')
  const [busy, pending] = useState(false)
  const [attempt, retry] = useState(0)
  const active = drafts.find(d => d.id === editing)
  const allowed = (t: Context) => !!t.participant_ref && Date.parse(t.retention_until) > Date.now()
  const chosen = tasks.find(t => t.task_ref === selected && allowed(t))
  const reason = problem || (!chosen ? 'Select an eligible task to publish.' :
    active?.task && selected !== active.task ? 'Choose this revision’s original task to publish.' : '')

  useEffect(() => {
    let live = true
    discover().then(items => {
      if (!live || !local.current()) return
      const eligible = items.filter(allowed)
      setTasks(eligible)
      explain(eligible.length ? '' : 'No eligible task. You can still edit and preview drafts.')
    }).catch(() => {
      if (live) explain('Tasks are unavailable. Reconnect to publish. Local drafts still work.')
    })
    return () => { live = false }
  }, [discover, local, attempt])

  useEffect(() => {
    if (!selected) return
    let live = true
    store(selected).list().then(items => {
      if (!live || !local.current()) return
      list(items)
      explain('')
    }).catch(() => {
      if (live) explain('This task is unavailable. Refresh tasks before publishing.')
    })
    return () => { live = false }
  }, [selected, local, store])

  // Drafts and saved plans live under Routines, so the way back from the editor leads there.
  function open(id?: string) { choose('routines'); edit(id) }
  function save(draft: Draft) {
    if (!local.current()) return
    setDrafts(previous => [draft, ...previous.filter(d => d.id !== draft.id)])
    try {
      local.save(draft)
      say('Draft saved on this device.')
    } catch {
      say('Changes are in memory only. Check names, limits and local storage before leaving.')
    }
  }
  function create(original?: PlanRevision, fork = false) {
    const id = crypto.randomUUID()
    const plan = !original ? blankPlan('Routine_' + id.slice(0, 8)) :
      fork ? {...original, revision: Math.max(original.revision,
        ...saved.filter(item => item.plan.plan_id === original.plan_id).map(item => item.plan.revision)) + 1} :
        {...original, plan_id: 'Copy_' + id.slice(0, 8), revision: 1}
    const existing = fork && drafts.find(d => d.task === selected && d.plan.plan_id === plan.plan_id &&
      d.plan.revision === plan.revision)
    if (existing) { open(existing.id); return }
    save({id, plan, ...(fork && {task: selected})})
    open(id)
  }
  function convert(plan: PlanRevision) {
    if (!local.current()) return
    const id = crypto.randomUUID()
    save({id, plan})
    open(id)
  }
  function discard(id: string) {
    if (!local.current()) return
    try {
      local.remove(id)
      setDrafts(previous => previous.filter(d => d.id !== id))
      say('Draft discarded.')
    } catch { say('Could not remove this draft. Check local storage.') }
  }
  async function publish() {
    if (!local.current() || !active || !chosen || !allowed(chosen) || reason || busy) return
    pending(true)
    try {
      const {plan} = validatePlan(active.plan)
      if (saved.some(item => item.plan.plan_id === plan.plan_id && item.plan.revision === plan.revision)) {
        say('Revision already exists. Edit the published version to fork a new draft.')
        return
      }
      try { await checkPlanSave(selected,plan) }
      catch (error) { say((error as Error).message); return }
      if (!local.current()) return
      const task = (await discover()).find(t=>t.task_ref===selected)
      if (!task || task.participant_ref!==chosen.participant_ref || !allowed(task) || !local.current()) {
        say('Choose a current task to publish.')
        return
      }
      try {
        await checkedFiles({task:selected, title:task.title, draft:active.id, plan:plan.plan_id, revision:plan.revision}, plan)
      } catch {
        say(chooseFile)
        return
      }
      if (!local.current() || !allowed(task)) return
      const revision = await store(selected).publish(plan)
      if (!local.current() || revision !== plan.revision) return
      list([{plan, enabled: false}, ...saved])
      setDrafts(previous => previous.filter(d => d.id !== active.id))
      open(undefined)
      say('Published v' + revision + '. No run started.')
      try { local.remove(active.id) } catch { say('Published. This device could not clear its draft copy.') }
    } catch {
      say('Publication refused or unavailable. The draft is still here. Refresh before trying again.')
    } finally { pending(false) }
  }
  async function toggle(item: SavedWorkflow) {
    if (!chosen || !allowed(chosen) || !local.current() || busy) return
    pending(true)
    try {
      if (!item.enabled) await checkPlanSave(selected,item.plan)
      if (!local.current()) return
      const enabled = await store(selected).setEnabled(item.plan.plan_id, item.plan.revision, !item.enabled)
      if (!local.current()) return
      list(saved.map(row => row.plan.plan_id === item.plan.plan_id ?
        {...row, enabled: row === item && enabled} : row))
      say(enabled ? 'Trigger enabled.' : 'Trigger paused. An active run keeps its own controls.')
    } catch { say('Trigger change refused. Refresh to check the current state.') }
    finally { pending(false) }
  }
  // The newest saved version of each plan, for the first view. Every version stays under Routines.
  const newest = saved.filter(({plan}) => !saved.some(other => other.plan.plan_id === plan.plan_id && other.plan.revision > plan.revision))
  const routines = (newest.length > 0 || drafts.length > 0) && <section className="wf-group" aria-label="Saved routines" hidden={view !== 'active'}>
    <div className="wf-head"><h2 className="wf-section">Saved routines</h2>
      <Act look="quiet" onClick={() => choose('routines')}>See all</Act></div>
    <ul className="wf-rows">
      {chosen && newest.slice(0, 3).map(({plan}) => <li key={plan.plan_id} className="wf-row wf-item">
        <RoundIcon icon={ListChecks}/><Copy name={<span className="wf-cap">{title(plan.plan_id)}</span>} detail={<>{stepCount(plan)} · {startName(plan)}</>}/>
        <RunByName key={chosen.task_ref} task={chosen.task_ref} plan={plan} busy={busy}/>
      </li>)}
      {drafts.length > 0 && <li><button type="button" className="wf-row" onClick={() => choose('routines')}>
        <RoundIcon icon={FilePenLine}/><Copy name={drafts.length + (drafts.length === 1 ? ' draft' : ' drafts')} detail="On this device"/>
        <ChevronRight className="wf-arrow" aria-hidden="true"/></button></li>}
    </ul>
  </section>
  const matches = (plan: PlanRevision) => title(plan.plan_id).toLowerCase().includes(search.trim().toLowerCase())

  if (starter && (dismissed?.name!==starter.name || dismissed.site!==starter.site || dismissed.day!==starter.day)) {
    return <div className="workflow-library"><RoutineStarter key={JSON.stringify(starter)} value={starter}
      cancel={()=>dismiss(starter)} save={plan=>{
        const id=crypto.randomUUID()
        save({id,plan})
        dismiss(starter)
        open(id)
      }}/></div>
  }
  return <div className="workflow-library" onKeyDown={event => {
    if (event.altKey && event.key.toLowerCase() === 'n' && !active && !busy && !event.repeat) {
      event.preventDefault()
      create()
    }
  }}>
    <div className="wf-task" data-quiet={active ? '' : undefined}>
      <label className="wf-choice"><span>Publishing task</span><strong aria-hidden="true">{chosen?.title ?? 'Select a task'}</strong>
        <ChevronDown aria-hidden="true"/><select disabled={busy} value={selected} onChange={e => {
        list([])
        select(e.target.value)
        explain(e.target.value ? 'Loading saved versions…' : '')
      }}>
        <option value="">Select a task</option>
        {tasks.map(t => <option key={t.task_ref} value={t.task_ref}>{t.title}</option>)}
      </select></label>
      <button type="button" className="wf-slot" aria-label="Refresh tasks" title="Refresh tasks" disabled={busy} onClick={() => {
        list([]); setTasks([]); select(''); explain('Refreshing tasks…'); retry(attempt + 1)
      }}><RefreshCw aria-hidden="true"/></button>
    </div>
    {message && <p role="status" className="wf-note" data-tone="grey">{message}</p>}
    {busy && <p role="status" className="wf-support">Saving to the selected task. Wait for its response before making changes.</p>}
    {active ? <Editor key={active.id} value={active.plan} busy={busy} unavailable={reason}
      files={chosen && (!active.task || active.task === selected) ? {task:selected, title:chosen.title, draft:active.id,
        plan:active.plan.plan_id, revision:active.plan.revision} : undefined}
      change={plan => save({...active, plan})} close={() => open(undefined)} publish={publish}/> : <>
      <nav className="wf-tabs" data-v12-tabs="" aria-label="Workflow views">
        {([['active', 'Active'], ['routines', 'Routines'], ['history', 'History']] as const).map(([name, label]) =>
          <button type="button" key={name} aria-current={view === name ? 'true' : undefined} onClick={() => choose(name)}>{label}</button>)}
      </nav>
      {!chosen && <div className="wf-note" data-tone="soft" hidden={view === 'routines'}>
        <p>Draft privately on this device. Choose a task when you are ready to publish.</p></div>}
      {reason && <p className="wf-support">{reason}</p>}
      {chosen && runs ? runs(chosen.task_ref, view, routines) : routines}
      <div className="wf-group" hidden={view !== 'history'}>
        {chosen ? <History key={chosen.task_ref} task={chosen.task_ref} convert={convert}/> :
          <p className="wf-support">Select a task to create a routine from history.</p>}
      </div>
      <div className="wf-group" hidden={view !== 'routines'}>
        <label>Search workflows<input type="search" value={search} onChange={e => find(e.target.value)}/></label>
        <h2 className="wf-section">Drafts</h2>
        {!drafts.some(d => matches(d.plan)) ? <p className="wf-support">No matching drafts on this device.</p> :
          <ul className="wf-rows">{drafts.filter(d => matches(d.plan)).map(d => <li key={d.id} className="wf-row wf-item">
            <RoundIcon icon={FilePenLine}/><Copy name={<span className="wf-cap">{title(d.plan.plan_id)}</span>} detail={<>v{d.plan.revision} · {stepCount(d.plan)}</>}/>
            <Act look="soft" disabled={busy} onClick={() => open(d.id)}>Resume draft</Act>
            <div className="wf-more-actions">
              <Act look="quiet" disabled={busy} onClick={() => create(d.plan)}>Duplicate</Act>
              <Act look="quiet" disabled={busy} onClick={() => discard(d.id)}>Discard draft</Act>
            </div>
          </li>)}</ul>}
        <h2 className="wf-section">Saved</h2>
        {!saved.some(item => matches(item.plan)) ? <p className="wf-support">No matching plans for this task.</p> :
          <ul className="wf-rows">{saved.filter(item => matches(item.plan)).map(item => {
            const {plan} = item
            return <li key={plan.plan_id + ':' + plan.revision} className="wf-row wf-item">
              <RoundIcon icon={ListChecks}/><Copy name={<span className="wf-cap">{title(plan.plan_id)}</span>}
                detail={<>v{plan.revision} · {stepCount(plan)} · {startName(plan)}</>}/>
              {chosen && <RunByName key={chosen.task_ref} task={chosen.task_ref} plan={plan} busy={busy}/>}
              <div className="wf-more-actions">
                <Act look="quiet" disabled={busy} onClick={() => create(plan, true)}>Edit as new revision</Act>
                <Act look="quiet" disabled={busy} onClick={() => create(plan)}>Duplicate</Act>
                {plan.trigger.kind !== 'manual' && <Act look="quiet" disabled={busy} onClick={() => toggle(item)}>
                  {item.enabled ? 'Pause trigger' : 'Enable trigger'}
                </Act>}
              </div>
            </li>
          })}</ul>}
      </div>
      <div className="wf-actions" data-dock="" hidden={view === 'history'}>
        <Act look="main" icon={Plus} aria-keyshortcuts="Alt+N" disabled={busy} onClick={() => create()}>New workflow</Act>
      </div>
    </>}
  </div>
}

export default function WorkflowLibrary(props: Props) {
  useSurfaceBeta()
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration)
  if (!isFlagOn('workflows')) return <p>Workflows are turned off on this device.</p>
  if (!authOwner()) return <p>Sign in to open your workflow drafts.</p>
  return <OwnerLibrary key={generation} {...props}/>
}
