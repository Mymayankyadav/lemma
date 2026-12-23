import {useState} from 'react'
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
