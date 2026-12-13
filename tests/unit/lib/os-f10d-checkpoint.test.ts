import {QueryClient} from '@tanstack/react-query'
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {clearOwnerChangesCursor,subscribeOwnerChanges} from '../../../src/data/sync'
import {publishAuth} from '../../../src/data/authBoundary'
import {claimOfflineOwner,deleteOfflineSnapshot,hydrateOfflineSnapshot,readOfflineSnapshot,restoredOfflineCursor,saveOfflineCheckpoint,stageOfflineHandoff,OFFLINE_MAX_AGE_MS} from '../../../src/lib/offline-cache'

const device=vi.hoisted(()=>({session:null as {ownerId:string;sessionId:string}|null}))
vi.mock('../../../src/data/deviceSession',()=>({readDeviceSession:()=>device.session}))
type Callback=(()=>void)|null
function memoryDatabase(){
 const records=new Map<string,unknown>()
 let crash=false
 vi.stubGlobal('indexedDB',{
  open(name:string){
   const db={close(){},transaction(){
    let value:unknown,wrote=false,aborted=false
    const tx={oncomplete:null as Callback,onabort:null as Callback,onerror:null as Callback,error:null,
     abort(){aborted=true;queueMicrotask(()=>tx.onabort?.())},
     objectStore:()=>({
      get(){
       const req={result:records.get(name),onsuccess:null as Callback,onerror:null as Callback}
       queueMicrotask(()=>{
        req.onsuccess?.()
        if(aborted)return
        if(wrote&&crash){crash=false;tx.onabort?.();return}
        if(wrote)records.set(name,structuredClone(value))
        tx.oncomplete?.()
       })
       return req
      },
      put(next:unknown){wrote=true;value=next}
     })}
    return tx
   }}
   const req={result:db,onsuccess:null as Callback,onerror:null as Callback}
   queueMicrotask(()=>req.onsuccess?.())
   return req
  },
  deleteDatabase(name:string){
   const req={onsuccess:null as Callback}
   queueMicrotask(()=>{records.delete(name);req.onsuccess?.()})
   return req
  }
 })
 return {crashNext:()=>{crash=true}}
}
const owner='owner-a'
const client=()=>new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}})
const deck=['decks']
const home=['home']
beforeEach(()=>{
 clearOwnerChangesCursor()
 sessionStorage.clear()
 localStorage.clear()
 window.history.replaceState(null,'','/?demo=0&flags=v6Shell')
 device.session={ownerId:owner,sessionId:'session-a'}
 publishAuth({id:owner} as Parameters<typeof publishAuth>[0])
})
afterEach(()=>{
 clearOwnerChangesCursor()
 publishAuth(null)
 device.session=null
 vi.useRealTimers()
 vi.unstubAllGlobals()
 vi.restoreAllMocks()
})
describe('OS-F10D durable checkpoints',()=>{
 it('an aborted atomic write cannot advance the cursor past its cached projections',async()=>{
  const db=memoryDatabase(),a=client()
  a.setQueryData(deck,['old'])
  a.setQueryData(home,{due:1})
  expect(await saveOfflineCheckpoint(owner,a,12,()=>false)).toBe(true)
  await a.invalidateQueries({queryKey:deck,refetchType:'none'})
  a.setQueryData(home,{due:2})
  db.crashNext()
  await expect(saveOfflineCheckpoint(owner,a,13,key=>key[0]==='decks')).rejects.toThrow()
  const b=client()
  await hydrateOfflineSnapshot(owner,b)
  expect(restoredOfflineCursor(b,owner)).toBe(12)
  expect(b.getQueryData(deck)).toEqual(['old'])
  expect(b.getQueryData(home)).toEqual({due:1})
  expect(await saveOfflineCheckpoint(owner,a,13,key=>key[0]==='decks')).toBe(true)
  stageOfflineHandoff(owner,deck,['stale handoff'])
  const c=client()
  await hydrateOfflineSnapshot(owner,c)
  expect(restoredOfflineCursor(c,owner)).toBe(13)
  expect(c.getQueryData(deck)).toBeUndefined()
  expect(c.getQueryData(home)).toEqual({due:2})
  a.clear();b.clear();c.clear()
 })
 it('does not adopt a newer tab cursor when keeping an older cached value',async()=>{
  memoryDatabase()
  const a=client(),b=client()
  a.setQueryData(home,{due:1})
  expect(await saveOfflineCheckpoint(owner,a,12,()=>false)).toBe(true)
  await hydrateOfflineSnapshot(owner,b)
  a.setQueryData(home,{due:2})
  expect(await saveOfflineCheckpoint(owner,a,13,()=>true)).toBe(true)
  await hydrateOfflineSnapshot(owner,b)
  expect(restoredOfflineCursor(b,owner)).toBe(12)
  expect(b.getQueryData(home)).toEqual({due:1})
  a.clear();b.clear()
 })
 it('an expired checkpoint does not prevent a new snapshot',async()=>{
  memoryDatabase()
  const a=client(),b=client(),now=Date.now()-OFFLINE_MAX_AGE_MS-1
  a.setQueryData(home,{due:1},{updatedAt:now})
  expect(await saveOfflineCheckpoint(owner,a,12,()=>false,()=>true,now)).toBe(true)
  expect(await hydrateOfflineSnapshot(owner,b)).toBeNull()
  b.setQueryData(home,{due:2})
  expect(await saveOfflineCheckpoint(owner,b,13,()=>false)).toBe(true)
  expect((await readOfflineSnapshot(owner))?.checkpoint?.cursor).toBe(13)
  a.clear();b.clear()
 })
 it('retires a previous owner on a cold switch',async()=>{
  memoryDatabase()
  const a=client(),b=client()
  await claimOfflineOwner(owner)
  a.setQueryData(home,{due:1})
  expect(await saveOfflineCheckpoint(owner,a,42,()=>false)).toBe(true)
  stageOfflineHandoff(owner,home,{due:1})
  await claimOfflineOwner('owner-b')
  expect(await readOfflineSnapshot(owner)).toBeNull()
  await hydrateOfflineSnapshot('owner-b',b)
  expect(b.getQueryData(home)).toBeUndefined()
  expect(restoredOfflineCursor(b,'owner-b')).toBe(0)
  a.clear();b.clear()
 })
 it('resumes from the stored cursor with one empty feed request and no invalidation, then clears on sign-out',async()=>{
  memoryDatabase()
  const a=client(),b=client(),other=client()
  a.setQueryData(home,{due:1})
  expect(await saveOfflineCheckpoint(owner,a,42,()=>false)).toBe(true)
  await hydrateOfflineSnapshot(owner,b)
  await hydrateOfflineSnapshot('owner-b',other)
  expect(other.getQueryData(home)).toBeUndefined()
  expect(restoredOfflineCursor(other,'owner-b')).toBe(0)
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout']})
  const invalidate=vi.spyOn(b,'invalidateQueries')
  const read=vi.fn(async(cursor:number)=>({changes:[],nextCursor:cursor,reset:false}))
  const stop=subscribeOwnerChanges(owner,b,read)
  await vi.advanceTimersByTimeAsync(0)
  expect(read).toHaveBeenCalledTimes(1)
  expect(read).toHaveBeenCalledWith(42)
  expect(invalidate).not.toHaveBeenCalled()
  stop()
  clearOwnerChangesCursor()
  await Promise.resolve()
  expect(restoredOfflineCursor(b,owner)).toBe(0)
  expect(await readOfflineSnapshot(owner)).toBeNull()
  await deleteOfflineSnapshot('owner-b')
  a.clear();b.clear();other.clear()
 })
})
