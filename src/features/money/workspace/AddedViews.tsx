import {useEffect,useRef,useState,useSyncExternalStore} from 'react'
import {subscribeSurfaceBeta} from '../../../app/surfaceBetaPreference'
import {authGeneration,authOwner,onAccountChange} from '../../../data/authBoundary'
import {subscribeDeviceSession} from '../../../data/deviceSession'
import type {MoneySnapshot} from '../../../data/money/contract'
import {revokeWidget} from '../../../data/widgets'
import {amount,choice,proposalEnabled,type LayoutItem} from '../../../data/widgets/moneyChoices'
import {deviceViews,viewOwner,watchViews} from '../../../data/widgets/moneyLayout'
import {readMoneyChoice,type ScopedReading} from '../../../data/widgets/moneyPlacement'
import {selectedSources,type Commitments} from '../../../data/widgets/moneySources'
import {packageDigest} from '../../../data/widgets/package'
import {Button} from '../../../ui/v7/components'
import {SharedView} from '../../widgets/SharedView'
import {moneyViewDate} from '../format'
import {MoneyWidgetChoices} from './MoneyWidgetChoices'

type Props={owner:string|null;snapshot:MoneySnapshot;masked:boolean;commitments:Commitments}
type Views=ReturnType<typeof deviceViews>
export function AddedViews(props:Props){
  const enabled=useSyncExternalStore(subscribeSurfaceBeta,proposalEnabled,()=>false)
  const generation=useSyncExternalStore(onAccountChange,authGeneration,authGeneration)
  const [,reload]=useState(0)
  useEffect(()=>watchViews(()=>reload(n=>n+1)),[])
  const {owner,snapshot,masked}=props
  if(!owner||owner!==viewOwner())return null
  let views:Views
  try{views=deviceViews(owner)}catch{return <p>Check saved views.</p>}
  if(!views.items.length)return null
  return <section aria-label="Added views" className="mw-grid">
    {views.items.map(item=><Added key={JSON.stringify([owner,generation,masked,enabled,item.template,snapshot.watermark])}
      {...props} owner={owner} item={item} views={views} enabled={enabled}/>)}
  </section>
}
function Added({owner,snapshot,masked,commitments,item,views,enabled}:Props&{
  owner:string;item:LayoutItem;views:Views;enabled:boolean
}){
  const [edit,editing]=useState(false)
  const [value,display]=useState<ScopedReading>()
  const [message,say]=useState('')
  const [busy,wait]=useState(false)
  const active=useRef<AbortController|null>(null)
  const template=choice(item.template),extra=views.extras(item)
  const complete=(item.template!=='left'||!!extra.targetMinor||!!item.package)&&
    (item.goal!=='selected'||!!extra.itemId)&&(item.account!=='selected'||!!extra.accountId)
  useEffect(()=>()=>{
    active.current?.abort()
    active.current=null
  },[views.revision])
  function close(){
    active.current?.abort()
    active.current=null
    display(undefined)
    wait(false)
  }
  async function remove(){
    close()
    try{
      if(owner!==viewOwner()||!views.active())throw Error()
      if(item.package)await revokeWidget(item.package,item.placement)
      if(owner===viewOwner())views.remove(item)
    }catch{say('Could not remove this view. Try again.')}
  }
  async function read(){
    if(active.current||masked||!enabled||!complete)return
    const life=new AbortController()
    active.current=life
    const current=()=>!life.signal.aborted&&owner===authOwner()&&views.active()&&proposalEnabled()&&
      document.visibilityState==='visible'
    const clear=()=>{if(active.current===life){display(undefined);wait(false);active.current=null}}
    const stop=()=>life.abort()
    const off=subscribeDeviceSession(stop)
    life.signal.addEventListener('abort',()=>{off();clear()},{once:true})
    document.addEventListener('visibilitychange',stop,{signal:life.signal})
    window.addEventListener('pagehide',stop,{signal:life.signal})
    wait(true);say('')
    try{
      const zone=snapshot.settings.timeZone,today=moneyViewDate(snapshot)
      const binding=item.package?.digest??await packageDigest(JSON.stringify([item,crypto.randomUUID()]))
      if(!current())throw Error()
      const sources=selectedSources({owner,binding,snapshot,today,zone,commitments,hidden:masked,locked:false},extra,current)
      const next=await readMoneyChoice(item,zone,{sources,signal:life.signal,current,
        moneyVisible:()=>!masked&&current(),unmount:stop},binding)
      if(!current()||!next)throw Error()
      if(next.kind==='package'){
        if(next.result.pin.grant.revoked.aborted){next.result.close();throw Error()}
        next.result.pin.grant.revoked.addEventListener('abort',stop,{once:true,signal:life.signal})
      }
      if(next.kind==='native'&&next.reading.coverage!=='complete'){
        say(next.reading.text);stop();return
      }
      display(next);wait(false)
    }catch{
      if(!life.signal.aborted)say('Access removed or inputs unavailable. Check the source.')
      stop()
    }
  }
  if(edit&&enabled&&!masked)return <MoneyWidgetChoices entry="money" edit={item} previousSelection={extra} snapshot={snapshot}
    masked={masked} done={()=>editing(false)}/>
  return <article className="mw-choices v7-card" data-size={item.size}>
    <h3>{item.package?'Workspace view':item.template==='spending'&&item.days===7?'Spending in the last seven days':template.title}</h3>
    {enabled&&!masked?<><p>{template.source} · {item.package?'Version '+item.package.revision:template.calculation}</p>
      {!complete&&<p>Choose this session’s settings in Edit widget.</p>}
      {value?.kind==='native'&&value.reading.coverage==='complete'&&<>
        {item.template==='left'&&extra.targetMinor&&<strong>{amount(extra.targetMinor-value.reading.value)}{value.reading.value<=extra.targetMinor?' left':''}</strong>}
        <p>{value.reading.text}</p>
      </>}
      {value?.kind==='package'&&<SharedView {...item.placement} view={value.result.pin.view}
        grant={value.result.pin.grant} data={value.result.data} remove={()=>{void remove()}}/>}
      {value?<Button onClick={close}>Stop</Button>:snapshot.mode==='live'?
        <Button loading={busy} disabled={!complete} onClick={read}>Read for one minute</Button>:
        <p>Sign in to read your totals.</p>}
      <Button onClick={()=>{close();editing(true)}}>Edit widget</Button>
    </>:<span>{masked?'Amount hidden':'Access removed'}</span>}
    {message&&<p role="status">{message}</p>}
    <Button onClick={remove}>Remove widget</Button>
  </article>
}
