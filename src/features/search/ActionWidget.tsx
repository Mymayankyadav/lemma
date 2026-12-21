import {useEffect, useRef, useState, useSyncExternalStore} from 'react'
import {subscribeSurfaceBeta} from '../../app/surfaceBetaPreference'
import {authGeneration, authOwner, onAccountChange} from '../../data/authBoundary'
import {getMode} from '../../data/mode'
import {subscribeDeviceSession} from '../../data/deviceSession'
import {revokeWidget, widgetVersions, type Version} from '../../data/widgets'
import {measureRequest,readWidgetMeasures} from '../../data/widgets/measures'
import {openStudyResult, searchEnabled, searchRef, supportsSearch} from '../../data/widgets/searchPlacement'
import {studyDay} from '../../lib/calendar'
import {Button} from '../../ui/v7/components'
import {SearchSlot} from '../widgets/SearchSlot'
import {WidgetProposals} from '../widgets/WidgetProposals'
import {amountsRevealed, useAmountsRevealed} from '../money/amountReveal'
import type {NavigateLocal} from './ActionCard'
import type {MoneySnapshot} from '../../data/money/contract'
import {MoneyWidgetChoices} from '../money/workspace/MoneyWidgetChoices'

type Topic='study.week'|'money.expense'
type Props={topic:Topic;masked:boolean;navigate:NavigateLocal}
type Result=NonNullable<Awaited<ReturnType<typeof openStudyResult>>>|Awaited<ReturnType<typeof readWidgetMeasures>>

/** Only these local intents select a host. Neither the widget nor the grant
 * broker receives the query or search history. */
export function widgetTopic(query:string,scope:string,privateMoney:boolean):Topic|null {
  const words=query.toLowerCase().trim().replace(/[?.!]+$/,'').replace(/\s+/g,' ')
  if (!privateMoney && ['all','study','lemma'].includes(scope) &&
    /^(?:how much (?:time )?(?:did i study|have i studied)|study time|time studied)(?: this week)?(?: by subject)?$/.test(words))
    return 'study.week'
  if (['all','money','life'].includes(scope) && /^(?:money )?(?:expense|spending) widget$/.test(words)) return 'money.expense'
  return null
}

export function ActionWidget(props:Props) {
  const enabled=useSyncExternalStore(subscribeSurfaceBeta,searchEnabled,()=>false)
  const generation=useSyncExternalStore(onAccountChange,authGeneration,authGeneration)
  const study=props.topic==='study.week'
  const revealed=useAmountsRevealed()
  const masked=props.masked || (!study && !revealed)
  const open=()=>props.navigate(study?'/insights?range=7':'/money/spend',study?'Study time':'Spending')
  const available=enabled && getMode()==='live' && !!authOwner()
  return <div className="bar-action-card v7-card">
    <Button onClick={open}>{study?'Open study time':'Open spending'}</Button>
    {available && <OwnerResult key={generation+'-'+String(masked)} {...props} masked={masked} open={open}/>}
  </div>
}

function OwnerResult({topic,masked,open}:Props & {open:()=>void}) {
  const [review,showReview]=useState(false)
  const [revision,reload]=useState(0)
  const [error,fail]=useState(false)
  const [selected,pick]=useState<Version>()
  const [ready,show]=useState<Result>()
  const [busy,wait]=useState(false)
  const active=useRef<AbortController|null>(null)
  const loading=useRef(false)
  const study=topic==='study.week'
  const blocked=!study && masked
  const placement={placement:'search.result',slot:topic} as const
  const reset=()=>{
    active.current?.abort()
    loading.current=false
    show(undefined)
    pick(undefined)
    wait(false)
    fail(false)
    reload(n=>n+1)
  }
  useEffect(()=>{
    if (blocked) return
    const life=new AbortController()
    active.current=life
    let timer:ReturnType<typeof setInterval>|undefined
    const close=()=>life.abort()
    const off=subscribeDeviceSession(close)
    document.addEventListener('visibilitychange',close,{signal:life.signal})
    window.addEventListener('pagehide',close,{signal:life.signal})
    life.signal.addEventListener('abort',()=>{
      clearInterval(timer)
      off()
      if (active.current===life) {show(undefined);pick(undefined);wait(false);loading.current=false}
    },{once:true})
    async function load() {
      const versions=await widgetVersions()
      if (life.signal.aborted) return
      const v=versions.find(candidate=>searchRef(candidate,topic) && supportsSearch(candidate.artifact,topic))
      if (!v) return
      pick(v)
      if (!study) return
      const result=await openStudyResult(v,life.signal)
      if (!result || life.signal.aborted || result.pin.grant.revoked.aborted) {result?.pin.dispose();return}
      result.pin.grant.revoked.addEventListener('abort',close,{once:true,signal:life.signal})
      show(result)
      timer=setInterval(()=>void result.pin.revalidate(),15000)
    }
    void load().catch(()=>{if(!life.signal.aborted)fail(true)})
    return ()=>{active.current=null;close()}
  },[topic,study,revision,blocked])
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone
  const request=!study && selected ? measureRequest(selected,placement,studyDay(Date.now(),zone,0),zone):null
  async function readMoney() {
    const life=active.current
    if (!life || life.signal.aborted || loading.current || !request || !selected || blocked) return
    loading.current=true
    wait(true)
    try {
      const result=await readWidgetMeasures(selected,placement,request,{
        current:()=>searchEnabled() && active.current===life && !life.signal.aborted,
        moneyVisible:()=>!masked && amountsRevealed(),signal:life.signal,
      })
      if (life.signal.aborted || result.pin.grant.revoked.aborted) {result.close();return}
      result.pin.grant.revoked.addEventListener('abort',()=>life.abort(),{once:true,signal:life.signal})
      const timer=setInterval(()=>void result.pin.revalidate(),15000)
      life.signal.addEventListener('abort',()=>clearInterval(timer),{once:true})
      show(result)
    } catch {if(!life.signal.aborted)fail(true)}
    finally {if(active.current===life){loading.current=false;wait(false)}}
  }
  if (blocked) return <p role="status">Amount hidden</p>
  return <>
    {ready && selected && <SearchSlot {...placement} view={ready.pin.view} grant={ready.pin.grant} data={ready.data}
      masked={blocked} open={open} retry={reset}
      stamps={'moneyStamps' in ready?ready.moneyStamps:undefined}
      inspect={study?['Study minutes by day and subject for this week']:selected.artifact.inputs.map(i=>i.source+' · '+i.unit)}
      remove={async()=>{
        active.current?.abort()
        try {await revokeWidget(selected,placement)}
        catch {fail(true)}
      }}/>}
    {request && !ready && !error && <>
      <p>Read spending from {request.start} to {request.last} for this search result.</p>
      <Button loading={busy} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}}
        onClick={()=>void readMoney()}>Allow reading for one minute</Button>
    </>}
    {error && <p role="status">Unknown <Button onClick={reset}>Try again</Button></p>}
    <Button aria-expanded={review} onClick={()=>showReview(!review)}>{review?'Close view review':'Review views'}</Button>
    {review && <WidgetProposals {...placement} canReview={pkg=>searchEnabled()&&supportsSearch(pkg,topic)}
      onChange={()=>{showReview(false);reset()}}/>}
  </>
}

export function MoneyViewResult(props:{initialQuery:string;snapshot?:MoneySnapshot;masked:boolean}){
  const enabled=useSyncExternalStore(subscribeSurfaceBeta,searchEnabled,()=>false)
  if(!enabled)return null
  return <MoneyWidgetChoices entry="search" {...props}/>
}
