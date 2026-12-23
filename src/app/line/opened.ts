import {authOwner,onAccountChange} from '../../data/authBoundary'
import {getDemoProfile,getMode} from '../../data/mode'
import {suggestFromOpened} from '../../features/search/history'
import {lineOn} from '../../ui/line/flag'

export type Opened=Readonly<Record<string,number>>
const prefix='lemma.ways.opened.v1.'
const owner=()=>getMode()==='demo'?'demo:'+getDemoProfile():authOwner()
const limit=40

/** Remember an address, never the text that got us there, a search query or a fragment. */
function addressOf(raw:string){
  if(raw.length>2048||/[\u0000-\u001f\u007f\\]/.test(raw))return
  if(/^web:(pages|stars|reading|history|downloads)$/.test(raw))return raw
  if(!/^\/(?!\/)/.test(raw))return
  const url=new URL(raw,'https://lemma.invalid')
  const path=url.pathname.replace(/\/+$/,'')||'/'
  const parameters=new URLSearchParams()
  for(const key of ['tab','view','section','exam']){
    const value=url.searchParams.get(key)
    if(value&&/^[a-z0-9_-]{1,80}$/i.test(value))parameters.set(key,value)
  }
  return path+(parameters.size?'?'+parameters.toString():'')
}

function entries(key:string):[string,number][]{
  try{
    const data:unknown=JSON.parse(localStorage.getItem(key)??'{}')
    if(!data||typeof data!=='object'||Array.isArray(data))return []
    return Object.entries(data).filter((entry):entry is [string,number]=>{
      const [address,at]=entry
      return typeof at==='number'&&Number.isSafeInteger(at)&&at>0&&addressOf(address)===address
    }).sort((a,b)=>b[1]-a[1]).slice(0,limit)
  }catch{return []}
}

export function readOpened():Opened{
  const id=owner()
  return id&&lineOn()&&suggestFromOpened()?Object.fromEntries(entries(prefix+id)):{}
}

export function rememberOpened(address:string,at=Date.now()){
  const id=owner()
  if(!id||!lineOn()||!Number.isSafeInteger(at)||at<=0)return
  const target=addressOf(address)
  if(!target)return
  const key=prefix+id
  const recent=entries(key).filter(([to])=>to!==target)
  recent.push([target,at])
  recent.sort((a,b)=>b[1]-a[1])
  try{localStorage.setItem(key,JSON.stringify(Object.fromEntries(recent.slice(0,limit))))}
  catch{/* Navigation still works without device storage. */}
}

export function clearOpened(id=owner()){
  if(!id)return
  try{localStorage.removeItem(prefix+id)}catch{/* No other account reads this key. */}
}

let previous=authOwner()
onAccountChange(user=>{
  if(previous&&previous!==user?.id)clearOpened(previous)
  previous=user?.id??null
})
