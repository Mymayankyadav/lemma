import {useLayoutEffect} from 'react'
import {useQueryClient,type QueryClient} from '@tanstack/react-query'
import {authGeneration,authOwner,authSignedOut,onAccountChange} from '../data/authBoundary'
import {readDeviceSession,subscribeDeviceSession} from '../data/deviceSession'
import {clearOwnerChangesCursor} from '../data/sync'
import {retireNotebookCalls} from '../data/sync/notebookCalls'
import {claimOfflineOwner,clearOfflineHandoff,deleteOfflineSnapshot,forgetOfflineCursor,hydrateOfflineSnapshot,isOfflineKey,saveOfflineSnapshot,stageOfflineHandoff,offlineKeyForGeneration} from '../lib/offline-cache'
import {invalidatePreBootSnapshot} from '../features/home/v7/lifeWorkspaceBoot'

type NotebookSession=NonNullable<ReturnType<typeof readDeviceSession>>
const accountRevisions=new WeakMap<QueryClient,number>()
const prepared=new WeakMap<QueryClient,{session:NotebookSession;promise:Promise<number|null>}>()
/** A first SDK confirmation of the saved owner is allowed. A logout or a
 * round trip through another account is not, even if the same session returns. */
export function notebookSessionFence(session:NotebookSession,client?:QueryClient):()=>boolean{
 const generation=authGeneration(),initialOwner=authOwner(),revision=client?accountRevisions.get(client)??0:0
 return ()=>{
  const current=readDeviceSession(),owner=authOwner(),currentGeneration=authGeneration()
  return (!client||(accountRevisions.get(client)??0)===revision)&&!authSignedOut()&&(!owner||owner===session.ownerId)&&
   current?.ownerId===session.ownerId&&current.sessionId===session.sessionId&&
   (currentGeneration===generation||(!initialOwner&&currentGeneration===generation+1&&owner===session.ownerId))
 }
}

/** Install before any disk hydration or router mount. AuthGate's layout
 * effect is too late for a sign-out while IndexedDB is opening. */
export function watchNotebookAccount(client:QueryClient,initial:NotebookSession|null):()=>void{
 let owner=initial?.ownerId??authOwner(),session=initial
 const retire=(previous:string)=>{
  accountRevisions.set(client,(accountRevisions.get(client)??0)+1)
  retireNotebookCalls(client)
  prepared.delete(client)
  void client.cancelQueries()
  client.removeQueries({predicate:query=>query.queryKey[0]!=='auth'})
  clearOwnerChangesCursor()
  forgetOfflineCursor(client,previous)
  void deleteOfflineSnapshot(previous).catch(()=>undefined)
 }
 const stopAuth=onAccountChange(user=>{
  const next=user?.id??null
  if(owner&&owner!==next)retire(owner)
  owner=next
  const current=readDeviceSession()
  session=current?.ownerId===next?current:null
 })
 const stopDevice=subscribeDeviceSession(()=>{
  const current=readDeviceSession()
  if(session&&(current?.ownerId!==session.ownerId||current.sessionId!==session.sessionId)){
   retire(session.ownerId)
   session=null
   owner=null
  }
  if(current?.ownerId===owner)session=current
 })
 return ()=>{stopAuth();stopDevice()}
}

/** The router and auth shell share one hydration, tied to the saved login. */
export function prepareNotebookSnapshot(session:NotebookSession,client:QueryClient):Promise<number|null>{
 const prior=prepared.get(client)
 if(prior?.session.ownerId===session.ownerId&&prior.session.sessionId===session.sessionId)return prior.promise
 const canRead=notebookSessionFence(session,client)
 if(canRead())void claimOfflineOwner(session.ownerId).catch(()=>undefined)
 const promise=hydrateOfflineSnapshot(session.ownerId,client,Date.now(),{canHydrate:canRead,acceptKey:key=>key[0]!=='settings',mapKey:key=>offlineKeyForGeneration(key,session.ownerId,authGeneration()||1)}).catch(()=>null)
 prepared.set(client,{session,promise})
 return promise
}

export function useNotebookSnapshot(owner:string):void {
 const client=useQueryClient()
 useLayoutEffect(()=>{
  const session=readDeviceSession()
  if(session?.ownerId!==owner)return
  let active=true
  const sameSession=notebookSessionFence(session,client)
  const canRead=()=>active&&sameSession()
  // Settings in the snapshot are a small projection, not a complete Settings response.
  void prepareNotebookSnapshot(session,client)
   .then(()=>{if(canRead())invalidatePreBootSnapshot(client,owner)})
  const unwatch=client.getQueryCache().subscribe(event=>{
   if(event.type!=='updated'||event.action.type!=='success'||event.action.manual)return
   const {queryKey,state}=event.query
   const workspace=queryKey[0]==='home'&&queryKey[1]==='workspace'&&queryKey[2]===owner
   const offlineKey=workspace?['home']:queryKey
   const offlineData=workspace?client.getQueryData(offlineKey):state.data
   if(offlineData===undefined||!isOfflineKey(offlineKey,owner)||authOwner()!==owner||!canRead())return
   const generation=authGeneration(),canWrite=()=>canRead()&&authGeneration()===generation
   stageOfflineHandoff(owner,offlineKey,offlineData,state.dataUpdatedAt)
   void saveOfflineSnapshot(owner,client,Date.now(),canWrite).catch(()=>undefined)
  })
  const unfence=onAccountChange(user=>{
   if(user?.id===owner)return
   active=false
   clearOfflineHandoff(owner)
   if(prepared.get(client)?.session.ownerId===owner)prepared.delete(client)
   forgetOfflineCursor(client,owner)
   void deleteOfflineSnapshot(owner).catch(()=>undefined)
  })
  return ()=>{active=false;unwatch();unfence()}
 },[client,owner])
}
