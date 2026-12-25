import {useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react'
import {Link, useLocation, useNavigate} from 'react-router'
import {ResultSlot,goalSummary} from '../widgets/ResultView'
import {deliverTransition,explain,type Cause,type Reason} from '../../data/habits/transitions'
import {isFlagOn} from '../../flags'
import {authGeneration, authOwner, onAccountChange} from '../../data/authBoundary'
import {subscribeDeviceSession} from '../../data/deviceSession'
import type {MeasureHost} from '../../data/habits'
import type {GoalResult, Trace} from '../../habits/evaluate'
import {period, type Condition, type Rule} from '../../habits/rules'
import {addDays} from '../../lib/calendar'
import {Sheet} from '../../ui/v7/Sheet'
import {useAmountsRevealed} from '../money/amountReveal'
import {useMoneyLocked} from '../money/appLock'
import {activeRevision, conditionWords, currentDay, formatGoalValue, movePeriod, resultWords, ruleOnly, sourceLinks, sourceNames, traceWords} from './model'
import {GoalProjection, goalServices, type GoalServices} from './projection'
import {RuleBuilder} from './RuleBuilder'
import {ownerGoalBook, type GoalBook, type GoalItem, type GoalList} from './store'
import './goals.css'

const identity = () => `${authOwner() ?? ''}:${authGeneration()}`
const watchOwner = (change: () => void) => onAccountChange(change)

function Evidence({condition, trace, item, versions, values, onCorrect}: {
  condition: Condition; trace?: Trace; item: GoalItem; versions: GoalResult['versions']
  values: ReturnType<GoalProjection['evidence']>; onCorrect(): void
}) {
  const bindings = item.revisions.find(value => value.version === item.revisions.at(-1)?.version)?.bindings ?? []
  const group = 'children' in condition
  return <li>
    <strong>{conditionWords(condition, bindings)}</strong><p>{traceWords(trace)}</p>
    {group ? <ul>{condition.children.map((child, index) => <Evidence key={index} condition={child} trace={trace?.children?.[index]} item={item} versions={versions} values={values} onCorrect={onCorrect}/>)}</ul> :
      <ul>{(trace?.aliases ?? (condition.op === 'custom' ? condition.aliases : condition.op === 'ordered' ? [condition.first, condition.second] : [condition.alias])).map(alias => {
        const binding = bindings.find(value => value.alias === alias)
        const value = values[alias]
        return binding ? <li key={alias}>{sourceNames[binding.measure]} · {value && typeof value.value === 'number' ? `${formatGoalValue(value.value, value.unit)} · ` : ''}{versions[alias] ? `source version ${versions[alias]}` : 'No complete approved source version'}{' '}
          {binding.measure === 'manual.checkins' ? <a href="#habit-checkins" onClick={event => {
            // Keep the hash router on the selected goal while moving focus within the sheet.
            event.preventDefault()
            onCorrect()
          }}>Correct manual entry</a> : <Link to={sourceLinks[binding.measure]}>Open source to correct it</Link>}
        </li> : null
      })}</ul>}
  </li>
}

function GoalDetail({item, book, refreshList, onBack, onEdit, services, host}: {
  item: GoalItem; book: GoalBook; refreshList(): Promise<void>; onBack(): void; onEdit(): void; services: GoalServices; host: MeasureHost;
}) {
  const newest = item.revisions.at(-1)!
  const [anchor, setAnchor] = useState<string | number>(() => Date.now()), [result, setResult] = useState<GoalResult>()
  const [values, setValues] = useState<ReturnType<GoalProjection['evidence']>>({})
  const [transition,setTransition] = useState<Reason>()
  const [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const current = activeRevision(item.revisions)
  const [picked, pick] = useState<{period: string; day: string}>()
  const entryDate = useRef<HTMLInputElement>(null)
  const generation = useRef(0), mounted = useRef(true)
  const projection = useMemo(() => new GoalProjection(item.revisions, host, services), [item.revisions, host, services])
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; projection.close() } }, [projection])
  useEffect(() => subscribeDeviceSession(() => { generation.current++; projection.close(); setResult(undefined); setNotice('The account or session changed. Reopen Goals.') }), [projection])
  const rule = useMemo(() => activeRevision(item.revisions, anchor), [item.revisions, anchor])
  const day = typeof anchor === 'number' ? currentDay(rule ?? newest, anchor) : anchor
  const window = rule ? period(rule, day) : undefined
  // The entry date belongs to the period shown: today when it is inside, else the nearest day.
  const today = rule ? currentDay(rule, typeof anchor === 'number' ? anchor : Date.now()) : day
  const entryDay = !window ? day : picked?.period === window.day ? picked.day :
    today < window.startOn ? window.startOn : today < window.endOn ? today : addDays(window.endOn, -1)
  const moneyMasked = !!rule?.bindings.some(binding => binding.measure === 'money.expense') && !host.moneyVisible?.()
  const masked = moneyMasked || (!!rule?.bindings.some(binding => binding.measure === 'run.summary') && !isFlagOn('workflows'))
  const refresh = useCallback(async (cause: Cause = 'restore', previous?: GoalResult) => {
    const token = ++generation.current; setResult(undefined); setValues({}); setTransition(undefined)
    if (!rule) return
    try {
      const next = await projection.refresh(anchor)
      const active = () => mounted.current && token === generation.current && !masked && !item.meta.archived &&
        document.visibilityState === 'visible'
      if (!mounted.current || token !== generation.current) return
      setResult(next); setValues(projection.evidence(next))
      if (active() && next.closed && ['met','missed'].includes(next.status) && isFlagOn('workflows')) {
        const outcome = await deliverTransition(rule,previous,next,cause,active)
        if (active()) setTransition(outcome)
      }
    }
    catch (error) { if (mounted.current && token === generation.current) setNotice((error as Error).message) }
  }, [projection, rule, anchor, masked, item.meta.archived])
  useEffect(() => {
    if (!result || result.closed || busy || masked || item.meta.archived || !isFlagOn('workflows') ||
        !['open','within','at-or-above'].includes(result.status) || document.visibilityState !== 'visible') return
    const delay = result.period.end - Date.now()
    if (delay < 0) return
    const timer = globalThis.setTimeout(() => {
      if (document.visibilityState === 'visible') void refresh('clock',result)
    },delay)
    return () => globalThis.clearTimeout(timer)
  }, [result,busy,masked,item.meta.archived,refresh])
  useEffect(() => { void refresh() }, [refresh, masked])
  useEffect(() => {
    const expiry = projection.expiresAt()
    if (expiry === undefined || expiry <= Date.now()) return
    const timer = globalThis.setTimeout(() => { setResult(undefined); setValues({}); void refresh() }, expiry - Date.now())
    return () => globalThis.clearTimeout(timer)
  }, [projection, result, refresh])
  useEffect(() => {
    const visible = () => { setResult(undefined); setValues({}); if (document.visibilityState === 'visible') void refresh() }
    document.addEventListener('visibilitychange', visible)
    return () => document.removeEventListener('visibilitychange', visible)
  }, [refresh])
  async function action(work: () => Promise<void>, cause: Cause = 'restore') {
    setBusy(true); setNotice('')
    try { await work(); if (mounted.current) await refresh(cause) }
    catch (error) { if (mounted.current) setNotice((error as Error).message) }
    finally { if (mounted.current) setBusy(false) }
  }
  const checkin = (alias: string, present: boolean) => action(async () => {
    await projection.checkin(alias, entryDay, present)
    if (mounted.current) setNotice(`Check-in ${present ? 'recorded' : 'removed'} for ${entryDay}.`)
  }, 'correction')
  const shown = masked && result ? {...result, status: 'hidden' as const, versions: {}, trace: undefined} : result
  const words = masked ? {label: 'Hidden', explanation: moneyMasked ?
    'Money is private or locked. Contributing evidence stays hidden.' :
    'Workflows are off. Contributing evidence stays hidden.'} : resultWords(shown)
  return <section className="habit-detail" aria-label={item.meta.name}>
    <button type="button" onClick={onBack}>Back to goals</button><h2>{item.meta.name}</h2>
    <div className="habit-period" aria-label="Goal period">
      <button type="button" onClick={() => setAnchor(movePeriod(rule ?? newest, day, -1))}>Previous period</button>
      <strong>{window ? `${window.startOn} – ${addDays(window.endOn, -1)}` : day}</strong>
      <button type="button" onClick={() => setAnchor(movePeriod(rule ?? newest, day, 1))}>Next period</button>
    </div>
    <p>{(rule ?? newest).zone} · day starts {(rule ?? newest).rolloverHour.toString().padStart(2,'0')}:00 · {rule ? `rule version ${rule.version}` : 'No rule applied in this period'}
      {shown?.status !== 'hidden' && shown?.controlVersion && <span> · {rule?.paused ? 'paused' : 'resumed'} by version {shown.controlVersion}</span>}</p>
    <div role="status" aria-live="polite"><h3>{words.label}</h3><p>{words.explanation}</p></div>
    {rule && <>
      <h3>Why this result</h3>
      {shown?.status === 'hidden' || masked ? <p>Evidence stays hidden while any contributing source is private or removed.</p> :
        <ul className="habit-evidence"><Evidence condition={rule.condition} trace={shown?.trace} item={{...item, revisions: [rule]}} versions={shown?.versions ?? {}} values={values}
          onCorrect={() => entryDate.current?.focus()}/></ul>}
      <h3>Source access for this period</h3>
      <p>Each permission is for this goal’s exact rule, source and dates for 15 minutes. Opening this screen grants nothing. Changing the period needs a new permission.</p>
      <ul className="habit-sources">{rule.bindings.map(binding => <li key={binding.alias}>
        <strong>{sourceNames[binding.measure]}</strong><p>{window?.startOn} to {window?.endOn} (end excluded) · {rule.zone} · {binding.mode === 'events' ? 'Event timing — separate access unavailable here' : 'Aggregate total'}</p>
        {binding.measure === 'run.summary' && <p>{binding.source.plan} · v{binding.source.revision} · Completed run count only</p>}
        <div className="habit-actions"><button type="button" disabled={busy || binding.mode === 'events' ||
          (binding.measure === 'run.summary' && !isFlagOn('workflows'))} onClick={() => void action(() => projection.allow(binding.alias, anchor))}>Allow {sourceNames[binding.measure]} for this period</button>
          <button type="button" disabled={busy} onClick={() => { generation.current++; setResult(result ? {...result, status: 'hidden', versions: {}} : undefined); void action(async () => {
            const removed = await projection.remove(binding.alias)
            setNotice(removed ? 'Source removed. Its evidence is hidden.' : 'Evidence hidden now. Removal could not be confirmed; refresh before approving again.')
          }) }}>Remove {sourceNames[binding.measure]} access</button></div>
      </li>)}</ul>
      {rule.bindings.some(binding => binding.measure === 'manual.checkins') && <fieldset id="habit-checkins"><legend>Manual entry and correction</legend>
        <label>Entry date<input ref={entryDate} type="date" value={entryDay} onChange={event => pick({period: window!.day, day: event.target.value})}/></label>
        <p>A check-in contributes once on its date. Removing it corrects every affected daily or rolling period.</p>
        {rule.bindings.filter(binding => binding.measure === 'manual.checkins').map((binding, index) => <div className="habit-actions" key={binding.alias}>
          <button type="button" disabled={busy} onClick={() => void checkin(binding.alias, true)}>Record check-in {index + 1}</button>
          <button type="button" disabled={busy} onClick={() => void checkin(binding.alias, false)}>Remove check-in {index + 1}</button>
        </div>)}
      </fieldset>}
    </>}
    {rule && <ResultSlot placement="goal" slot={item.id} summary={shown && !masked ? goalSummary(shown) : null}
      readable={!!shown && !masked && !item.meta.archived && ['open','within','at-or-above'].includes(shown.status)}/>}
    {transition && !masked && shown?.status !== 'hidden' && isFlagOn('workflows') &&
      <p role="status">Workflow transition · {explain(transition)}</p>}
    {notice && <p role="alert">{notice}</p>}
    <div className="habit-actions">
      <button type="button" disabled={busy} onClick={onEdit}>Edit goal</button>
      <button type="button" disabled={busy || !current} onClick={() => void action(async () => {
        const active = activeRevision(item.revisions)
        if (!active || active.paused !== current?.paused) throw Error('The goal period changed. Refresh before continuing.')
        await book.save(ruleOnly(active), {...item.meta, archived: false}, newest.version, {kind: active.paused ? 'resume' : 'pause'}); await refreshList()
      })}>{current?.paused ? 'Resume goal' : 'Pause goal'}</button>
      <button type="button" disabled={busy} onClick={() => void action(async () => {
        if (item.meta.archived) book.preferences(item.id, {...item.meta, archived: false})
        else {
          const active = activeRevision(item.revisions)
          if (!active) throw Error('This goal has no current period to pause. Refresh before archiving.')
          await book.save(ruleOnly(active), {...item.meta, archived: true, today: false}, newest.version, {kind: 'pause'})
        }
        await refreshList(); onBack()
      })}>{item.meta.archived ? 'Restore to list (keeps paused)' : 'Pause and archive on this device'}</button>
      <button type="button" disabled={busy} onClick={() => { book.preferences(item.id, {...item.meta, today: !item.meta.today}); void refreshList() }}>{item.meta.today ? 'Hide from Today' : 'Show in Today'}</button>
      <button type="button" disabled={busy} onClick={() => void refresh()}>Refresh evidence</button>
    </div>
  </section>
}

export function GoalsPage({book: supplied, services = goalServices, host: suppliedHost}: {book?: GoalBook; services?: GoalServices; host?: MeasureHost}) {
  const owner = useSyncExternalStore(watchOwner, identity, () => '')
  const enabled = isFlagOn('habitGoals')
  const book = useMemo(() => supplied ?? ownerGoalBook(), [supplied, owner, enabled])
  const revealed = useAmountsRevealed(), locked = useMoneyLocked()
  const visible = useRef(false); visible.current = revealed && !locked
  const host = useMemo(() => suppliedHost ?? {moneyVisible: () => visible.current}, [suppliedHost])
  const [list, setList] = useState<GoalList>({items: [], cached: false}), [error, setError] = useState('')
  const [selected, select] = useState<string>(), [edit, setEdit] = useState<string>()
  const refresh = useCallback(async () => {
    if (!book || !isFlagOn('habitGoals')) return
    try { setList(await book.list()); setError('') } catch (failure) { setList({items: [], cached: false}); setError((failure as Error).message) }
  }, [book])
  useEffect(() => { setList({items: [], cached: false}); select(undefined); setEdit(undefined); void refresh() }, [refresh])
  if (!isFlagOn('habitGoals')) return <p>Goals are turned off. Active screen permissions are released when this view closes.</p>
  if (!book) return <p>Sign in to create and manage your goals.</p>
  const current = list.items.find(value => value.id === selected)
  const editing = list.items.find(value => value.id === edit)
  if (edit) return <div className="habit-goals"><RuleBuilder key={edit} item={editing}
    onCancel={() => setEdit(undefined)} onDraft={(rule, details, version) => { book.draft(rule, details, version); void refresh() }}
    onSave={async (rule, details, version) => { await book.save(rule, details, version); await refresh(); setEdit(undefined); select(rule.id) }}/></div>
  if (current?.revisions.length) return <div className="habit-goals"><GoalDetail key={`${owner}:${current.id}`} item={current} book={book}
    host={host} services={services} refreshList={refresh} onBack={() => select(undefined)} onEdit={() => setEdit(current.id)}/></div>
  function rows(items: GoalItem[]) { return <ul className="habit-list">{items.map(item => {
    const active = activeRevision(item.revisions), latest = active ?? item.revisions.at(-1)
    return <li key={item.id}><button type="button" onClick={() => item.revisions.length ? select(item.id) : setEdit(item.id)}>
      <strong>{item.meta.name}</strong><span>{!latest ? 'Draft on this device' : active?.paused ? 'Paused' : 'Unknown — open to review source access'}</span>
      {latest && <span>{latest.cycle.kind === 'week' ? 'Weekly' : latest.cycle.kind === 'rolling' ? `Rolling ${latest.cycle.days} days` : 'Daily'} · {latest.zone}</span>}
    </button>{item.draft && <><button type="button" onClick={() => setEdit(item.id)}>Review saved draft</button><button type="button" onClick={() => { book!.discard(item.id); void refresh() }}>Discard saved draft</button></>}</li>
  })}</ul> }
  const secondary = (item: GoalItem) => item.meta.archived || activeRevision(item.revisions)?.paused
  return <section className="habit-goals" aria-label="Goals and habits">
    <h2>Your goals</h2><p>Combine activities, choose a calendar and review the evidence behind each period.</p>
    {list.cached && <p role="status">Account unavailable. Showing saved definitions and drafts from this device; current results are not cached.</p>}
    {error && <p role="alert">{error}</p>}
    <div className="habit-actions"><button type="button" onClick={() => setEdit('new')}>New goal</button><button type="button" onClick={() => void refresh()}>Refresh goals</button></div>
    {!list.items.length && <p>No goals yet. Create one to choose the activities and dates that count.</p>}
    {rows(list.items.filter(item => !secondary(item)))}
    {list.items.some(secondary) && <details><summary>Paused and archived ({list.items.filter(secondary).length})</summary>{rows(list.items.filter(secondary))}</details>}
  </section>
}

/** A usable Progress child route, without changing the application's five navigation roots. */
export function GoalsRoute() {
  const location = useLocation(), navigate = useNavigate()
  const open = isFlagOn('habitGoals') && location.pathname === '/insights' && new URLSearchParams(location.search).get('section') === 'goals'
  const close = () => { const query = new URLSearchParams(location.search); query.delete('section'); navigate({pathname: '/insights', search: query.toString()}, {replace: true}) }
  return <Sheet open={open} onClose={close} title="Goals and habits" page="Progress" full historyEntry={false}>{open && <GoalsPage/>}</Sheet>
}
export function HabitToday({book: supplied}: {book?: GoalBook} = {}) {
  const owner = useSyncExternalStore(watchOwner, identity, () => '')
  const enabled = isFlagOn('habitGoals')
  const book = useMemo(() => supplied ?? ownerGoalBook(), [supplied, owner, enabled]), [items, setItems] = useState<GoalItem[]>([])
  useEffect(() => {
    // A Today selection exists only on this device, beside the definitions Goals last read here.
    // Entering Today shows those and sends no account request, which keeps the OS-L52 entry budget.
    const refresh = () => { try { setItems(book ? book.saved().items.filter(item => item.meta.today && !item.meta.archived) : []) } catch { setItems([]) } }
    refresh(); window.addEventListener('lemma:habit-goals-changed', refresh)
    return () => window.removeEventListener('lemma:habit-goals-changed', refresh)
  }, [book])
  if (!isFlagOn('habitGoals') || !items.length) return null
  return <section className="habit-goals habit-today" aria-label="Selected goals"><h2>Goals for Today</h2><ul>{items.map(item => <li key={item.id}>
    <Link to="/insights?section=goals">{item.meta.name} · {activeRevision(item.revisions)?.paused ? 'Paused' : 'Open to review this period'}</Link>
    <button type="button" onClick={() => { book?.preferences(item.id, {...item.meta, today: false}); setItems(current => current.filter(value => value.id !== item.id)) }}>Hide {item.meta.name} from Today</button>
  </li>)}</ul></section>
}
