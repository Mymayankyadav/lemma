import {authOwner,onAccountChange} from '../authBoundary'
import {getDemoProfile,getMode} from '../mode'
import {choice,layoutItem,type Choice,type LayoutItem,type Setting} from './moneyChoices'
import type {MoneyLayoutPort} from './moneyPlacement'

/** L98's built-in layout accepts built-in IDs only. Store the presentation of
 * added views separately. Never persist the question, target, account or goal. */
type LocalSelection={targetMinor?:number;accountId?:string;itemId?:string}
type Store=Pick<Storage,'getItem'|'setItem'>
type State={revision:number;items:readonly LayoutItem[]}
const changes=new EventTarget()
const temporary=new Map<string,Map<string,LocalSelection>>()
onAccountChange(()=>{temporary.clear();changes.dispatchEvent(new Event('change'))})
const key=(owner:string)=>'lemma.money.views.v1.'+encodeURIComponent(owner)
export const viewOwner=()=>getMode()==='demo'?'demo:'+getDemoProfile():authOwner()
export function watchViews(notify:()=>void){
  changes.addEventListener('change',notify)
  window.addEventListener('storage',notify)
  return ()=>{changes.removeEventListener('change',notify);window.removeEventListener('storage',notify)}
}

export function deviceViews(owner:string,device:Store=localStorage){
  const name=key(owner)
  const raw=device.getItem(name)
  const data:State=raw===null?{revision:0,items:[]}:JSON.parse(raw)
  if(!data||!Number.isSafeInteger(data.revision)||data.revision<0||!Array.isArray(data.items)||
    data.items.length>10||new Set(data.items.map(v=>v.template)).size!==data.items.length)throw Error('Check saved views.')
  const items=data.items.map(item=>{
    const ref=item.package
    if(ref&&(!/^[A-Za-z0-9_.-]{1,128}$/.test(ref.id)||!/^[a-f0-9]{64}$/.test(ref.digest)||
      !Number.isSafeInteger(ref.revision)||ref.revision<1))throw Error('Check version.')
    const value={...choice(item.template),package:ref}
    const decoded=layoutItem(value,item)
    if(JSON.stringify(item)!==JSON.stringify(decoded))throw Error('Check settings.')
    return decoded
  })
  const active=()=>device.getItem(name)===raw
  const selections=temporary.get(name)??new Map<string,LocalSelection>()
  const extras=(item:LayoutItem)=>selections.get(JSON.stringify(item))??{}
  function save(next:LayoutItem[],keep:Map<string,LocalSelection>){
    if(!active())throw Error('Layout changed.')
    const updated=JSON.stringify({revision:data.revision+1,items:next})
    device.setItem(name,updated)
    temporary.set(name,keep)
    changes.dispatchEvent(new Event('change'))
    return updated
  }
  function port(current:()=>boolean,signal:AbortSignal,visible:()=>boolean,selection:LocalSelection):MoneyLayoutPort {
    return {
      current,signal,visible,
      canChoose:(value:Choice,settings:Setting)=>active()&&
        (settings.account!=='selected'||!!selection.accountId)&&
        (settings.goal!=='selected'||!!selection.itemId)&&
        (value.id!=='left'||!!selection.targetMinor||!!value.package),
      previous:id=>items.find(v=>v.template===id),
      async commit(item,expected){
        if(!current()||signal.aborted||!visible()||items.find(v=>v.template===item.template)!==expected)throw Error('Layout changed.')
        const next=expected?items.map(v=>v===expected?item:v):[...items,item]
        const keep=new Map(selections)
        if(expected)keep.delete(JSON.stringify(expected))
        keep.set(JSON.stringify(item),{...selection})
        const written=save(next,keep)
        const same=()=>device.getItem(name)===written
        return {current:same,async undo(){
          if(!same()||!current()||signal.aborted)throw Error('Layout changed.')
          device.setItem(name,JSON.stringify({revision:data.revision+2,items}))
          temporary.set(name,selections)
          changes.dispatchEvent(new Event('change'))
        }}
      },
    }
  }
  function remove(item:LayoutItem){
    if(!items.includes(item))throw Error('Layout changed.')
    const keep=new Map(selections)
    keep.delete(JSON.stringify(item))
    save(items.filter(v=>v!==item),keep)
  }
  return {items,revision:data.revision,active,extras,port,remove}
}
