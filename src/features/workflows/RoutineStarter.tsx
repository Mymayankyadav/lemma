import {useState} from 'react'
import {validDayKey} from '../calendar/model'
import {blankPlan, resource} from './outline'
import {Button} from '../../ui/line'
import type {PlanRevision} from '../../contracts'

const days=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday']
export function prefillRoutine(search:string) {
  const params=new URLSearchParams(search)
  if (params.get('new')!=='1' && params.get('new')!=='routine') return
  const name=params.get('name')?.trim(), site=params.get('site')?.trim(), raw=params.get('day')?.trim()
  if (!name || !site || !raw || name.length>64 || site.length>2048) return
  const dayName=raw.toLowerCase()
  const day=validDayKey(raw)?new Date(raw+'T12:00:00Z').getUTCDay()||7:
    /^[1-7]$/.test(raw)?Number(raw):days.findIndex(d=>d.toLowerCase()===dayName)+1
  if (!day) return
  try {
    const url=new URL(site.includes('://')?site:'https://'+site)
    if (!['http:','https:'].includes(url.protocol)||url.password||url.username) return
    return {name,site:url.origin,day}
  } catch {return}
}

export function RoutineStarter({value,save,cancel}:{value:NonNullable<ReturnType<typeof prefillRoutine>>;
  save:(plan:PlanRevision)=>void;cancel:()=>void}) {
  const [form,change]=useState(value),[error,say]=useState('')
  return <form className="wf-form" onSubmit={event=>{
    event.preventDefault()
    const checked=prefillRoutine(new URLSearchParams({new:'1',name:form.name,site:form.site,day:String(form.day)}).toString())
    if (!checked) return say('Enter a name and a public site.')
    const id=checked.name.replaceAll(' ','_')
    const host=new URL(checked.site).hostname
    if (!/^[a-zA-Z][\w.-]{0,63}$/.test(id) || !/^[a-zA-Z][\w.-]{0,57}$/.test(host))
      return say('Use a name and a site starting with a letter, up to 58 characters.')
    // Resource aliases are labels. Actual tab access still requires a grant.
    const plan=blankPlan(id)
    save({...plan,resources:[resource(host,'tab')],trigger:{kind:'calendar',weekdays:[form.day],
      zone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC',minute_of_day:540,latest_minute:555,active:'skip',missed:'skip'}})
  }}>
    <h2>Make it a routine</h2>
    <label>Name<input value={form.name} maxLength={64} required onChange={e=>change({...form,name:e.target.value})}/></label>
    <label>Site<input value={form.site} required onChange={e=>change({...form,site:e.target.value})}/></label>
    <label>Day<select value={form.day} onChange={e=>change({...form,day:Number(e.target.value)})}>
      {days.map((day,i)=><option key={day} value={i+1}>{day}</option>)}
    </select></label>
    <p>This saves a draft on this device. You press Start on your phone.</p>
    {error && <p role="alert">{error}</p>}
    <button className="ln-button ln-button-primary" type="submit">Save draft</button>
    <Button kind="quiet" onClick={cancel}>Cancel</Button>
  </form>
}
