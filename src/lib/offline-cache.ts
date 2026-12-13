import {hashKey,type QueryClient} from '@tanstack/react-query'
import type {Settings,UiPreferences} from '../data/types'

/** AND-8: a bounded, read-only snapshot. Never persist auth, connector or push state. */
export const OFFLINE_MAX_BYTES=2_000_000
export const OFFLINE_MAX_AGE_MS=7*24*60*60*1000
export const OFFLINE_DB_PREFIX='lemma-offline:'
const STORE='snapshot'
const SLOT='latest'
const encoder=new TextEncoder()

export interface OfflineSettings {
 v:1
 timeZone:string
 rolloverHour:number
 ui:{mode:NonNullable<UiPreferences['mode']>;family?:UiPreferences['family']}|null
 preferredChat:'claude'|'chatgpt'
 defaultStyle:string
 mixDecks:boolean
 newPerDay:number
}
const validMode=(value:unknown):value is NonNullable<UiPreferences['mode']>=>value==='auto'||value==='day'||value==='night'
const validFamily=(value:unknown):value is NonNullable<UiPreferences['family']>=>value==='warm'||value==='catppuccin'||value==='warm-oled'||value==='catppuccin-oled'
/** Reject unknown or malformed persisted fields before hydration, not just on write. */
export function isOfflineSettings(value:unknown):value is OfflineSettings {
 if(!value||typeof value!=='object'||Array.isArray(value))return false
 const data=value as Record<string,unknown>
 const keys=['v','timeZone','rolloverHour','ui','preferredChat','defaultStyle','mixDecks','newPerDay']
 if(Object.keys(data).length!==keys.length||!keys.every(key=>Object.hasOwn(data,key)))return false
 if(data.v!==1||typeof data.timeZone!=='string'||typeof data.rolloverHour!=='number'||!Number.isFinite(data.rolloverHour)||
  typeof data.defaultStyle!=='string'||typeof data.mixDecks!=='boolean'||
  (typeof data.newPerDay!=='number'||!Number.isFinite(data.newPerDay))||!['claude','chatgpt'].includes(String(data.preferredChat)))return false
 if(data.ui===null)return true
 if(!data.ui||typeof data.ui!=='object'||Array.isArray(data.ui))return false
 const ui=data.ui as Record<string,unknown>
 if(!Object.hasOwn(ui,'mode')||!validMode(ui.mode)||Object.keys(ui).some(key=>key!=='mode'&&key!=='family'))return false
 return !Object.hasOwn(ui,'family')||validFamily(ui.family)
}
export type OfflineKey=readonly unknown[]
export interface OfflineEntry {key:unknown[];data:unknown;savedAt:number}
export interface OfflineCheckpoint {cursor:number;revision:number}
export interface OfflineSnapshot {v:1;savedAt:number;entries:OfflineEntry[];checkpoint?:OfflineCheckpoint}

// The checkpoint belongs to the exact snapshot hydrated into this client, not
// merely to the account. A different tab may have a newer durable checkpoint.
const clientCheckpoints=new WeakMap<QueryClient,{owner:string;checkpoint:OfflineCheckpoint}>()
function checkpointOf(value:unknown,now=Date.now()):OfflineCheckpoint|undefined{
 const snapshot=value as Partial<OfflineSnapshot>|null
 if(snapshot?.v!==1||typeof snapshot.savedAt!=='number'||!Number.isFinite(snapshot.savedAt)||snapshot.savedAt>now||now-snapshot.savedAt>OFFLINE_MAX_AGE_MS||!Array.isArray(snapshot.entries))return undefined
 const meta=snapshot.checkpoint
 return meta&&Number.isSafeInteger(meta.cursor)&&meta.cursor>=0&&Number.isSafeInteger(meta.revision)&&meta.revision>0?meta:undefined
}
function clientCheckpoint(client:QueryClient,owner:string):OfflineCheckpoint|undefined{
 const known=clientCheckpoints.get(client)
 return known?.owner===owner?known.checkpoint:undefined
}
function sameCheckpoint(a:OfflineCheckpoint|undefined,b:OfflineCheckpoint|undefined):boolean{
 return a?.cursor===b?.cursor&&a?.revision===b?.revision
}
export function restoredOfflineCursor(client:QueryClient,owner:string):number{
 return clientCheckpoint(client,owner)?.cursor??0
}
export function forgetOfflineCursor(client:QueryClient,owner:string):void{
 if(clientCheckpoints.get(client)?.owner===owner)clientCheckpoints.delete(client)
}
function withCheckpoint(snapshot:OfflineSnapshot,checkpoint:OfflineCheckpoint|undefined,owner:string):OfflineSnapshot{
 return checkpoint?{...snapshot,entries:boundOfflineEntries(snapshot.entries,snapshot.savedAt,OFFLINE_MAX_BYTES-128,owner),checkpoint}:snapshot
}

/** The UI object has an index signature; do not copy it wholesale. */
export function projectOfflineSettings(settings:Settings):OfflineSettings {
 const ui=settings.ui
 return {
  v:1,timeZone:settings.timeZone,rolloverHour:settings.rolloverHour,
  ui:ui&&validMode(ui.mode)?{mode:ui.mode,...(validFamily(ui.family)?{family:ui.family}:{})}:null,
  preferredChat:settings.preferredChat,defaultStyle:settings.defaultStyle,
  mixDecks:settings.mixDecks,newPerDay:settings.newPerDay
 }
}
const safeText=(value:unknown):value is string=>typeof value==='string'&&!privateValue.test(value)
const safeNumber=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)
const optionalText=(value:unknown)=>value==null||safeText(value)
const keyObject=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&Object.getPrototypeOf(value)===Object.prototype
function cardFilter(value:unknown):boolean{
 if(!keyObject(value)||!safeText(value.query))return false
 return Object.entries(value).every(([key,item])=>{
  switch(key){
   case 'query':return safeText(item)
   case 'projectSlug':case 'checkpointCode':case 'noteStatus':return optionalText(item)
   case 'state':case 'offset':return item===undefined||safeNumber(item)
   case 'hasOpenComments':return item===undefined||typeof item==='boolean'
   default:return false
  }
 })
}
function reviewFilter(value:unknown):boolean{
 if(!keyObject(value)||Object.keys(value).length!==5)return false
 return Array.isArray(value.decks)&&value.decks.every(safeText)&&
  (value.sessionId===null||safeText(value.sessionId))&&(value.conceptSlug===null||safeText(value.conceptSlug))&&
  typeof value.includeNew==='boolean'&&typeof value.newOnly==='boolean'
}
function ownerIdentity(value:unknown,owner?:string):boolean{
 if(!owner||!safeText(value))return false
 const [mode,id,generation,...extra]=value.split(':')
 return mode==='live'&&id===owner&&/^\d+$/.test(generation??'')&&!extra.length
}
/** Explicit query shapes: never allow an arbitrary prefix (especially home/workspace). */
export function isOfflineKey(key:readonly unknown[],owner?:string):key is OfflineKey {
 const [family,a,b,c]=key
 if(typeof family!=='string')return false
 if(key.length===1)return ['home','projects','decks','styles','settings','atlas','atlas-model','proposals','subjects','review-log','tasks','path-review-forecast','next-study-due'].includes(String(family))
 if(family==='tasks'&&a==='page')
  return key.length===5&&Array.isArray(b)&&b.every(status=>['backlog','in_progress','completed','cancelled'].includes(String(status)))&&
   Number.isInteger(c)&&Number(c)>=1&&Number(c)<=50&&optionalText(key[4])
 if(family==='calendar'&&(a==='blocks'||a==='entries'))
  return key.length===4&&safeText(b)&&safeText(c)
 if(family==='review-items')return key.length===2&&reviewFilter(a)
 if(family==='v7-cards'||family==='cards-page')return key.length===2&&cardFilter(a)
 if(family==='cards')return key.length===3&&safeText(a)&&optionalText(b)
 if(family==='insights')return key.length===2&&[1,7,30,90].includes(a as number)
 if(family==='path-review-forecast'||family==='next-study-due')
  return key.length>=1&&key.length<=3&&key.slice(1).every(value=>safeText(value)||safeNumber(value))
 if(family==='calendar-ranges'||family==='progress-study')
  return key.length===4&&ownerIdentity(a,owner)&&safeText(b)&&safeText(c)
 if(family==='calendar-dues')
  return (key.length===2||key.length===3&&b==='tasks')&&ownerIdentity(a,owner)
 if(family==='home'&&a==='today-day')
  return key.length===8&&b==='live'&&c===null&&!!owner&&key[4]===owner&&safeNumber(key[5])&&safeText(key[6])&&safeText(key[7])
 if(!key.every(safeText))return false
 if(key.length===2)return (family==='project'||family==='proposal')&&!!a
 if(owner&&(family==='exam'||family==='exam-attempts')&&a!==owner)return false
 if(key.length===4&&family==='exam')return key.slice(1).every(Boolean)
 if(key.length===5&&family==='exam-attempts')return key.slice(1).every(Boolean)&&/^\d+$/.test(String(key[4]))
 return key.length===3&&family==='checkpoint'&&!!a&&!!b
}
/** Auth generation is process-local; disk entries keep their owner but are
 * rekeyed to the current process when restoring a verified saved session. */
export function offlineKeyForGeneration(key:OfflineKey,owner:string,generation:number):OfflineKey{
 if(!isOfflineKey(key,owner))return key
 if(['calendar-ranges','calendar-dues','progress-study'].includes(String(key[0])))
  return [key[0],'live:'+owner+':'+generation,...key.slice(2)]
 if(key[0]==='home'&&key[1]==='today-day')return [...key.slice(0,5),generation,...key.slice(6)]
 return key
}
/** Normalize API/Push/Widget and private credential key spellings before redaction.
 * Never let snake_case, kebab-case, dots or spaces bypass the offline allowlist. */
const privateKey=(key:string):boolean=>{
 const normalized=key.replace(/[^a-z0-9]/gi,'').toLowerCase()
 // Keep the nested Life and Money projections out of the study offline snapshot.
 return normalized==='life'||normalized==='todayworkspace'||normalized==='money'||normalized.startsWith('money')||normalized==='auth'||normalized==='authscope'||normalized==='endpoint'||
  /(?:connector|secret|token|authorization|credential|subscription|pushkey|widgetkey|sessionkey|password|apikey|refreshkey|p256dh|authkey|privatekey|servicerolekey|accesskey|vapidkey)/.test(normalized)
}
const privateValue=/(?:\/functions\/v1\/mcp\/|\/mcp\/[^\s/]+|bearer\s+\S+|SENTINEL-SECRET|sb_secret_|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b)/i
/** Defense in depth for non-Settings records: only allowlisted queries, then redact. */
export function scrubOfflineData(value:unknown):unknown {
 const seen=new WeakSet<object>()
 const clean=(input:unknown,depth:number):unknown=>{
  if(depth>32)return null
  if(typeof input==='string')return privateValue.test(input)?null:input
  if(input===null||typeof input==='number'||typeof input==='boolean')return input
  if(typeof input!=='object'||input instanceof Date)return null
  if(seen.has(input))return null
  seen.add(input)
  if(Array.isArray(input)){
   const result=input.map(item=>clean(item,depth+1))
   seen.delete(input)
   return result
  }
  const result:Record<string,unknown>={}
  for(const [key,item] of Object.entries(input)){
   if(privateKey(key)||key==='__proto__')continue
   result[key]=clean(item,depth+1)
  }
  seen.delete(input)
  return result
 }
 return clean(value,0)
}
// Atlas's runtime model includes Maps and Posterior instances. Save its
// deterministic replay inputs instead of serializing those objects as JSON.
function atlasProjection(value:unknown):Record<string,unknown>|null{
 if(!keyObject(value)||!keyObject(value.model))return null
 const {facts,fit,now,research}=value.model
 if(!keyObject(facts)||!Array.isArray(facts.concepts)||!Array.isArray(facts.attempts)||
  !keyObject(fit)||!safeNumber(now)||typeof research!=='boolean')return null
 return {...value,model:{facts,fit,now,research}}
}
async function restoreAtlas(value:unknown):Promise<unknown>{
 const projection=atlasProjection(value)
 if(!projection)return undefined
 const model=projection.model as Pick<import('../../supabase/functions/_shared/adaptive/measure').MeasurementState,'facts'|'fit'|'now'|'research'>
 try{
  const {replay}=await import('../../supabase/functions/_shared/adaptive/measure')
  return {...projection,model:replay(model.facts,model.fit,model.now,{research:model.research})}
 }catch{return undefined}
}
function sizeOf(value:unknown):number{return encoder.encode(JSON.stringify(value)).byteLength}
function projectSlug(entry:OfflineEntry):string|null {
 const slug=entry.key[0]==='exam'||entry.key[0]==='exam-attempts'?entry.key[3]:
  entry.key[0]==='project'||entry.key[0]==='checkpoint'?entry.key[1]:null
 return typeof slug==='string'?slug:null
}
/** Oldest project/checkpoint entries go first; keep at most five project slugs. */
export function boundOfflineEntries(entries:OfflineEntry[],now=Date.now(),maxBytes=OFFLINE_MAX_BYTES,owner?:string):OfflineEntry[]{
 const valid=entries.filter(e=>e&&Array.isArray(e.key)&&isOfflineKey(e.key,owner)&&Number.isFinite(e.savedAt)&&e.savedAt<=now&&now-e.savedAt<=OFFLINE_MAX_AGE_MS)
  // Validate before redaction too: a tampered projection with a secret field
  // must be rejected, not silently normalized into an apparently valid record.
  .filter(e=>e.key[0]!=='settings'||isOfflineSettings(e.data))
  .map(e=>({...e,data:scrubOfflineData(e.key[0]==='atlas-model'?atlasProjection(e.data):e.data)}))
  .filter(e=>e.key[0]!=='atlas-model'||e.data!==null)
  .filter(e=>e.key[0]!=='settings'||isOfflineSettings(e.data))
 const latest=new Map<string,OfflineEntry>()
 for(const entry of valid){
  const key=hashKey(entry.key),previous=latest.get(key)
  if(!previous||entry.savedAt>=previous.savedAt)latest.set(key,entry)
 }
 let result=[...latest.values()]
 const slugs=[...new Set(result.filter(e=>projectSlug(e)).sort((a,b)=>b.savedAt-a.savedAt).map(e=>projectSlug(e)!))]
 const keep=new Set(slugs.slice(0,5))
 result=result.filter(e=>!projectSlug(e)||keep.has(projectSlug(e)!))
 const total=()=>sizeOf({v:1,savedAt:now,entries:result})
 while(result.length&&total()>maxBytes){
  const projectEntries=result.filter(e=>projectSlug(e)).sort((a,b)=>a.savedAt-b.savedAt)
  const candidate=projectEntries[0]??result.slice().sort((a,b)=>a.savedAt-b.savedAt)[0]
  result=result.filter(e=>e!==candidate)
 }
 return result
}
export function snapshotFromClient(client:QueryClient,now=Date.now(),owner?:string):OfflineSnapshot {
 const entries:OfflineEntry[]=[]
 for(const query of client.getQueryCache().findAll()){
  if(query.state.status!=='success'||query.state.isInvalidated||!isOfflineKey(query.queryKey,owner))continue
  const data=query.queryKey[0]==='settings'
   ?projectOfflineSettings(query.state.data as Settings):query.state.data
  entries.push({key:[...query.queryKey],data,savedAt:query.state.dataUpdatedAt||now})
 }
 return {v:1,savedAt:now,entries:boundOfflineEntries(entries,now,OFFLINE_MAX_BYTES,owner)}
}
/** Tab-local, bounded, redacted handoff: full-page reloads can occur before
 * an idle IndexedDB save. The next successful save merges this temporary
 * snapshot into the single permanent IndexedDB store. */
export const OFFLINE_HANDOFF_PREFIX='lemma-offline-handoff:'
function handoffStorage(storage?:Storage):Storage|null{
 try{return storage??(typeof sessionStorage==='undefined'?null:sessionStorage)}catch{return null}
}
function handoffKey(userId:string):string|null{
 return /^[-\w]{1,128}$/.test(userId)?OFFLINE_HANDOFF_PREFIX+userId:null
}
function handoffRecord(userId:string,now:number,storage?:Storage):{snapshot:OfflineSnapshot;raw:string}|null{
 const key=handoffKey(userId),store=handoffStorage(storage)
 if(!key||!store)return null
 try{
  const raw=store.getItem(key)
  if(!raw)return null
  const value=JSON.parse(raw) as Partial<OfflineSnapshot>
  if(value.v!==1||!Number.isFinite(value.savedAt)||typeof value.savedAt!=='number'||
   value.savedAt>now||now-value.savedAt>OFFLINE_MAX_AGE_MS||!Array.isArray(value.entries))return null
  return {snapshot:{v:1,savedAt:value.savedAt,entries:boundOfflineEntries(value.entries,now,OFFLINE_MAX_BYTES,userId)},raw}
 }catch{return null}
}
export function readOfflineHandoff(userId:string,now=Date.now(),storage?:Storage):OfflineSnapshot|null{
 return handoffRecord(userId,now,storage)?.snapshot??null
}
export function clearOfflineHandoff(userId:string,storage?:Storage):void{
 const key=handoffKey(userId),store=handoffStorage(storage)
 if(!key||!store)return
 try{store.removeItem(key)}catch{/* Private mode: IDB remains authoritative. */}
}
export function stageOfflineHandoff(userId:string,key:readonly unknown[],data:unknown,savedAt=Date.now(),
 now=Date.now(),storage?:Storage):void{
 const name=handoffKey(userId),store=handoffStorage(storage)
 if(!name||!store||!isOfflineKey(key,userId)||!Number.isFinite(savedAt)||savedAt>now||now-savedAt>OFFLINE_MAX_AGE_MS)return
 try{
  const prior=handoffRecord(userId,now,store)?.snapshot??null
  const serializedKey=hashKey(key)
  if(prior?.entries.some(entry=>hashKey(entry.key)===serializedKey&&entry.savedAt>=savedAt))return
  const safeData=key[0]==='settings'?projectOfflineSettings(data as Settings):data
  const next=mergeOfflineSnapshots(prior,{v:1,savedAt:now,
   entries:[{key:[...key],data:safeData,savedAt}]},now,userId)
  store.setItem(name,JSON.stringify(next))
 }catch{/* Quota/private mode: online use and IndexedDB saves continue. */}
}
function clearHandoffIfUnchanged(userId:string,raw:string):void{
 const key=handoffKey(userId),store=handoffStorage()
 if(!key||!store)return
 try{if(store.getItem(key)===raw)store.removeItem(key)}catch{/* Best effort. */}
}
function openDb(userId:string):Promise<IDBDatabase>{
 if(!userId||!/^[-\w]{1,128}$/.test(userId))return Promise.reject(Error('Invalid offline user'))
 if(typeof indexedDB==='undefined')return Promise.reject(Error('IndexedDB unavailable'))
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open(OFFLINE_DB_PREFIX+userId,1)
  let blocked=false
  req.onblocked=()=>{blocked=true;reject(Error('Offline snapshot is blocked'))}
  req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE)}
  req.onsuccess=()=>{
   // A sign-out in another tab must be able to delete this owner's database.
   // Otherwise a long-lived connection can block deleteDatabase indefinitely.
   req.result.onversionchange=()=>req.result.close()
   if(blocked){req.result.close();return}
   resolve(req.result)
  }
  req.onerror=()=>reject(req.error??Error('Cannot open offline snapshot'))
 })
}
/** Keep earlier successfully viewed routes when a navigation creates a new
 * React Query client. A full page reload must not replace the last five
 * offline projects with only the final route's query cache. */
export function mergeOfflineSnapshots(previous:unknown,current:OfflineSnapshot,now=Date.now(),owner?:string):OfflineSnapshot{
 const old=previous&&typeof previous==='object'?previous as Partial<OfflineSnapshot>:null;
 const prior=old?.v===1&&Number.isFinite(old.savedAt)&&typeof old.savedAt==='number'&&
  old.savedAt<=now&&now-old.savedAt<=OFFLINE_MAX_AGE_MS&&Array.isArray(old.entries)?old.entries:[];
 return {v:1,savedAt:now,entries:boundOfflineEntries([...prior,...current.entries],now,OFFLINE_MAX_BYTES,owner)};
}
export async function saveOfflineSnapshot(userId:string,client:QueryClient,now=Date.now(),canWrite:()=>boolean=()=>true):Promise<void>{
 if(!canWrite())return;
 // Capture before the async open: account B must never be written under A.
 const expected=clientCheckpoint(client,userId);
 // A tab-local handoff has no durable checkpoint. Never merge it into a
 // checkpointed snapshot: it could be a pre-delta copy after a crash.
 const handoff=expected?null:handoffRecord(userId,now);
 const snapshot=mergeOfflineSnapshots(handoff?.snapshot??null,snapshotFromClient(client,now,userId),now,userId);
 const db=await openDb(userId);
 try{
  if(!canWrite())return;
  await new Promise<void>((resolve,reject)=>{
   const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE);
   // Read and write in ONE transaction: two tabs cannot lose each other's
   // recent route snapshots through a read/modify/write gap.
   const req=store.get(SLOT);
   req.onsuccess=()=>{
    if(!canWrite()){tx.abort();return}
    // Compare within the transaction. A delayed save (or another tab) must
    // never restore data from before a checkpoint that it has not processed.
    if(!sameCheckpoint(checkpointOf(req.result,now),expected))return;
    store.put(withCheckpoint(mergeOfflineSnapshots(req.result,snapshot,now,userId),expected,userId),SLOT);
   };
   req.onerror=()=>tx.abort();
   tx.oncomplete=()=>resolve();
   tx.onerror=()=>reject(tx.error??Error('Cannot save offline snapshot'));
   tx.onabort=()=>canWrite()?reject(tx.error??Error('Offline snapshot transaction aborted')):resolve();
  });
  if(handoff?.raw&&canWrite())clearHandoffIfUnchanged(userId,handoff.raw);
 }finally{db.close()}
}
/** Commit the new cursor and its matching data in a single IndexedDB record.
 * Old affected rows are removed even when their queries were inactive or a
 * refetch failed. A failed write leaves the entire previous checkpoint intact.
 * A concurrent tab's newer record wins; this client can still use the feed in
 * memory, but cannot overwrite that tab's durable data. */
export async function saveOfflineCheckpoint(userId:string,client:QueryClient,cursor:number,
 affected:(key:OfflineKey)=>boolean,canWrite:()=>boolean=()=>true,now=Date.now()):Promise<boolean>{
 if(!canWrite()||!Number.isSafeInteger(cursor)||cursor<0)return false
 const expected=clientCheckpoint(client,userId)
 if(expected&&cursor<expected.cursor)return false
 const next={cursor,revision:(expected?.revision??0)+1}
 const snapshot=snapshotFromClient(client,now,userId)
 const invalidated=new Set(client.getQueryCache().findAll().filter(query=>query.state.isInvalidated||
  query.state.status!=='success').map(query=>hashKey(query.queryKey)))
 const db=await openDb(userId)
 try{
  if(!canWrite())return false
  const written=await new Promise<boolean>((resolve,reject)=>{
   const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE),req=store.get(SLOT)
   let changed=false
   req.onsuccess=()=>{
    if(!canWrite()){tx.abort();return}
    if(!sameCheckpoint(checkpointOf(req.result,now),expected))return
    const prior=mergeOfflineSnapshots(req.result,{v:1,savedAt:now,entries:[]},now,userId)
    prior.entries=prior.entries.filter(entry=>!affected(entry.key)&&!invalidated.has(hashKey(entry.key)))
    const merged=mergeOfflineSnapshots(prior,snapshot,now,userId)
    store.put(withCheckpoint(merged,next,userId),SLOT)
    changed=true
   }
   req.onerror=()=>tx.abort()
   tx.oncomplete=()=>resolve(changed)
   tx.onerror=()=>reject(tx.error??Error('Cannot checkpoint offline snapshot'))
   tx.onabort=()=>canWrite()?reject(tx.error??Error('Offline checkpoint aborted')):resolve(false)
  })
  if(written&&canWrite()){
   clientCheckpoints.set(client,{owner:userId,checkpoint:next})
   clearOfflineHandoff(userId)
   return true
  }
  return false
 }finally{db.close()}
}
export async function readOfflineSnapshot(userId:string,now=Date.now()):Promise<OfflineSnapshot|null>{
 const db=await openDb(userId)
 try{
  const value=await new Promise<unknown>((resolve,reject)=>{
   const tx=db.transaction(STORE,'readonly'),req=tx.objectStore(STORE).get(SLOT)
   req.onsuccess=()=>resolve(req.result)
   req.onerror=()=>reject(req.error??Error('Cannot read offline snapshot'))
  })
  if(!value||typeof value!=='object')return readOfflineHandoff(userId,now)
  const snapshot=value as Partial<OfflineSnapshot>
  if(snapshot.v!==1||!Number.isFinite(snapshot.savedAt)||!snapshot.savedAt||
   snapshot.savedAt>now||now-snapshot.savedAt>OFFLINE_MAX_AGE_MS||!Array.isArray(snapshot.entries))return readOfflineHandoff(userId,now)
  const saved=withCheckpoint({v:1,savedAt:snapshot.savedAt,entries:boundOfflineEntries(snapshot.entries,now,OFFLINE_MAX_BYTES,userId)},checkpointOf(snapshot,now),userId)
  if(saved.checkpoint)return saved
  const handoff=readOfflineHandoff(userId,now)
  return handoff?mergeOfflineSnapshots(saved,handoff,now,userId):saved
 }finally{db.close()}
}
export async function hydrateOfflineSnapshot(userId:string,client:QueryClient,now=Date.now(),
 options:{canHydrate?:()=>boolean;acceptKey?:(key:OfflineKey)=>boolean;mapKey?:(key:OfflineKey)=>OfflineKey}={}):Promise<number|null>{
 const snapshot=await readOfflineSnapshot(userId,now).catch(()=>readOfflineHandoff(userId,now))
 if(!snapshot||options.canHydrate?.()===false)return null
 const decoded=await Promise.all(snapshot.entries.filter(entry=>options.acceptKey?.(entry.key)!==false).map(async entry=>
  entry.key[0]==='atlas-model'?{...entry,data:await restoreAtlas(entry.data)}:entry))
 if(options.canHydrate?.()===false)return null
 const accepted=decoded.filter(entry=>entry.data!==undefined).map(entry=>({...entry,key:options.mapKey?.(entry.key)??entry.key})).sort((a,b)=>b.savedAt-a.savedAt)
 // Never adopt a newer disk cursor while keeping an older in-memory projection.
 if(snapshot.checkpoint&&!accepted.some(entry=>client.getQueryData(entry.key)!==undefined))
  clientCheckpoints.set(client,{owner:userId,checkpoint:snapshot.checkpoint})
 for(const entry of accepted){
  if(client.getQueryData(entry.key)===undefined)
   client.setQueryData(entry.key,entry.data,{updatedAt:entry.savedAt})
 }
 return snapshot.savedAt
}
const OFFLINE_OWNER_KEY='lemma-offline-owner'
/** Retire the previous owner's disk record even if the switch occurred between launches. */
export async function claimOfflineOwner(owner:string):Promise<void>{
 if(!handoffKey(owner))return
 let previous:string|null=null
 try{
  previous=localStorage.getItem(OFFLINE_OWNER_KEY)
  localStorage.setItem(OFFLINE_OWNER_KEY,owner)
 }catch{return}
 if(previous&&previous!==owner)await deleteOfflineSnapshot(previous)
}
export async function deleteOfflineSnapshot(userId:string):Promise<void>{
 clearOfflineHandoff(userId)
 try{if(localStorage.getItem(OFFLINE_OWNER_KEY)===userId)localStorage.removeItem(OFFLINE_OWNER_KEY)}catch{/* Storage unavailable. */}
 if(!userId||!/^[-\w]{1,128}$/.test(userId)||typeof indexedDB==='undefined')return
 await new Promise<void>((resolve,reject)=>{
  const req=indexedDB.deleteDatabase(OFFLINE_DB_PREFIX+userId)
  req.onsuccess=()=>resolve()
  req.onerror=()=>reject(req.error??Error('Cannot delete offline snapshot'))
  req.onblocked=()=>reject(Error('Offline snapshot is still open'))
 })
}
