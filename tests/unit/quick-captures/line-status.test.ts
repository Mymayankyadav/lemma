import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {createClient} from '@supabase/supabase-js'
import {publishAuth} from '../../../src/data/authBoundary'
import {createDemoQuickCaptureApi} from '../../../src/data/quick-captures/demo'
import {createLiveQuickCaptureApi} from '../../../src/data/quick-captures/live'

const session=vi.hoisted(()=>vi.fn())
vi.mock('../../../src/data/money/session',()=>({getMoneyOwnerSession:session}))
const owner='c0000000-0000-4000-8000-111111111111'
const id=(i:number)=>'b0000000-0000-4000-8000-'+String(i).padStart(12,'0')
const at='2026-12-23T12:00:00.000Z'
const storage='lemma.v7.demo.quick-captures.v1'
beforeEach(()=>{sessionStorage.clear();session.mockReset();publishAuth({id:owner})})
afterEach(()=>{publishAuth(null);sessionStorage.clear();vi.useRealTimers();vi.restoreAllMocks()})

it('keeps the complete file note through dismissal, a lost reply, Undo and another visit',async()=>{
 vi.useFakeTimers().setSystemTime(new Date(at))
 const api=createDemoQuickCaptureApi()
 const note=await api.save({id:id(1),body:'A diagram',files:[{id:id(2),name:'page.jpg',file:new Blob(['abc'],{type:'image/jpeg'})}]})
 const dismissed=await api.setDismissed!(note.id,1,true,id(10))
 expect(dismissed).toEqual({id:note.id,version:2,status:'dismissed',resolvedAt:at})
 expect(await api.read!(note.id)).toEqual({...note,...dismissed})
 expect((await api.listOpenPage!()).items).toEqual([])
 const next=createDemoQuickCaptureApi()
 expect(await next.setDismissed!(note.id,1,true,id(10))).toEqual(dismissed)
 await expect(next.setDismissed!(note.id,2,false,id(10))).rejects.toThrow()
 const restored=await next.setDismissed!(note.id,dismissed.version,false,id(11))
 expect(restored).toEqual({id:note.id,version:3,status:'open',resolvedAt:null})
 expect(await next.setDismissed!(note.id,2,false,id(11))).toEqual(restored)
 expect(await next.setDismissed!(note.id,1,true,id(10))).toEqual(dismissed)
 expect((await next.listOpenPage!()).items).toEqual([{...note,version:3}])
 await next.setDismissed!(note.id,3,true,id(12))
 await expect(next.setDismissed!(note.id,2,false,id(13))).rejects.toThrow('changed')
})

it('protects done, open and exactly thirty-day notes and purges only older dismissals',async()=>{
 vi.useFakeTimers().setSystemTime(new Date(at))
 const api=createDemoQuickCaptureApi()
 const note=await api.save({id:id(1),body:'Reading',files:[]})
 const cutoff=Date.now()-30*86400000
 const old={...note,id:id(2),status:'dismissed',resolvedAt:new Date(cutoff-1).toISOString()}
 sessionStorage.setItem(storage,JSON.stringify([note,old,{...old,id:id(3),status:'done'},{...old,id:id(4),resolvedAt:new Date(cutoff).toISOString()}]))
 for(const value of [true,false])await expect(api.setDismissed!(id(3),1,value,id(8))).rejects.toThrow()
 expect(await api.purgeDismissed!()).toBe(1)
 expect(await api.read!(id(2))).toBeNull()
 expect(await api.read!(id(1))).toEqual(note)
 expect((await api.read!(id(3)))?.status).toBe('done')
 expect((await api.read!(id(4)))?.status).toBe('dismissed')
 expect(await api.purgeDismissed!()).toBe(0)
})

it('does not report a successful dismissal when the tab cannot save the note',async()=>{
 const api=createDemoQuickCaptureApi()
 const note=await api.save({id:id(1),body:'Reading',files:[]})
 const set=Storage.prototype.setItem
 vi.spyOn(Storage.prototype,'setItem').mockImplementation(function(this:Storage,key,value){
  if(key===storage)throw Error('Disk full')
  set.call(this,key,value)
 })
 await expect(api.setDismissed!(note.id,1,true,id(9))).rejects.toThrow('Disk full')
 expect(await api.read!(note.id)).toEqual(note)
 expect(sessionStorage.getItem(storage+'.status.'+id(9))).toBeNull()
})

function live(transport:(url:URL,input:Record<string,any>)=>Response){
 let valid=true
 const requests:string[]=[]
 const client=createClient('https://captures.invalid','fixture',{accessToken:async()=>null,global:{
  fetch:async(input,init)=>{
   const url=new URL(String(input))
   requests.push(url.pathname)
   return transport(url,init?.body?JSON.parse(String(init.body)):{})
  },
 }})
 session.mockImplementation(async()=>({client,owner,sessionId:id(99),assertCurrent:()=>{if(!valid)throw Error('New account')}}))
 return {api:createLiveQuickCaptureApi(),requests,change:()=>{valid=false}}
}

it('sends only the closed owner command, reuses the operation after missing reply and checks the exact Undo version',async()=>{
 const sent:unknown[]=[]
 const {api}=live((url,{p})=>{
  expect(url.pathname).toBe('/rest/v1/rpc/quick_capture_status')
  sent.push(p)
  if(sent.length===1)return Response.json({message:'No reply'},{status:400})
  const dismiss=p.patch.change==='dismiss'
  return Response.json({status:'ok',record:{id:id(1),version:dismiss?2:3,status:dismiss?'dismissed':'open',resolvedAt:dismiss?at:null}})
 })
 await expect(api.setDismissed!(id(1),1,true,id(4))).rejects.toThrow()
 const dismissed=await api.setDismissed!(id(1),1,true,id(4))
 expect(sent[0]).toEqual({schemaVersion:1,operationId:id(4),operation:'status',resource:'quick_captures',target:{id:id(1)},expectedVersion:1,patch:{change:'dismiss'}})
 expect(sent[1]).toEqual(sent[0])
 expect((await api.setDismissed!(id(1),dismissed.version,false,id(5))).version).toBe(3)
 expect(sent[2]).toMatchObject({operationId:id(5),patch:{change:'reopen'},expectedVersion:2})
 await expect(api.setDismissed!(id(1),4,false,id(6))).rejects.toThrow('changed')
})

it('checks oldest first and leaves a stale or fresh note alone, using only returned owner file keys',async()=>{
 const file=owner+'/'+id(51)
 const operations=new Set<string>()
 const {api,requests}=live((url,body)=>{
  if(url.pathname.endsWith('/quick_captures')){
   const q=url.searchParams
   expect(q.get('user_id')).toBe('eq.'+owner)
   expect(q.get('status')).toBe('eq.dismissed')
   expect(q.get('order')).toBe('resolved_at.asc,id.asc')
   expect(q.get('limit')).toBe('50')
   return Response.json([1,2,3,4].map(i=>({user_id:owner,id:id(i),version:2})))
  }
  if(url.pathname.endsWith('/quick_capture_status')){
   const {p}=body
   expect(p).toMatchObject({expectedVersion:2,patch:{change:'purge'}})
   operations.add(p.operationId)
   if(p.target.id===id(1))return Response.json({status:'conflict'})
   if(p.target.id===id(2))return Response.json({status:'ok',removed:true,files:[file,id(7)+'/'+id(51),owner+'/bad']})
   expect(p.target.id).toBe(id(3))
   return Response.json({status:'kept'})
  }
  if(url.pathname.includes('/storage/v1/object/')){
   expect(body.prefixes).toEqual([file])
   return Response.json([])
  }
  expect(url.pathname.endsWith('/quick_capture_files_removed')).toBe(true)
  expect(body).toEqual({p_file_ids:[id(51)]})
  return Response.json({released:1,pending:0})
 })
 expect(await api.purgeDismissed!()).toBe(1)
 expect(operations.size).toBe(3)
 expect(requests).toHaveLength(6)
})

it('rejects stale and malformed receipts and refuses an account change before cleanup',async()=>{
 const a=live(()=>Response.json({status:'conflict'}))
 await expect(a.api.setDismissed!(id(1),1,true,id(3))).rejects.toThrow('changed')
 const b=live(()=>Response.json({status:'ok',record:{id:id(1),version:2,status:'dismissed',resolvedAt:null}}))
 await expect(b.api.setDismissed!(id(1),1,true,id(3))).rejects.toThrow('changed')
 const c=live(url=>{
  if(url.pathname.endsWith('/quick_captures'))return Response.json([{user_id:owner,id:id(1),version:2}])
  c.change()
  return Response.json({status:'ok',removed:true,files:[owner+'/'+id(33)]})
 })
 await expect(c.api.purgeDismissed!()).rejects.toThrow('New account')
 expect(c.requests).toHaveLength(2)
 session.mockResolvedValueOnce({owner:id(7),sessionId:id(2)})
 await expect(c.api.setDismissed!(id(1),1,true,id(3))).rejects.toThrow('signed-in account')
 expect(c.requests).toHaveLength(2)
})
