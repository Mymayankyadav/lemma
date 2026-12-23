import {createClient} from '@supabase/supabase-js'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {authGeneration,authOwner,publishAuth} from '../../../src/data/authBoundary'
import {newestNoteFirst} from '../../../src/data/notePaging'
import {createDemoThoughtApi} from '../../../src/data/parked-thoughts/demo'
import {createLiveThoughtApi} from '../../../src/data/parked-thoughts/live'
import {createLiveQuickCaptureApi} from '../../../src/data/quick-captures/live'
import {createDemoQuickCaptureApi} from '../../../src/data/quick-captures/demo'
import type {QuickCapture,QuickCaptureApi} from '../../../src/data/quick-captures/contract'

const session=vi.hoisted(()=>vi.fn())
vi.mock('../../../src/data/money/session',()=>({getMoneyOwnerSession:session}))
const owner='c1111111-1111-4111-8111-111111111111'
const id=(i:number)=>'b0000000-0000-4000-8000-'+String(i).padStart(12,'0')
const date='2026-12-23T10:00:00.002001+00:00'
const needle='100%_*(proof)'
function note(i:number):QuickCapture{
 return {id:id(i),body:'Letter '+i+(i===1||i===55?' '+needle:''),attachments:[],
   createdAt:date,status:'open',outcome:null,resolvedAt:null,version:1}
}
function seed(){
 const notes=Array.from({length:200},(_,i)=>note(i+1))
 notes.push({...note(201),status:'dismissed'},{...note(202),status:'done'})
 return notes
}
const storage='lemma.v7.demo.quick-captures.v1'
beforeEach(()=>{sessionStorage.clear();publishAuth({id:owner});session.mockReset()})
afterEach(()=>{publishAuth(null);sessionStorage.clear()})
async function collect(api:QuickCaptureApi){
 const ids:string[]=[]
 let cursor:string|null=null
 for(let page=0;page<4;page++){
  const result=await api.listOpenPage!({cursor,limit:page===0?500:undefined})
  expect(result.items).toHaveLength(50)
  expect(result.total).toBe(200)
  ids.push(...result.items.map(item=>item.id))
  cursor=result.nextCursor
  if(page<3)expect(cursor).toBeTruthy()
 }
 expect(cursor).toBeNull()
 expect(ids).toEqual(Array.from({length:200},(_,i)=>id(200-i)))
}
it('paginates all 200 tied demo rows, excludes closed ones and preserves legacy listOpen',async()=>{
 sessionStorage.setItem(storage,JSON.stringify(seed()))
 const api=createDemoQuickCaptureApi()
 expect((await api.listOpen()).items).toHaveLength(5)
 await collect(api)
 const found=await api.listOpenPage!({query:needle.toUpperCase(),limit:1})
 expect(found.items[0].id).toBe(id(55))
 expect(found.total).toBe(2)
 await expect(api.listOpenPage!({cursor:found.nextCursor,query:'different'})).rejects.toThrow('Open Notes')
 expect((await api.listOpenPage!({cursor:found.nextCursor,query:needle.toUpperCase()})).items[0].id).toBe(id(1))
})
it('a new note or deletion above a cursor neither shifts nor repeats older notes',async()=>{
 const rows=seed()
 sessionStorage.setItem(storage,JSON.stringify(rows))
 const api=createDemoQuickCaptureApi()
 const page=await api.listOpenPage!()
 sessionStorage.setItem(storage,JSON.stringify([note(300),note(299),...rows.filter(item=>item.id!==id(152))]))
 const next=await api.listOpenPage!({cursor:page.nextCursor})
 expect(next.items[0].id).toBe(id(150))
 expect(next.items.at(-1)?.id).toBe(id(101))
 expect(next.total).toBe(201)
})

/** Run the installed PostgREST builder against a deterministic owner-only transport. */
function account(){
 let sessionId='first',changeDuringRead=false
 const requests:URL[]=[]
 const db=createClient('https://notes.invalid','fixture',{accessToken:async()=>null,global:{
  fetch:async(input,init)=>{
   const request=new URL(String(input)),params=request.searchParams
   requests.push(request)
   expect(params.get('user_id')).toBe('eq.'+owner)
   expect(params.get('status')).toBe('eq.open')
   const thoughts=request.pathname.endsWith('/parked_thoughts')
   const body=thoughts?'text':'body'
   let rows=seed().filter(item=>item.status==='open').reverse()
   if(params.has(body)){
    expect(params.get(body)).toBe('imatch.***='+needle)
    rows=rows.filter(row=>row.body.includes(needle))
   }
   if(init?.method==='HEAD')return new Response(null,{headers:{'content-range':'*/'+rows.length}})
   expect(params.get('order')).toBe('created_at.desc,id.desc')
   const point=params.get('or')
   if(point){
    const before=point.split('id.lt.')[1].slice(0,-2)
    expect(point).toBe('(created_at.lt.'+date+',and(created_at.eq.'+date+',id.lt.'+before+'))')
    rows=rows.filter(row=>row.id<before)
   }
   const size=Number(params.get('limit'))
   expect(size).toBeLessThanOrEqual(50)
   const data=rows.slice(0,size).map(row=>({...row,user_id:owner,created_at:row.createdAt,updated_at:row.createdAt,text:row.body}))
   if(changeDuringRead)publishAuth({id:'different'})
   return new Response(JSON.stringify(data),{headers:{'content-range':'0-'+(data.length-1)+'/'+rows.length}})
  }
 }})
 session.mockImplementation(async()=>{
  const started=sessionId,generation=authGeneration()
  return {owner,sessionId:started,generation,client:db,assertCurrent(){
   if(authOwner()!==owner||sessionId!==started||generation!==authGeneration())throw Error('Session changed.')
  }}
 })
 return {api:createLiveQuickCaptureApi(),requests,change(){changeDuringRead=true},renew(){sessionId='second'}}
}
it('uses owner-scoped live keysets without rounding timestamps and passes search separately from the cursor',async()=>{
 const {api}=account()
 await collect(api)
 const result=await api.listOpenPage!({query:needle,limit:1})
 expect(result.total).toBe(2)
 const second=await api.listOpenPage!({query:needle,limit:1,cursor:result.nextCursor})
 expect(second.items.map(item=>item.id)).toEqual([id(1)])
 expect(second.total).toBe(2)
 expect(second.nextCursor).toBeNull()
})
it('refuses stale sessions, malformed positions, and replies after the account changes',async()=>{
 const {api,requests,renew,change}=account()
 const {nextCursor}=await api.listOpenPage!()
 const position=JSON.parse(nextCursor!)
 position[2]='not a timestamp'
 await expect(api.listOpenPage!({cursor:JSON.stringify(position)})).rejects.toThrow('Open Notes')
 renew()
 await expect(api.listOpenPage!({cursor:nextCursor})).rejects.toThrow('Open Notes')
 expect(requests).toHaveLength(1)
 change()
 await expect(api.listOpenPage!()).rejects.toThrow('Session changed')
})
it('orders mixed zones and sub-millisecond ties by actual instant then descending ID',()=>{
 const notes=[
  {createdAt:'2026-12-23T10:00:00.002Z',id:'a'},
  {createdAt:'2026-12-23T09:00:00.00201-01:00',id:'b'},
  {createdAt:'2026-12-23T10:00:00.002001+00:00',id:'z'},
  {createdAt:'2026-12-23T15:30:00.002000+05:30',id:'y'},
  {createdAt:'2026-12-23T10:00:00.003Z',id:'d'},
 ]
 expect(notes.sort(newestNoteFirst).map(n=>n.id)).toEqual(['d','b','z','y','a'])
})
it('keeps the existing ascending thought picker and exposes a separate recent open page',async()=>{
 const thoughts=seed().filter(item=>item.status==='open').map(row=>({
  id:'demo-'+row.id,text:row.body,createdAt:row.createdAt,updatedAt:row.createdAt,status:row.status,
  studyEntryId:null,destinationKind:null,destinationId:null,resolvedAt:null,version:1,
 }))
 sessionStorage.setItem('lemma.v6.demo.parked-thoughts.v1',JSON.stringify({schema:1,thoughts}))
 const api=createDemoThoughtApi()
 expect((await api.listThoughts({limit:1})).items[0].id).toBe('demo-'+id(1))
 const first=await api.listRecentThoughts!()
 expect(first.items.map(r=>r.id)).toEqual(Array.from({length:50},(_,i)=>'demo-'+id(200-i)))
 const second=await api.listRecentThoughts!({cursor:first.nextCursor})
 expect(second.items[0].id).toBe('demo-'+id(150))
 expect((await api.listRecentThoughts!({query:needle})).total).toBe(2)
})
it('preserves raw live thought timestamps and isolates both note cursors',async()=>{
 const {api}=account()
 const thoughts=createLiveThoughtApi()
 const first=await thoughts.listRecentThoughts!({query:needle,limit:1})
 expect(first.items[0]).toMatchObject({id:id(55),createdAt:date,version:1})
 await expect(api.listOpenPage!({cursor:first.nextCursor,query:needle})).rejects.toThrow('Open Notes')
 const second=await thoughts.listRecentThoughts!({cursor:first.nextCursor,query:needle})
 expect(second.items[0].id).toBe(id(1))
 expect(second.nextCursor).toBeNull()
 expect(second.total).toBe(2)
})
