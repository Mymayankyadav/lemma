import {useEffect,useState,useSyncExternalStore} from 'react'
import {authGeneration,authOwner,onAccountChange} from '../../data/authBoundary'
import {resolveWidget,revokeWidget,widgetVersions,type Version,type WidgetPackage,type WidgetSlot} from '../../data/widgets'
import {HOST_VERSION} from '../../data/widgets/package'
import {isFlagOn} from '../../flags'
import {subscribeSurfaceBeta} from '../../app/surfaceBetaPreference'
import {getMode} from '../../data/mode'
import type {GoalResult} from '../../habits/evaluate'
import type {RunProjection} from '../../data/workflows/runModel'
import type {Bindings} from '../../widgets/calculation'
import type {Projection} from '../../widgets/view/layout'
import {SharedView} from './SharedView'
import {WidgetProposals} from './WidgetProposals'

type Summary = WidgetSlot & {period:string; stamp:string; deadline?:number} & (
  | {placement:'goal'; field:'met'; unit:'boolean'; value:boolean}
  | {placement:'run'; field:'outputs'; unit:'count'; value:number}
)
type Resolved = NonNullable<Awaited<ReturnType<typeof resolveWidget>>>

export function goalSummary(result: GoalResult): Summary | null {
  if (!result.closed || !['met','missed'].includes(result.status)) return null
  return {placement:'goal',slot:result.id,field:'met',unit:'boolean',value:result.status === 'met',
    period:result.period.startOn + ' to ' + result.period.endOn + ' (end excluded)',
    stamp:String(result.version) + ':' + result.period.day}
}
export function runSummary(run: RunProjection): Summary | null {
  if (run.stale || !(Date.parse(run.deadline) > Date.now())) return null
  return {placement:'run',slot:run.run_id,field:'outputs',unit:'count',
    value:run.effects.filter(e => e.state === 'received' && !!e.result_ref).length,
    period:'Run v' + run.revision, stamp:[run.generation,run.epoch,run.version].join(':'), deadline:Date.parse(run.deadline)}
}

/** One approved summary field, for exactly this result. Never forward
 * receipts, conditions, events, callbacks or a data source reference. */
export function summaryInputs(item: Summary, inputs: WidgetPackage['inputs']): Bindings | null {
  if (inputs.length !== 1) return null
  const field = inputs[0]
  if (field.source !== item.placement + '.summary' || field.field !== item.field || field.unit !== item.unit ||
      !['scalar','series'].includes(field.shape)) return null
  return {[field.alias]:{unit:item.unit,value:field.shape === 'scalar' ? item.value : [item.value]}}
}

function enabled(summary: Summary) {
  return !!authOwner() && isFlagOn('customViews') && isFlagOn(summary.placement === 'goal' ? 'habitGoals' : 'workflows') &&
    (!summary.deadline || Date.now() < summary.deadline)
}
function ResultPin({summary,version,reload}: {summary: Summary; version: Version; reload: () => void}) {
  const [ready,setReady] = useState<{pin:Resolved; data:Projection|'unknown'}>()
  const [error,fail] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let pin: Resolved | null = null
    let timer: ReturnType<typeof setInterval> | undefined
    const allowed = () => enabled(summary) && !controller.signal.aborted && document.visibilityState === 'visible'
    async function load() {
      pin = await resolveWidget(version,summary,{
        hostVersion:HOST_VERSION,revoked:controller.signal,
        allowed:(artifact,slot,digest) => allowed() && slot.placement === summary.placement && slot.slot === summary.slot &&
          digest === version.digest && !!summaryInputs(summary,artifact.inputs),
        subscribe:notify => onAccountChange(notify),
      })
      if (!pin || !allowed()) { pin?.dispose(); throw Error() }
      const data = await pin.calculate(async inputs => {
        const fields = summaryInputs(summary,inputs)
        if (!allowed() || !fields) throw Error()
        return fields
      })
      if (!allowed() || pin.grant.revoked.aborted) { pin.dispose(); throw Error() }
      pin.grant.revoked.addEventListener('abort',() => {
        clearInterval(timer)
        if (!controller.signal.aborted) { setReady(undefined); fail(true) }
      },{once:true,signal:controller.signal})
      setReady({pin,data})
      timer = setInterval(() => { if (allowed()) void pin?.revalidate() },15_000)
    }
    void load().catch(() => { if (!controller.signal.aborted) fail(true) })
    return () => { controller.abort(); pin?.dispose(); clearInterval(timer) }
  },[summary,version])
  if (error) return <p role="status">Custom view unavailable. The standard result remains above.</p>
  if (!ready) return <p role="status">Checking approved view…</p>
  return <SharedView placement={summary.placement} slot={summary.slot} view={ready.pin.view} grant={ready.pin.grant}
    data={ready.data} remove={() => {
      ready.pin.dispose()
      void revokeWidget(version,summary).then(reload,() => fail(true))
    }}/>
}

function Mounted({value}: {value: Summary}) {
  // The parent keys this component by the entire projected value and stamp.
  const [summary] = useState(value)
  const [generation,refresh] = useState(0)
  const [pins,list] = useState<Version[]>([])
  const [review,open] = useState(false)
  function reload() { list([]); refresh(n => n + 1) }
  useEffect(() => {
    let live = true
    widgetVersions().then(versions => {
      if (live && enabled(summary)) list(versions.filter(v => summaryInputs(summary,v.artifact.inputs) &&
        v.slots.some(s => s.placement === summary.placement && s.slot === summary.slot && !s.revoked &&
          !s.denied && s.current === v.digest && (s.expires_ms ?? 0) > Date.now())))
    }).catch(() => { if (live) list([]) })
    return () => { live = false }
  },[summary,generation])
  return <section aria-label="Optional result views">
    <p>{summary.placement === 'goal' ? 'Goal result' : 'Confirmed output count'} · {summary.period} · {summary.unit}</p>
    {pins.map(v => <ResultPin key={v.digest} version={v} summary={summary} reload={reload}/>)}
    <button type="button" aria-expanded={review} onClick={() => open(!review)}>{review ? 'Close view choices' : 'Change view'}</button>
    {review && <WidgetProposals placement={summary.placement} slot={summary.slot} onChange={reload}/>}
  </section>
}

export function ResultView({summary}: {summary: Summary|null}) {
  const generation = useSyncExternalStore(onAccountChange,authGeneration,authGeneration)
  const deadline = summary?.deadline
  const [expired,setExpired] = useState<number>()
  useEffect(() => {
    if (deadline === undefined) return
    let timer: ReturnType<typeof setTimeout> | undefined
    function check(cutoff: number) {
      const left = cutoff - Date.now()
      if (left <= 0) setExpired(cutoff)
      else timer = setTimeout(() => check(cutoff),Math.min(left,2_147_483_647))
    }
    check(deadline)
    return () => clearTimeout(timer)
  },[deadline])
  if (!summary || !enabled(summary) || (deadline !== undefined && expired === deadline)) return null
  return <Mounted key={JSON.stringify([generation,summary])} value={summary}/>
}

type HostSlot = {placement:'goal'|'run'; slot:string; summary:Summary|null; readable?:boolean}

/** Keep owner decisions reachable independently of rendering a result. The
 * disabled path opens only the host's revoke controls, never a live input. */
export function ResultSlot({placement,slot,summary,readable = false}: HostSlot) {
  const generation = useSyncExternalStore(onAccountChange,authGeneration,authGeneration)
  const source = useSyncExternalStore(subscribeSurfaceBeta,
    () => isFlagOn(placement === 'goal' ? 'habitGoals' : 'workflows'),() => false)
  const views = useSyncExternalStore(subscribeSurfaceBeta,() => isFlagOn('customViews'),() => false)
  if (!source || !authOwner() || getMode() !== 'live' ||
      (summary && (summary.placement !== placement || summary.slot !== slot))) return null
  if (views && summary) return <ResultView summary={summary}/>
  if (views && !readable) return null
  return <SlotDecisions key={JSON.stringify([generation,placement,slot,views])} placement={placement} slot={slot} views={views}/>
}

function SlotDecisions({placement,slot,views}: WidgetSlot & {views:boolean}) {
  const [review,open] = useState(false)
  return <>
    <button type="button" aria-expanded={review} onClick={() => open(!review)}>
      {review ? 'Close view choices' : views ? 'Change view' : 'Manage existing views'}
    </button>
    {review && !views && <p>Custom views are off. You can revoke existing grants here without loading result values.</p>}
    {review && <WidgetProposals placement={placement} slot={slot}/>}
  </>
}
