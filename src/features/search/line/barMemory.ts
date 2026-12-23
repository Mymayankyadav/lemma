import {moneyQuestion} from '../../../actions/questions'
import {readAmount} from '../../../actions/words'
import {barMemoryStore as device,type WrittenLine} from '../../../data/line/lines'
import {looksLikeBrowserSearchSecret} from '../../../platform/browser'
import {recentSession} from '../../../ui/v7/recentScope'
import {parseSearchIntent} from '../intent'
import {canRememberSearchRow,forgetOpened,pinAnswer,pinnedAnswers,readSearchHistory,SEARCH_HISTORY_CHANGED,
  togglePinnedSearchRow,type BarResult,type BarScope} from '../history'
import type {SearchRow} from '../types'
import type {MemoryItem} from './Remembers'

const details={answer:'Answer',nothing:'Found nothing',web:'Searched the web',note:'A note',page:'Page'} as const
export type BarMemory=MemoryItem&{pin?:'answer'|'row';row?:SearchRow}
const changed=()=>window.dispatchEvent(new Event(SEARCH_HISTORY_CHANGED))
function current(session:string){
  if(session!==recentSession())throw Error('Reopen the bar.')
}
function safe(text:string){
  return !!text&&text.length<=300&&!looksLikeBrowserSearchSecret(text)&&!parseSearchIntent(text).privateMoney&&
    !moneyQuestion(text)&&!readAmount(text)&&
    !/\b(?:has|mein|se|ko)\s+(?:₹\s*|rs\.?\s*|inr\s*)?\p{Nd}/iu.test(text)
}
function same(a:WrittenLine,b:WrittenLine){return a.id===b.id||a.text.toLowerCase()===b.text.toLowerCase()}

export async function rememberResult(text:string,result:BarResult,scope:BarScope){
  const title=text.trim()
  if(scope.private||scope.money||scope.session!==recentSession()||!safe(title)||!Object.hasOwn(details,result))return
  const next={id:crypto.randomUUID(),text:title,page:result,at:Date.now(),parts:[]}
  await device.update(rows=>[next,...rows.filter(row=>!same(row,next))].slice(0,20))
  if(scope.session===recentSession())changed()
}
export async function rememberOpened(row:SearchRow,session:string){
  if(session!==recentSession()||!canRememberSearchRow(row)||!safe(row.title))return
  const next={id:'page:'+row.id,text:row.title,page:'page',at:Date.now(),parts:[]}
  await device.update(rows=>[next,...rows.filter(item=>item.id!==next.id)].slice(0,20))
  if(session===recentSession())changed()
}
export async function clearBarMemory(session:string){
  current(session)
  await device.update(()=>[])
  if(session===recentSession())changed()
}
export async function barMemories(session:string){
  current(session)
  const rows=await device.read().catch(()=>[])
  current(session)
  const history=readSearchHistory(session)
  const pins:BarMemory[]=[
    ...pinnedAnswers(session).filter(item=>safe(item.query)).map(item=>({
      id:'question:'+item.query,title:item.query,detail:details.answer,pin:'answer' as const,
    })),
    ...history.pins.filter(row=>safe(row.title)).map(row=>({
      id:'pin:'+row.id,title:row.title,detail:details.page,pin:'row' as const,row,
    })),
  ]
  const recent:BarMemory[]=rows.filter(row=>safe(row.text)&&Object.hasOwn(details,row.page)).map(row=>({
    id:row.id,title:row.text,detail:details[row.page as keyof typeof details],
    row:row.page==='page'?history.recents.find(item=>'page:'+item.id===row.id):undefined,
  }))
  for(const row of history.recents){
    if(!safe(row.title)||recent.some(item=>item.id==='page:'+row.id))continue
    recent.push({id:'page:'+row.id,title:row.title,detail:details.page,row})
  }
  return {pins,recent:recent.slice(0,20)}
}

export async function forgetMemory(item:BarMemory,session:string){
  current(session)
  if(item.pin==='answer'){
    if(!pinAnswer(item.title,false,session))throw Error('Could not remove this pin.')
    return async()=>{current(session);pinAnswer(item.title,true,session)}
  }
  if(item.pin==='row'&&item.row){
    const row=item.row
    if(!readSearchHistory(session).pins.some(entry=>entry.id===row.id))throw Error('The pin has changed.')
    togglePinnedSearchRow(row,session)
    if(readSearchHistory(session).pins.some(entry=>entry.id===row.id))throw Error('Could not remove this pin.')
    return async()=>{
      current(session)
      if(!readSearchHistory(session).pins.some(entry=>entry.id===row.id))togglePinnedSearchRow(row,session)
    }
  }
  let removed:WrittenLine|undefined
  await device.update(rows=>{
    removed=rows.find(row=>row.id===item.id)
    return rows.filter(row=>row.id!==item.id)
  })
  current(session)
  const restore=item.id.startsWith('page:')?forgetOpened([item.id.slice(5)],session):undefined
  changed()
  return async()=>{
    current(session)
    const prior=removed
    if(prior)await device.update(rows=>rows.some(row=>same(row,prior))?rows:[prior,...rows].sort((a,b)=>b.at-a.at).slice(0,20))
    current(session)
    restore?.()
    changed()
  }
}
export async function forgetSince(range:'hour'|'all',session:string,now=Date.now()){
  current(session)
  const pages:string[]=[]
  await device.update(rows=>rows.filter(row=>{
    if(range==='hour'&&row.at<now-3600000)return true
    if(row.page==='page')pages.push(row.id.slice(5))
    return false
  }))
  current(session)
  forgetOpened(range==='all'?'all':pages,session)
  changed()
}
