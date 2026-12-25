import {useRef, useState} from 'react'
import type {MoneyMeasureStamp} from '../../contracts'
import {studyWeek} from '../../widgets/view/studyWeek'
import {display} from '../../widgets/view/format'
import type {Projection} from '../../widgets/view/layout'
import {Button} from '../../ui/v7/components'
import {moneyText} from '../money/format'
import {access, approved, useAccess, type ViewGrant, type ViewPackage} from './access'
import {SharedView} from './SharedView'

export type SearchSlotProps={
  view:ViewPackage
  grant:ViewGrant
  data:Projection|'unknown'
  slot:string
  masked?:boolean
  stamps?:readonly MoneyMeasureStamp[]
  inspect?:readonly string[]
  open:()=>void
  remove:()=>void|Promise<void>
  retry?:()=>void
}

function summary(data:Projection) {
  if (!data.labels.length || !data.series.length) return 'Unknown'
  const main=data.series[0],i=data.labels.length-1,value=main.values[i]
  const result=main.unit==='minor_inr' && typeof value==='number'?moneyText(value):display(main,i)
  return main.label+' · '+result
}

/** No query, navigation, dispatch or source API enters the renderer. */
export function SearchSlot({grant,view,data,slot,masked,stamps,inspect,open,remove,retry}:SearchSlotProps) {
  const target={placement:'search.result',slot} as const
  const state=useAccess(target,grant,view)
  const [detail,select]=useState('')
  const [inspecting,show]=useState(false)
  const [removed,hide]=useState(false)
  const pending=useRef(false)
  if (removed || state==='hidden' || (data!=='unknown' && !approved(data,grant))) return null
  if (masked) return <p role="status">Amount hidden</p>
  const study=slot==='study.week'
  if (slot.startsWith('money.') && (!stamps?.length || stamps.some(s=>s.measure_id!==slot ||
      s.coverage!=='complete' || !Number.isFinite(Date.parse(s.as_of))))) return <p role="status">Check inputs</p>
  const oldest=stamps?.length?stamps.map(s=>s.as_of).sort()[0]:undefined
  const exclusions=[...new Set(stamps?.flatMap(s=>s.exclusions)??[])].map(code=>code.replaceAll('_',' '))
  const week=study && data!=='unknown'?studyWeek(data):null
  const title=week?.summary??(study||data==='unknown'?'Unknown':summary(data))
  const enabled=()=>access(target,grant,view)!=='hidden' && !pending.current
  return <section className="search-widget-host" aria-label={title}>
    <h2>{title}</h2>
    {oldest && <p>As of <time dateTime={oldest}>{new Date(oldest).toLocaleString()}</time>
      {exclusions.length>0 && ' · Excludes '+exclusions.join(', ')}</p>}
    {week?.legend && <p>{week.legend}</p>}
    {week && week.recorded>0 && week.recorded<7 && <p>{week.recorded} of 7 days recorded</p>}
    {title==='Unknown'?<Button onClick={()=>{if(enabled())retry?.()}}>Try again</Button>:
      data!=='unknown' && <SharedView {...target} view={view} grant={grant} data={data}
        inspect={i=>{if(enabled())select(data.labels[i]+' · '+data.series.map(s=>display(s,i)).join(' · '))}}
        remove={()=>undefined}/>}
    {detail && <p role="status">{detail}</p>}
    <div className="widget-controls">
      <Button onClick={()=>{if(enabled())open()}}>Open</Button>
      <Button aria-expanded={inspecting} onClick={()=>{if(enabled())show(!inspecting)}}>Inspect</Button>
      <Button onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}} onClick={()=>{
        if (!enabled()) return
        pending.current=true
        hide(true)
        void remove()
      }}>Remove</Button>
    </div>
    {inspecting && <aside aria-label="View permissions">
      <p>Search results · v{view.revision} · {grant.period}</p>
      <ul>{(inspect??grant.fields.map(f=>f.field+' ('+f.unit+')')).map((field,i)=><li key={i}>{field}</li>)}</ul>
      <p>Access ends {new Date(grant.expiresAt).toISOString()}</p>
      <details><summary>How calculated</summary><pre>{view.calculation}</pre></details>
    </aside>}
  </section>
}
