import {act} from 'react'
import {createRoot,type Root} from 'react-dom/client'
import {MemoryRouter} from 'react-router'
import {beforeEach,afterEach,it,expect,vi} from 'vitest'
import type {WrittenLine} from '../../../src/data/line/lines'
import {recentSession} from '../../../src/ui/v7/recentScope'
import {registerBar} from '../../../src/app/line/barText'
import {useDoneCard} from '../../../src/app/line/doneCard'
import {barMemories,forgetMemory,forgetSince,rememberOpened} from '../../../src/features/search/line/barMemory'
import BarPrivacy,{MemorySettings} from '../../../src/features/search/line/Remembers'
import {startSearch} from '../../../src/features/search/engine'
import {clearSearchHistory,pinAnswer,readSearchHistory,rememberBarLine,rememberSearchRow,
  setSuggestFromOpened,suggestFromOpened,togglePinnedSearchRow} from '../../../src/features/search/history'
import type {SearchRow} from '../../../src/features/search/types'

const device=vi.hoisted(()=>({
  rows:[] as WrittenLine[],
  async read(){return device.rows},
  async update(change:(before:WrittenLine[])=>WrittenLine[]){return device.rows=change(device.rows)},
}))
vi.mock('../../../src/data/line/lines',()=>({barMemoryStore:device}))
const url='/?demo=first-use&flags=v7Shell,v8Look,v12Look,lineLook'
const page:SearchRow={id:'lift',title:'Lifting properties',group:'Lemma',action:{type:'navigate',to:'/study'},score:1,remember:true}
const question='Free until Sunday'
const scope=()=>({session:recentSession(),private:false,money:false})
let root:Root|undefined
beforeEach(()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  history.replaceState({},'',url)
  localStorage.clear();sessionStorage.clear();device.rows=[]
})
afterEach(()=>{
  act(()=>root?.unmount());root=undefined
  document.body.replaceChildren()
  localStorage.clear();sessionStorage.clear()
  history.replaceState({},'','/')
  vi.restoreAllMocks();vi.unstubAllGlobals()
})

it('keeps only explicit non-private outcomes and no money, local secrets or stale-session lines',async()=>{
  for(const text of ['spent 75 on tea','200 cash','how much on chai this month','Mina owes 450','₹50 for the bus',
    'bank has 22,720','cash mein 50 hai','Arjun se 400 lene hain','Asha ko 150 dene hain','OTP 123456','passcode 89'])
    await rememberBarLine(text,'note',scope())
  await rememberBarLine('private text','web',{...scope(),private:true})
  await rememberBarLine('hidden amount','answer',{...scope(),money:true})
  await rememberBarLine('old owner','note',{...scope(),session:'old'})
  await rememberOpened({...page,group:'Money'},recentSession())
  expect(device.rows).toEqual([])
  await rememberBarLine('kettle under 1500','web',scope())
  await rememberBarLine('comb space','note',scope())
  await rememberBarLine('arjun’s number','nothing',scope())
  await rememberBarLine(question,'answer',scope())
  expect((await barMemories(recentSession())).recent.map(item=>item.detail)).toEqual(['Answer','Found nothing','A note','Searched the web'])
  expect(JSON.stringify(localStorage)).not.toContain('comb space')
})

it('filters a sensitive title or subtitle before either the legacy or the encrypted store receives it',async()=>{
  for(const title of ['bank has 22,720','cash mein 50 hai','Arjun se 400 lene hain','Asha ko 150 dene hain','OTP 123456']){
    rememberSearchRow({...page,title})
    rememberSearchRow({...page,subtitle:title})
    expect(togglePinnedSearchRow({...page,title})).toBe(false)
    expect(JSON.stringify(localStorage)).not.toContain(title)
  }
  expect(readSearchHistory()).toEqual({recents:[],pins:[],openCounts:{}})
  expect(device.rows).toEqual([])
})

it('deduplicates recent lines, caps the list at twenty and does not resurrect a later entry on Undo',async()=>{
  for(let i=0;i<25;i++)await rememberBarLine('Chapter '+i,'note',scope())
  expect(device.rows).toHaveLength(20)
  await rememberBarLine('chapter 11','web',scope())
  const {recent}=await barMemories(recentSession())
  expect(recent).toHaveLength(20)
  expect(recent[0]).toMatchObject({title:'chapter 11',detail:'Searched the web'})
  const undo=await forgetMemory(recent[0],recentSession())
  expect(device.rows).toHaveLength(19)
  await rememberBarLine('Chapter 11','note',scope())
  await undo()
  expect(device.rows).toHaveLength(20)
  expect(device.rows[0]).toMatchObject({text:'Chapter 11',page:'note'})
})

it('forgets an opened page and its ranking count together and restores only to this session',async()=>{
  const session=recentSession()
  rememberSearchRow(page,session)
  await vi.waitFor(()=>expect(device.rows[0]?.id).toBe('page:lift'))
  const {recent}=await barMemories(session)
  expect(recent).toHaveLength(1)
  const undo=await forgetMemory(recent[0],session)
  expect(readSearchHistory()).toMatchObject({recents:[],openCounts:{}})
  expect((await barMemories(session)).recent).toHaveLength(0)
  await undo()
  expect(readSearchHistory().openCounts).toEqual({lift:1})
  expect((await barMemories(session)).recent[0].title).toBe(page.title)
  const stale=await forgetMemory(recent[0],session)
  history.replaceState({},'','/?demo=stress')
  await expect(stale()).rejects.toThrow('Reopen')
  expect(readSearchHistory().recents).toHaveLength(0)
  expect(device.rows).toHaveLength(0)
})

it('keeps both kinds of pin on bulk forget and can remove each one individually with Undo',async()=>{
  const session=recentSession()
  expect(pinAnswer(question,true,session)).toBe(true)
  expect(togglePinnedSearchRow(page,session)).toBe(true)
  await rememberBarLine('older','note',scope())
  device.rows[0].at=Date.now()-3600001
  await rememberBarLine('recent','web',scope())
  await forgetSince('hour',session)
  expect((await barMemories(session)).recent.map(item=>item.title)).toEqual(['older'])
  await forgetSince('all',session)
  const {pins,recent}=await barMemories(session)
  expect(recent).toEqual([])
  expect(pins.map(item=>item.title)).toEqual([question,page.title])
  for(const item of pins){
    const undo=await forgetMemory(item,session)
    expect((await barMemories(session)).pins.some(row=>row.id===item.id)).toBe(false)
    await undo()
    expect((await barMemories(session)).pins.some(row=>row.id===item.id)).toBe(true)
  }
})

it('preserves legacy V7 behavior while the new look is off',async()=>{
  history.replaceState({},'','/?demo=first-use&flags=v7Shell,v8Look,v12Look,-lineLook')
  await rememberBarLine('not recorded','note',scope())
  rememberSearchRow(page)
  expect(readSearchHistory().recents[0].title).toBe(page.title)
  rememberSearchRow({...page,title:'bank has 22,720'})
  expect(readSearchHistory().recents[0].title).toBe('bank has 22,720')
  expect(device.rows).toEqual([])
})

function Card(){
  const card=useDoneCard()
  return card?.undo?<button type="button" onClick={card.undo}>Undo</button>:null
}
async function click(label:string){
  const element=Array.from(document.querySelectorAll('button')).find(item=>item.textContent===label||item.getAttribute('aria-label')===label)
  expect(element,label).toBeTruthy()
  await act(async()=>{element!.click()})
}
it('opens a selected line, undoes one forget and asks only before Everything',async()=>{
  const launch=vi.fn(),release=registerBar(launch)
  const change=vi.fn()
  await rememberBarLine('comb space','note',scope())
  pinAnswer(question,true)
  const host=document.createElement('div')
  document.body.append(host)
  root=createRoot(host)
  await act(async()=>root!.render(<MemoryRouter><MemorySettings suggest change={change}/><Card/></MemoryRouter>))
  expect(host.querySelectorAll('[role="switch"]')).toHaveLength(1)
  expect(host.querySelector('.ln-memory-fixed')?.hasAttribute('disabled')).toBe(true)
  await click('Suggest from what I opened')
  expect(change).toHaveBeenCalledWith(false)
  await click('comb spaceA note')
  expect(launch).toHaveBeenCalledWith('comb space',undefined)
  release()
  await click('Forget: comb space')
  expect(host.textContent).not.toContain('comb space')
  await click('Undo')
  expect(host.textContent).toContain('comb space')
  await click('Everything')
  expect(document.querySelector('dialog')?.textContent).toContain('Forget everything the bar remembers?')
  await click('Keep it')
  expect(device.rows).toHaveLength(1)
  await click('Everything')
  await click('Forget')
  expect(device.rows).toHaveLength(0)
  expect(host.textContent).toContain(question)
  await act(async()=>await rememberBarLine('another','note',scope()))
  await click('The last hour')
  expect(device.rows).toHaveLength(0)
  expect(host.textContent).toContain(question)
})

function suggestions(query:string){
  const other={...page,id:'other',title:'Other properties',score:.71}
  const opened={...page,score:.7}
  return new Promise<string[]>(resolve=>{
    let ids:string[]=[]
    startSearch(query,{scope:'all',session:recentSession(),deferExternal:true,
      providers:[{id:'local',localOnly:true,budgetMs:1000,search:async()=>[other,opened]}]},
      result=>{ids=result.map(row=>row.id)},()=>resolve(ids))
  })
}

it('turns off opened suggestions and their ranking weight without erasing typed history, pins or counts',async()=>{
  const session=recentSession()
  rememberSearchRow(page,session)
  const pinned={...page,id:'fixed',title:'A pinned page'}
  togglePinnedSearchRow(pinned,session)
  pinAnswer(question,true,session)
  await rememberBarLine('comb space','note',scope())
  expect(suggestFromOpened(session)).toBe(true)
  expect(await suggestions('')).toEqual(['lift','fixed'])
  expect(await suggestions('properties')).toEqual(['lift','other'])
  const before=await barMemories(session)
  expect(setSuggestFromOpened(false,session)).toBe(true)
  expect(await suggestions('')).toEqual(['fixed'])
  expect(await suggestions('properties')).toEqual(['other','lift'])
  expect(await barMemories(session)).toEqual(before)
  expect(readSearchHistory(session).openCounts.lift).toBe(1)
  expect(setSuggestFromOpened(true,session)).toBe(true)
  expect(await suggestions('properties')).toEqual(['lift','other'])
})

it('persists per account, rejects stale callers and leaves flag-off search and existing Clear intact',async()=>{
  const session=recentSession()
  rememberSearchRow(page)
  expect(setSuggestFromOpened(false,session)).toBe(true)
  history.replaceState({},'',url.replace('first-use','stress'))
  expect(suggestFromOpened()).toBe(true)
  expect(setSuggestFromOpened(true,session)).toBe(false)
  history.replaceState({},'',url.replace(',lineLook',',-lineLook'))
  expect(await suggestions('')).toEqual(['lift'])
  history.replaceState({},'',url)
  expect(suggestFromOpened()).toBe(false)
  expect(await suggestions('')).toEqual([])
  clearSearchHistory()
  expect(readSearchHistory()).toEqual({recents:[],pins:[],openCounts:{}})
  expect(suggestFromOpened()).toBe(false)
})

it('mounts the real preference on the privacy route and keeps the current list on screen when switched off',async()=>{
  await rememberBarLine('comb space','note',scope())
  const host=document.createElement('div')
  document.body.append(host)
  root=createRoot(host)
  await act(async()=>root!.render(<MemoryRouter initialEntries={['/settings?section=privacy']}><BarPrivacy/></MemoryRouter>))
  const state=()=>host.querySelector('[role="switch"]')?.getAttribute('aria-checked')
  expect(state()).toBe('true')
  await click('Suggest from what I opened')
  expect(state()).toBe('false')
  expect(suggestFromOpened()).toBe(false)
  expect(host.textContent).toContain('comb space')
  await act(async()=>{root!.unmount()})
  root=createRoot(host)
  await act(async()=>root!.render(<MemoryRouter><BarPrivacy/></MemoryRouter>))
  expect(state()).toBe('false')
  await click('Suggest from what I opened')
  expect(suggestFromOpened()).toBe(true)
})
