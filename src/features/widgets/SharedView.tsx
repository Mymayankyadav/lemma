import {useState} from 'react'
import {studyWeek} from '../../widgets/view/studyWeek'
import {StudyWeekChart} from './StudyWeekChart'
import {authGeneration, authOwner} from '../../data/authBoundary'
import {describeRow} from '../../widgets/view/format'
import {readLayout, type Projection} from '../../widgets/view/layout'
import {access, approved, useAccess, type ViewGrant, type ViewPackage, type ViewSlot} from './access'
import {Canvas, DefaultTable, ViewBoundary, type DraftTarget} from './Canvas'
import './widgets.css'

type Revision = Readonly<{view: ViewPackage; grant: ViewGrant}>
export type SharedViewProps = ViewSlot & Revision & {
  /** Host projection, after masking and calculation. No source credentials. */
  data: Projection | 'unknown'
  inspect?: (row: number) => void
  addToDraft?: (text: string) => void
  draft?: DraftTarget
  remove: () => void
  previous?: Revision & {rollback: () => void}
}

function Inspector({view, grant}: Revision) {
  return <details>
    <summary>How calculated · v{view.revision}</summary>
    <p>{grant.purpose} · {grant.placement} · {grant.slot}</p>
    <p>{grant.source} · {grant.period}</p>
    <ul>{grant.fields.map(field => <li key={field.field}>{field.field} ({field.unit})</li>)}</ul>
    <p>Access ends {new Date(grant.expiresAt).toISOString()}</p>
    <p>Package {view.id} · {view.digest}</p>
    <pre>{view.calculation}</pre>
    <details><summary>Layout source</summary><pre>{view.layout}</pre></details>
  </details>
}

function Rollback({slot, current, previous}: {
  slot: ViewSlot; current: Revision; previous: NonNullable<SharedViewProps['previous']>
}) {
  const state = useAccess(slot, previous.grant, previous.view)
  const samePackage = previous.view.id === current.view.id && previous.view.revision < current.view.revision &&
    previous.view.digest !== current.view.digest
  if (!samePackage || state !== 'live') return null
  return <details>
    <summary>Review previous version</summary>
    <Inspector {...previous}/>
    <button type="button" onClick={() => {
      if (access(slot, current.grant, current.view) === 'live' && access(slot, previous.grant, previous.view) === 'live')
        previous.rollback()
    }}>Roll back to v{previous.view.revision}</button>
  </details>
}

function Contents(props: SharedViewProps & {enabled: boolean}) {
  const {data, view, grant, inspect, enabled, addToDraft} = props
  if (data === 'unknown') return <p role="status">Unknown</p>
  if (props.placement==='search.result' && props.slot==='study.week') {
    const week=studyWeek(data)
    if (!week) return <p role="status">Unknown</p>
    if (!week.total) return null
    const fallback=<StudyWeekChart week={week} tableOnly/>
    const layout=enabled && readLayout(view.layout,data)
    return layout && layout.root.kind!=='table'?
      <ViewBoundary fallback={fallback}><StudyWeekChart week={week}/></ViewBoundary>:fallback
  }
  if (!data.labels.length) return <p role="status">No values yet</p>
  const inspectRow = inspect && ((row: number) => {
    if (access(props, grant, view) !== 'hidden' && approved(data, grant)) inspect(row)
  })
  const fallback = <DefaultTable data={data} inspect={inspectRow}/>
  if (!enabled) return fallback
  const layout = readLayout(view.layout, data)
  if (!layout) return fallback
  const append = props.placement === 'tutor' && addToDraft ? (row: number, text: string, selected?: readonly boolean[]) => {
    if (access(props, grant, view) === 'live' && approved(data, grant) && text && describeRow(data, row, selected) === text) addToDraft(text)
  } : undefined
  return <ViewBoundary fallback={fallback}>
    <Canvas layout={layout} data={data} inspect={inspectRow} append={append} draft={props.placement==='tutor' ? props.draft : undefined}/>
  </ViewBoundary>
}

/** Place alongside the host's existing history, explanation and controls. */
export function SharedView(props: SharedViewProps) {
  const {grant, view, previous, data} = props
  const permission = useAccess(props, grant, view)
  const state = permission !== 'hidden' && data !== 'unknown' && !approved(data, grant) ? 'hidden' : permission
  const [removed, setRemoved] = useState<string>()
  const identity = JSON.stringify([grant.generation, props.placement, props.slot, view.digest])
  if (removed === identity) return null
  // The Search host keeps navigation, inspection and removal outside the frame.
  if (props.placement==='search.result') return state==='hidden'?null:
    <div className="shared-widget"><Contents {...props} key={identity}
      addToDraft={undefined} draft={undefined} enabled={state==='live'}/></div>
  const ownSlot = () => !!grant.owner && authOwner() === grant.owner && authGeneration() === grant.generation &&
    grant.slot === props.slot && grant.placement === props.placement
  return <section className="shared-widget" aria-label="Result view">
    {state === 'hidden' ? <p role="status">Values hidden</p> : <>
      <Contents {...props} key={identity + (data === 'unknown' ? '' : data.asOf)} enabled={state === 'live'}/>
      {state === 'live' && <>
        <Inspector view={view} grant={grant}/>
        {previous && <Rollback slot={props} current={props} previous={previous}/>}
      </>}
    </>}
    {ownSlot() && <button type="button" onClick={() => {
      if (ownSlot()) { setRemoved(identity); props.remove() }
    }}>Remove view</button>}
  </section>
}

export type ReviewProps = ViewSlot & {
  view: ViewPackage
  /** Permission to inspect this synthetic proposal only. No live reads. */
  review: ViewGrant
  fixture: Projection
  tests: {passed: number; total: number}
  decide: (decision: 'allow' | 'deny', digest: string) => void
}

/** The broker supplies the tested synthetic projection and handles decisions.
 * A preview has no inspection, navigation, composer or live-data callback. */
export function GrantReview(props: ReviewProps) {
  const {review, view, fixture, tests, decide} = props
  const state = useAccess(props, review, view)
  const [resolved, setResolved] = useState<string>()
  const identity = JSON.stringify([review.generation, props.placement, props.slot, view.digest])
  if (state !== 'live' || resolved === identity) return null
  const layout = approved(fixture, review) && readLayout(view.layout, fixture)
  const passed = Number.isSafeInteger(tests.total) && tests.total > 0 && tests.passed === tests.total
  const choose = (decision: 'allow' | 'deny') => {
    if (access(props, review, view) !== 'live') {
      setResolved(identity)
      return
    }
    if (decision === 'allow' && (!layout || !passed)) return
    setResolved(identity)
    decide(decision, view.digest)
  }
  return <section className="shared-widget" aria-label="Review package">
    <p>Sample data only · {tests.passed} of {tests.total} tests passed</p>
    <Inspector view={view} grant={review}/>
    {layout && fixture.labels.length ?
      <Canvas key={identity} layout={layout} data={fixture}/> : <p role="status">Preview unavailable</p>}
    <div className="widget-controls">
      <button type="button" onClick={() => choose('deny')}>Deny</button>
      <button type="button" disabled={!layout || !passed || !fixture.labels.length}
        onClick={() => choose('allow')}>Allow and attach</button>
    </div>
  </section>
}
