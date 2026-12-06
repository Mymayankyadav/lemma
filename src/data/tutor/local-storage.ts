import {authGeneration,authOwner} from '../authBoundary'
import {getMode} from '../mode'

type Scope={ownerId:string;generation:number}
const deletedPrefix='lemma.tutor.deleted.v1:'
const deletedOwners=new Set<string>()
const listeners=new Set<()=>void>()

const tutorPendingImagesPrefix=(questionKey:string)=>questionKey+':pending-images:'
const tutorOpenImagesPrefix=(questionKey:string)=>questionKey+':open-images:'

function readTutorPendingImageIds(questionKey:string):string[] {
 const prefix=tutorPendingImagesPrefix(questionKey),now=Date.now(),ids=new Set<string>()
 for(const key of Object.keys(localStorage)){
  if(!key.startsWith(prefix)||!tutorStorageOwner(key))continue
  const raw=localStorage.getItem(key)
  if(raw===null)continue
  try {
   const pending=JSON.parse(raw)
   if(pending.expiresAt<=now||!Number.isFinite(pending.expiresAt)||!Array.isArray(pending.ids))continue
   for(const id of pending.ids)if(typeof id==='string')ids.add(id)
  }catch{/* A malformed marker does not describe a live draft. */}
 }
 return [...ids]
}

type OpenImages={ids:string[]|null;locked?:true}
function readOpenImages(key:string):OpenImages|undefined {
 try {
  const hold=JSON.parse(localStorage.getItem(key)??'null') as OpenImages|null
  if(hold&&(hold.ids===null||Array.isArray(hold.ids)))return hold
 }catch{/* Ignore unrelated or invalid metadata. */}
}

/** A null image list protects the opening snapshot until its IndexedDB read completes. */
export function holdTutorDraftImages(scope:Scope,questionKey:string) {
 const key=tutorOpenImagesPrefix(questionKey)+crypto.randomUUID()
 let hold:OpenImages={ids:null},closed=false
 const write=(next:OpenImages)=>{
  writeTutorLocal(scope,key,JSON.stringify(next))
  hold=next
 }
 write(hold)
 // Lock ownership outlives inactivity or a frozen tab and ends if its document dies.
 let unlock:(()=>void)|undefined
 if(navigator.locks){
  const lifetime=new Promise<void>(resolve=>{unlock=resolve})
  void navigator.locks.request(key,async()=>{
   if(closed||!tutorLocalScopeActive(scope))return
   try {write({...hold,locked:true})}catch{/* Keep the conservative marker. */}
   await lifetime
  }).catch(()=>{})
 }
 return {
  keep(ids:readonly string[]|null){
   if(closed)return
   const next=ids&&[...new Set(ids)].sort()
   if(next===null?hold.ids===null:hold.ids?.length===next.length&&hold.ids.every((id,index)=>id===next[index]))return
   try {write({...hold,ids:next})}catch{
    // If the list cannot grow, keep the opening marker's broader protection.
    if(hold.ids!==null)try {write({...hold,ids:null})}catch{/* Storage is no longer writable. */}
   }
  },
  close(){
   closed=true
   try {localStorage.removeItem(key)}catch{/* A dead lock allows the next visit to collect it. */}
   unlock?.()
  },
 }
}

/** Remove only markers whose browser lock was acquired and is no longer held. */
export async function retireClosedTutorImageHolds(questionKey:string):Promise<void> {
 if(!navigator.locks)return
 const prefix=tutorOpenImagesPrefix(questionKey)
 const candidates=Object.keys(localStorage).filter(key=>key.startsWith(prefix)&&readOpenImages(key)?.locked===true)
 if(!candidates.length)return
 const {held}=await navigator.locks.query()
 const live=new Set(held?.map(lock=>lock.name))
 for(const key of candidates)if(!live.has(key))localStorage.removeItem(key)
}

export function readTutorDraftImageHolds(questionKey:string):string[]|null {
 const prefix=tutorOpenImagesPrefix(questionKey),ids=new Set(readTutorPendingImageIds(questionKey))
 for(const key of Object.keys(localStorage)){
  if(!key.startsWith(prefix)||!tutorStorageOwner(key))continue
  const hold=readOpenImages(key)
  if(hold?.ids===null)return null
  for(const id of hold?.ids??[])if(typeof id==='string')ids.add(id)
 }
 return [...ids]
}

/** Parse the complete JSON tuple, including quoted colons, brackets and escapes. */
export function tutorStorageOwner(key:string):string|null {
 const prefix=['lemma.tutor.pending.v1:','lemma.tutor.confirmed.v1:','lemma.tutor.connector.v1:','lemma.tutor.draft:'].find(value=>key.startsWith(value))
 if(!prefix)return null
 const value=key.slice(prefix.length)
 if(value[0]!=='[')return null
 let quoted=false,escaped=false
 for(let i=1;i<value.length;i++){
  const character=value[i]
  if(escaped){escaped=false;continue}
  if(quoted&&character==='\\'){escaped=true;continue}
  if(character==='"'){quoted=!quoted;continue}
  if(quoted||character!==']')continue
  try {
   const scope:unknown=JSON.parse(value.slice(0,i+1)),suffix=value.slice(i+1)
   if(!Array.isArray(scope)||scope.length!==3||!scope.every(part=>typeof part==='string')||!scope[0])return null
   const valid=prefix==='lemma.tutor.confirmed.v1:'?suffix==='':
    (prefix==='lemma.tutor.pending.v1:'||prefix==='lemma.tutor.connector.v1:')?suffix.startsWith(':')&&suffix.length>1:
     [':question',':context',':source',':attached-local',':ink',':followup',':removed-messages'].includes(suffix)||
     /^:question:(?:pending|open)-images:[0-9a-f-]{36}$/.test(suffix)||
     ([':input-assist',':writing-aid',':writing-aid-model'].includes(suffix)&&scope[1]==='input'&&scope[2]==='preferences')||
     (suffix.startsWith(':reply:')&&suffix.length>7)||
     // N228: a questionnaire's unsaved answers, kept until the server has them.
     /^:questionnaire:[0-9a-f-]{36}$/.test(suffix)
   return valid?scope[0]:null
  }catch{return null}
 }
 return null
}

export function tutorOwnerDeleted(ownerId:string):boolean {
 if(deletedOwners.has(ownerId))return true
 try {
  if(localStorage.getItem(deletedPrefix+JSON.stringify(ownerId))==='1'){
   deletedOwners.add(ownerId)
   return true
  }
 }catch{/* A denied storage API must not undo the current tab's deletion fence. */}
 return false
}

export function tutorLocalScopeActive(scope:Scope):boolean {
 return getMode()==='live'&&authOwner()===scope.ownerId&&authGeneration()===scope.generation&&!tutorOwnerDeleted(scope.ownerId)
}

export function subscribeTutorLocalCleanup(refresh:()=>void):()=>void {
 listeners.add(refresh)
 const changed=(event:StorageEvent)=>{
  if(!event.key?.startsWith(deletedPrefix))return
  try {
   const owner:unknown=JSON.parse(event.key.slice(deletedPrefix.length))
   if(typeof owner==='string'&&event.newValue==='1')deletedOwners.add(owner)
  }catch{/* Ignore malformed keys from unrelated browser storage. */}
  refresh()
 }
 window.addEventListener('storage',changed)
 return ()=>{listeners.delete(refresh);window.removeEventListener('storage',changed)}
}

/** All live writes share the account/deletion fence, including queued responses. */
export function writeTutorLocal(scope:Scope,key:string,value:string):void {
 if(tutorStorageOwner(key)!==scope.ownerId||!tutorLocalScopeActive(scope))throw new Error('The account changed. Reopen the tutor.')
 localStorage.setItem(key,value)
 // A different tab can confirm deletion between our check and this write.
 if(tutorOwnerDeleted(scope.ownerId)){
  localStorage.removeItem(key)
  throw new Error('The account changed. Reopen the tutor.')
 }
}

/** Call only after a confirmed deletion receipt for the captured current account. */
export async function removeDeletedOwnerTutorData(ownerId:string,generation:number):Promise<boolean> {
 if(!ownerId||getMode()!=='live'||authOwner()!==ownerId||authGeneration()!==generation)return false
 deletedOwners.add(ownerId)
 const marker=deletedPrefix+JSON.stringify(ownerId)
 let fenced=false,removed=true
 try {localStorage.setItem(marker,'1');fenced=true}catch{/* Retry after removing content if storage was full. */}
 const keys:string[]=[]
 try {
  for(let i=0;i<localStorage.length;i++){
   const key=localStorage.key(i)
   if(key&&tutorStorageOwner(key)===ownerId)keys.push(key)
  }
 }catch{removed=false}
 for(const key of keys){try {localStorage.removeItem(key)}catch{removed=false}}
 if(!fenced){try {localStorage.setItem(marker,'1');fenced=true}catch{/* The caller reports incomplete local cleanup. */}}
 for(const refresh of listeners)refresh()
 try {await import('./ink-storage').then(ink=>ink.removeDeletedOwnerInk(ownerId))}catch{removed=false}
 return fenced&&removed
}
