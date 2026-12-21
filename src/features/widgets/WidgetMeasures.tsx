import {useLayoutEffect, useRef, useState} from 'react'
import {isFlagOn} from '../../flags'
import {studyDay} from '../../lib/calendar'
import type {Version, WidgetSlot} from '../../data/widgets'
import {measureRequest, readWidgetMeasures} from '../../data/widgets/measures'
import {amountsRevealed, useAmountsRevealed} from '../money/amountReveal'
import {useMoneyLocked} from '../money/appLock'
import {SharedView} from './SharedView'

type Props = {version:Version; slot:WidgetSlot; authorized:()=>boolean; revoke:()=>void}
type Reading = Awaited<ReturnType<typeof readWidgetMeasures>>

/** The host opens this panel for one pinned digest. Review and fixture
 * rendering never invoke the live broker. */
export default function WidgetMeasures({version,slot,authorized,revoke}:Props) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const today = studyDay(Date.now(),zone,0)
  const [last,setLast] = useState(today)
  const request = measureRequest(version,slot,last,zone)
  const [message,say] = useState('')
  const [busy,wait] = useState(false)
  const [reading,show] = useState<Reading>()
  const active = useRef<AbortController | null>(null)
  const locked = useMoneyLocked(), revealed = useAmountsRevealed()
  const moneyVisible = () => !locked && revealed && amountsRevealed()
  const masked = request?.money && !moneyVisible()
  const enabled = isFlagOn('habitGoals') && (slot.placement!=='run' || isFlagOn('workflows')) && authorized()
  function release() {
    const previous = active.current
    active.current = null
    previous?.abort()
  }
  function clear() {
    release()
    show(undefined)
    wait(false)
  }
  useLayoutEffect(()=>release,[])
  useLayoutEffect(()=>{
    if (!enabled || masked) clear()
  },[enabled,masked])
  async function read() {
    if (active.current || !request || masked || !enabled) return
    const handle = new AbortController()
    active.current = handle
    say('')
    wait(true)
    try {
      const result = await readWidgetMeasures(version,slot,request,{
        current:()=>active.current===handle && authorized(),moneyVisible,signal:handle.signal,
      })
      if (handle.signal.aborted || result.pin.grant.revoked.aborted) {
        result.close()
        if (active.current===handle) clear()
        return
      }
      result.pin.grant.revoked.addEventListener('abort',()=>{
        if (active.current===handle) { clear(); say('Measure result cleared.') }
      },{once:true,signal:handle.signal})
      const refresh = setInterval(()=>{ void result.pin.revalidate().then(ok=>{if (!ok) result.close()}) },15_000)
      handle.signal.addEventListener('abort',()=>clearInterval(refresh),{once:true})
      show(result)
    } catch (error) {
      if (active.current===handle) {
        const message = error instanceof Error && ['Values hidden.','Measure access denied.','Scope changed.'].includes(error.message)
          ? error.message : 'A complete reading is unavailable.'
        clear()
        say(message)
      }
    } finally { if (active.current===handle) wait(false) }
  }
  if (!enabled) return <p role="status">Measure access is off for this placement.</p>
  if (masked) return <p role="status">Values hidden. Unlock Money and reveal amounts before continuing.</p>
  return <section aria-label="Measure access">
    <label>Last day to include <input type="date" max={today} value={last} disabled={busy || !!reading}
      onChange={event=>{setLast(event.target.value);say('')}}/></label>
    {!request ? <p role="status">This date or source is unavailable for the selected placement.</p> : <>
      <p>{request.start} through {request.last} · {request.zone} · {slot.placement} · {slot.slot}</p>
      <ul>{request.sources.map(({alias,series,scopes})=><li key={alias}>{alias} · {scopes[0].measure_id}
        {' '}· {series ? scopes.length+' daily totals' : 'one total for the period'} · {scopes[0].unit}</li>)}</ul>
      <p>Read once for this version. The result clears after one minute or when you leave this view.</p>
      {request.share && <p>Choose a site on this device and confirm Share separately. Only the total is used.</p>}
      {!reading && !busy && <button type="button" onClick={()=>void read()}>
        {request.share ? 'Choose site and review Share' : 'Allow these measures once'}</button>}
      {(busy || reading) && <button type="button" onClick={()=>{clear();say('Measure result cleared.')}}>
        Stop measure access</button>}
      <p role="status">{busy ? 'Checking measure permissions…' : message}</p>
      {reading && <SharedView placement={slot.placement} slot={slot.slot} view={reading.pin.view}
        grant={reading.pin.grant} data={reading.data} remove={()=>{clear();revoke()}}/>}
    </>}
  </section>
}
