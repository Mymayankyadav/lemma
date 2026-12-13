import {useLayoutEffect} from 'react'
import {useQueryClient,type QueryClient} from '@tanstack/react-query'
import {authGeneration,authOwner,authSignedOut,onAccountChange} from '../data/authBoundary'
import {readDeviceSession} from '../data/deviceSession'
import {claimOfflineOwner,clearOfflineHandoff,deleteOfflineSnapshot,forgetOfflineCursor,hydrateOfflineSnapshot,isOfflineKey,saveOfflineSnapshot,stageOfflineHandoff} from '../lib/offline-cache'
import {invalidatePreBootSnapshot} from '../features/home/v7/lifeWorkspaceBoot'

type NotebookSession=NonNullable<ReturnType<typeof readDeviceSession>>
const prepared=new WeakMap<QueryClient,{session:NotebookSession;promise:Promise<number|null>}>()
/** The router and auth shell share one hydration, tied to the saved login. */
export function prepareNotebookSnapshot(session:NotebookSession,client:QueryClient):Promise<number|null>{
 const prior=prepared.get(client)
 if(prior?.session.ownerId===session.ownerId&&prior.session.sessionId===session.sessionId)return prior.promise
 const canRead=()=>!authSignedOut()&&(!authOwner()||authOwner()===session.ownerId)&&
  readDeviceSession()?.ownerId===session.ownerId&&readDeviceSession()?.sessionId===session.sessionId
 if(canRead())void claimOfflineOwner(session.ownerId).catch(()=>undefined)
 const promise=hydrateOfflineSnapshot(session.ownerId,client,Date.now(),{canHydrate:canRead,acceptKey:key=>key[0]!=='settings'}).catch(()=>null)
 prepared.set(client,{session,promise})
 return promise
}

export function useNotebookSnapshot(owner:string):void {
 const client=useQueryClient()
 useLayoutEffect(()=>{
  const session=readDeviceSession()
  if(session?.ownerId!==owner)return
  let active=true
  const canRead=()=>{
   if(!active||authSignedOut()||(authOwner()&&authOwner()!==owner))return false
   const current=readDeviceSession()
   return current?.ownerId===owner&&current.sessionId===session.sessionId
  }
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
