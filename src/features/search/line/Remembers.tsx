import {useEffect,useState,useSyncExternalStore} from 'react'
import {useNavigate} from 'react-router'
import {openBar} from '../../../app/line/barText'
import {done} from '../../../app/line/doneCard'
import {browserAvailable,openBrowser} from '../../../platform/browser'
import {recentSession,subscribeRecentSession} from '../../../ui/v7/recentScope'
import {SEARCH_HISTORY_CHANGED,setSuggestFromOpened,suggestFromOpened} from '../history'
import {barMemories,forgetMemory,forgetSince,type BarMemory} from './barMemory'
import {LinePage} from '../../../app/line/Page'
import {Button,Icon,IconButton,PageHead,Row,SectionHead,Sheet} from '../../../ui/line'
import './remembers.css'

export type MemoryItem={id:string;title:string;detail:'Answer'|'Page'|'Found nothing'|'Searched the web'|'A note'}
type Props={
  pins:MemoryItem[];recent:MemoryItem[];suggest:boolean;back:()=>void;change:(next:boolean)=>void
  open:(item:MemoryItem)=>void;forget:(item:MemoryItem)=>void;clear:(range:'hour'|'all')=>void
}
export function Remembers({pins,recent,suggest,back,change,open,forget,clear}:Props){
  const [confirm,setConfirm]=useState(false)
  function rows(items:MemoryItem[],pinned:boolean){
    return items.length?<section>
      <SectionHead>{pinned?'Pinned':'Lately'}</SectionHead>
      {items.map(item=><div className="ln-memory-item" key={item.id}>
        <Row icon={pinned?'pin':'clock'} title={item.title} sub={item.detail} onClick={()=>open(item)}/>
        <IconButton icon="close" label={'Forget: '+item.title} size={24} onClick={()=>forget(item)}/>
      </div>)}
    </section>:null
  }
  return <LinePage label="What the bar remembers" className="ln-remembers" placeholder="Write one line">
    <PageHead title="What the bar remembers" onBack={back}/>
    <div className="ln-memory">
      {rows(pins,true)}
      {rows(recent,false)}
      <button type="button" role="switch" className="ln-switch ln-row" aria-checked={suggest}
        onClick={()=>change(!suggest)}>
        <span className="ln-row-title">Suggest from what I opened</span>
        <span className="ln-switch-track" aria-hidden="true"><span className="ln-switch-knob">
          <Icon name={suggest?'check':'minus'} size={17} stroke={2.6}/>
        </span></span>
      </button>
      <button type="button" className="ln-row ln-memory-fixed" disabled>
        <span className="ln-row-words">
          <span className="ln-row-title">Never keep lines from Private</span>
          <span className="ln-sub">Always so</span>
        </span>
        <Icon name="lock" size={22}/>
      </button>
      <SectionHead>Forget</SectionHead>
      <div className="ln-memory-buttons">
        <Button grow kind="outline" onClick={()=>clear('hour')}>The last hour</Button>
        <Button grow kind="outline" onClick={()=>setConfirm(true)}>Everything</Button>
      </div>
      <Sheet open={confirm} onClose={()=>setConfirm(false)} title="Forget everything the bar remembers?">
        <p>Pins stay until you take them off.</p>
        <div className="ln-memory-buttons">
          <Button grow kind="outline" onClick={()=>setConfirm(false)}>Keep it</Button>
          <Button grow kind="outline" onClick={()=>{setConfirm(false);clear('all')}}>Forget</Button>
        </div>
      </Sheet>
    </div>
  </LinePage>
}

function subscribeSuggestions(update:()=>void){
  window.addEventListener(SEARCH_HISTORY_CHANGED,update)
  window.addEventListener('storage',update)
  return ()=>{
    window.removeEventListener(SEARCH_HISTORY_CHANGED,update)
    window.removeEventListener('storage',update)
  }
}

export default function BarPrivacy(){
  const session=useSyncExternalStore(subscribeRecentSession,recentSession,recentSession)
  const suggest=useSyncExternalStore(subscribeSuggestions,()=>suggestFromOpened(session),()=>true)
  function change(next:boolean){
    if(session!==recentSession())return
    if(!setSuggestFromOpened(next,session))done({title:'Couldn’t keep that setting on this device.',fault:true})
  }
  return <SessionMemory key={session} session={session} suggest={suggest} change={change}/>
}

type Preference=Pick<Props,'suggest'|'change'>
export function MemorySettings(props:Preference){
  const session=useSyncExternalStore(subscribeRecentSession,recentSession)
  return <SessionMemory {...props} key={session} session={session}/>
}

function SessionMemory({session,suggest,change}:Preference&{session:string}){
  const navigate=useNavigate()
  const [items,setItems]=useState<{pins:BarMemory[];recent:BarMemory[]}>({pins:[],recent:[]})
  useEffect(()=>{
    let generation=0
    const load=()=>{
      const started=++generation
      void barMemories(session).then(next=>{
        if(started===generation&&session===recentSession())setItems(next)
      }).catch(()=>{})
    }
    load()
    const release=subscribeSuggestions(load)
    return ()=>{generation++;release()}
  },[session])
  function failure(){
    if(session===recentSession())done({title:'Couldn’t change what the bar remembers.',fault:true})
  }
  function forget(item:BarMemory){
    void forgetMemory(item,session).then(undo=>{
      if(session===recentSession())done({title:item.pin?'Pin removed.':'Forgot one line.',onUndo:()=>void undo().catch(failure)})
    }).catch(failure)
  }
  function clear(range:'hour'|'all'){
    void forgetSince(range,session).then(()=>{
      if(session===recentSession())done({title:range==='hour'?'Forgot the last hour.':'Forgot everything except pins.'})
    }).catch(failure)
  }
  async function open(item:BarMemory){
    if(session!==recentSession())return
    const action=item.row?.action
    if(action?.type==='navigate')return navigate(action.to)
    if(action?.type==='browser'){
      if((!browserAvailable()||await openBrowser(action.url)==='unsupported')&&session===recentSession())
        window.open(action.url,'_blank','noopener,noreferrer')
      return
    }
    openBar(item.title)
  }
  return <Remembers {...items} suggest={suggest} change={change} forget={forget} clear={clear}
    open={item=>void open(item).catch(()=>{if(session===recentSession())done({title:'Couldn’t open this.',fault:true})})}
    back={()=>void navigate('/settings')}/>
}
