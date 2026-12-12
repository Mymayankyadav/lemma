import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {authGeneration,publishAuth} from '../../../src/data/authBoundary'
import {openLiveManualTutor} from '../../../src/data/tutor/live-manual'
import {emptyInk,readInkDraft,writeInkDraft} from '../../../src/data/tutor/ink-storage'
import {holdTutorDraftImages,readTutorDraft,readTutorDraftImageHolds,recoverTutorDraftWrite,rememberTutorDraftWrite,removeDeletedOwnerTutorData,removeTutorDraftIf,tutorLocalScopeActive,tutorOwnerDeleted,tutorStorageOwner,withTutorDraftLock,writeTutorLocal} from '../../../src/data/tutor/local-storage'
import type {TutorThreadView} from '../../../src/data/tutor/manual-api'

const mocks=vi.hoisted(()=>({mode:'live',rpc:vi.fn()}))
vi.mock('../../../src/data/mode',()=>({getMode:()=>mocks.mode}))
vi.mock('../../../src/data/live/client',()=>({liveClient:()=>({rpc:mocks.rpc})}))
let owner:string,sequence=0
const tuple=(id=owner,path='path',checkpoint='cp')=>JSON.stringify([id,path,checkpoint])
const keys=(id=owner)=>[
 'lemma.tutor.confirmed.v1:'+tuple(id),
 'lemma.tutor.pending.v1:'+tuple(id)+':operation',
 'lemma.tutor.connector.v1:'+tuple(id)+':turn',
 ...['question','context','source','attached-local','reply:turn','followup'].map(field=>'lemma.tutor.draft:'+tuple(id)+':'+field),
 'lemma.tutor.draft:'+tuple(id)+':question:pending-images:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 'lemma.tutor.draft:'+tuple(id)+':question:open-images:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
 'lemma.tutor.draft:'+tuple(id)+':question:pending-write:cccccccc-cccc-4ccc-8ccc-cccccccccccc',
 'lemma.tutor.draft:'+tuple(id,'input','preferences')+':input-assist',
 'lemma.tutor.pending.v1:'+tuple(id)+':image-receipt:confirmed-operation',
]
const saved:TutorThreadView={head:{threadId:'thread',lastSequence:1,pendingTurnId:null},canSubmit:true,canConnect:false,
 turns:[{id:'turn',threadId:'thread',sequence:1,version:2,status:'cancelled',snapshot:{question:'Private question',selectedContext:[]}}],recoveredDrafts:[]}
const ok=(data:unknown)=>({data,error:null,status:200})
beforeEach(()=>{
 localStorage.clear();sessionStorage.clear();mocks.mode='live';mocks.rpc.mockReset()
 owner='deleted-tutor-owner-'+(++sequence);publishAuth(null);publishAuth({id:owner})
})
afterEach(()=>{vi.restoreAllMocks();publishAuth(null)})

describe('owner-scoped tutor local cleanup',()=>{
 it('opens an interrupted write, retains its image and promotes only its exact revision',async()=>{
  const scope={ownerId:owner,generation:authGeneration()},key=keys()[3]
  const image='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',answer='Recent draft [[lemma-image:'+image+']]'
  localStorage.setItem(key,'Original answer')
  const journal=rememberTutorDraftWrite(scope,key,'Original answer',answer)
  const other=rememberTutorDraftWrite(scope,key,'Different baseline','A different draft')
  const request=vi.fn(async (_name:string,change:()=>unknown)=>change())
  vi.stubGlobal('navigator',{locks:{request}})
  try {
   expect(localStorage.getItem(key)).toBe('Original answer')
   expect(readTutorDraft(key)).toBe(answer)
   expect(readTutorDraftImageHolds(key)).toContain(image)
   expect(await recoverTutorDraftWrite(scope,key)).toBe(answer)
   expect(request.mock.calls[0][0]).toBe(key)
   expect(localStorage.getItem(key)).toBe(answer)
   expect(localStorage.getItem(journal)).toBeNull()
   expect(localStorage.getItem(other)).not.toBeNull()
  } finally {vi.unstubAllGlobals()}
 })
 it('keeps a newer peer value when a closed tab left a write against an older baseline',async()=>{
  const scope={ownerId:owner,generation:authGeneration()},key=keys()[3]
  localStorage.setItem(key,'Original answer')
  const journal=rememberTutorDraftWrite(scope,key,'Original answer','Closing edit')
  localStorage.setItem(key,'Newer peer answer')
  vi.stubGlobal('navigator',{locks:{request:async (_name:string,change:()=>unknown)=>change()}})
  try {
   expect(readTutorDraft(key)).toBe('Newer peer answer')
   expect(await recoverTutorDraftWrite(scope,key)).toBe('Newer peer answer')
   expect(localStorage.getItem(key)).toBe('Newer peer answer')
   expect(localStorage.getItem(journal)).not.toBeNull()
  } finally {vi.unstubAllGlobals()}
 })
 it('preserves an autosave that requests the draft lock during receipt comparison',async()=>{
  const scope={ownerId:owner,generation:authGeneration()},key=keys()[3]
  localStorage.setItem(key,'Confirmed answer')
  let held=false
  const waiting:(()=>void)[]=[]
  const request=(_key:string,change:()=>unknown)=>new Promise((resolve,reject)=>{
   const run=()=>{
    held=true
    try {resolve(change())} catch(error){reject(error)}
    finally {held=false;waiting.shift()?.()}
   }
   if(held)waiting.push(run)
   else run()
  })
  vi.stubGlobal('navigator',{locks:{request}})
  try {
   let autosave:Promise<void>|undefined
   await expect(removeTutorDraftIf(scope,key,saved=>{
    autosave=withTutorDraftLock(scope,key,()=>writeTutorLocal(scope,key,'Newer answer'))
    expect(localStorage.getItem(key)).toBe('Confirmed answer')
    return saved==='Confirmed answer'
   })).resolves.toBe(true)
   await autosave
   expect(localStorage.getItem(key)).toBe('Newer answer')
  } finally {vi.unstubAllGlobals()}
 })
 it.each(['Original answer',null])('BUG2103 does not promote a conflicting close journal from %s after a peer receipt',async baseline=>{
  const scope={ownerId:owner,generation:authGeneration()},key=keys()[3]
  if(baseline!==null)localStorage.setItem(key,baseline)
  const journal=rememberTutorDraftWrite(scope,key,baseline,'Closing edit')
  localStorage.setItem(key,'Newer peer answer')
  vi.stubGlobal('navigator',{locks:{request:async (_name:string,change:()=>unknown)=>change()}})
  try {
   expect(await removeTutorDraftIf(scope,key,saved=>saved==='Newer peer answer')).toBe(true)
   expect(readTutorDraft(key)).toBeNull()
   expect(await recoverTutorDraftWrite(scope,key)).toBeNull()
   expect(localStorage.getItem(key)).toBeNull()
   expect(JSON.parse(localStorage.getItem(journal)!)).toMatchObject({baseline,value:'Closing edit',superseded:true})
  } finally {vi.unstubAllGlobals()}
 })
 it('BUG2103 still recovers a later close edit based on the answer that was just confirmed',async()=>{
  const scope={ownerId:owner,generation:authGeneration()},key=keys()[3]
  localStorage.setItem(key,'Confirmed answer')
  const journal=rememberTutorDraftWrite(scope,key,'Confirmed answer','Later edit')
  vi.stubGlobal('navigator',{locks:{request:async (_name:string,change:()=>unknown)=>change()}})
  try {
   expect(await removeTutorDraftIf(scope,key,saved=>saved==='Confirmed answer')).toBe(true)
   expect(await recoverTutorDraftWrite(scope,key)).toBe('Later edit')
   expect(localStorage.getItem(key)).toBe('Later edit')
   expect(localStorage.getItem(journal)).toBeNull()
  } finally {vi.unstubAllGlobals()}
 })
 it('checks account generation after waiting for the lock shared by a draft save and a receipt',async()=>{
  const scope={ownerId:owner,generation:authGeneration()},key=keys()[3]
  localStorage.setItem(key,'Original answer')
  let unlock!:()=>void
  const held=new Promise<void>(resolve=>{unlock=resolve})
  const request=vi.fn(async (_name:string,run:()=>unknown)=>{await held;return run()})
  vi.stubGlobal('navigator',{locks:{request}})
  try {
   const save=withTutorDraftLock(scope,key,()=>writeTutorLocal(scope,key,'Later answer'))
   const receipt=removeTutorDraftIf(scope,key,saved=>saved==='Original answer')
   expect(request.mock.calls.map(([name])=>name)).toEqual([key,key])
   publishAuth(null);publishAuth({id:owner})
   unlock()
   for(const pending of [save,receipt])await expect(pending).rejects.toThrow('account changed')
   expect(localStorage.getItem(key)).toBe('Original answer')
  } finally {vi.unstubAllGlobals()}
 })
 it('keeps the persisted copy when no cross-tab lock is available for a receipt',async()=>{
  const scope={ownerId:owner,generation:authGeneration()},key=keys()[3]
  localStorage.setItem(key,'Original answer')
  vi.stubGlobal('navigator',{})
  try {
   expect(await removeTutorDraftIf(scope,key,saved=>saved==='Original answer')).toBe(false)
   expect(localStorage.getItem(key)).toBe('Original answer')
  } finally {vi.unstubAllGlobals()}
 })
 it('removes every live tutor record for the exact owner and preserves other owners and demo storage',async()=>{
  const removed=[...keys(),'lemma.tutor.draft:'+tuple(owner,'a]:"\\path','c:p]')+':reply:turn:two']
  const retained=[...keys(owner+'-other'),...keys('other'),
   'lemma.demo-tutor:'+tuple()+':question','unrelated:'+owner]
  for(const key of [...removed,...retained])localStorage.setItem(key,'private content')
  sessionStorage.setItem('lemma.demo-tutor:'+tuple()+':question','demo content')
  expect(await removeDeletedOwnerTutorData(owner,authGeneration())).toBe(true)
  for(const key of removed)expect(localStorage.getItem(key)).toBeNull()
  for(const key of retained)expect(localStorage.getItem(key)).toBe('private content')
  expect(sessionStorage.getItem('lemma.demo-tutor:'+tuple()+':question')).toBe('demo content')
  expect(tutorOwnerDeleted(owner)).toBe(true)
  expect(tutorOwnerDeleted('other')).toBe(false)
 })
 it('parses quoted tuple delimiters but never treats malformed or unrelated keys as an owner match',async()=>{
  const unusual='owner]:"\\with:separators'
  expect(tutorStorageOwner('lemma.tutor.pending.v1:'+tuple(unusual,'p]',':c')+':op')).toBe(unusual)
  const malformed=['lemma.tutor.confirmed.v1:'+tuple()+':extra',
   'lemma.tutor.pending.v1:'+tuple()+':','lemma.tutor.connector.v1:'+tuple()+':','lemma.tutor.draft:'+tuple()+':reply:',
   'lemma.tutor.draft:'+tuple()+':question:pending-images:bad-id',
   'lemma.tutor.draft:'+tuple()+':input-assist','lemma.tutor.draft:'+tuple()+':unknown','lemma.tutor.draft:'+JSON.stringify([owner,'path'])+':question',
   'lemma.tutor.draft:'+JSON.stringify([owner,{path:'path'},'cp'])+':question',
   'lemma.tutor.draft:["'+owner+'",broken]:question','lemma.demo-tutor:'+tuple()+':question']
  for(const key of malformed){expect(tutorStorageOwner(key)).toBeNull();localStorage.setItem(key,'keep')}
  await removeDeletedOwnerTutorData(owner,authGeneration())
  for(const key of malformed)expect(localStorage.getItem(key)).toBe('keep')
 })
 it('combines active pending images from multiple tabs for only the exact draft',()=>{
  const question='lemma.tutor.draft:'+tuple()+':question',now=Date.now()
  const marker=question+':pending-images:'
  const record=(expiresAt:number,ids:string[])=>JSON.stringify({expiresAt,ids})
  localStorage.setItem(marker+'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',record(now+60_000,['kept','shared']))
  localStorage.setItem(marker+'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',record(now+60_000,['shared','latest']))
  localStorage.setItem(marker+'cccccccc-cccc-4ccc-8ccc-cccccccccccc',record(now-1,['expired']))
  localStorage.setItem(marker+'malformed',record(now+60_000,['invalid holder']))
  localStorage.setItem('lemma.tutor.draft:'+tuple(owner,'other path')+':question:pending-images:'+
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',record(now+60_000,['unrelated']))
  expect(readTutorDraftImageHolds(question)?.sort()).toEqual(['kept','latest','shared'])
 })
 it('protects an opening composer and keeps live image holds independent of time and checkpoint',()=>{
  const scope={ownerId:owner,generation:authGeneration()}
  const question='lemma.tutor.draft:'+tuple()+':question'
  const otherQuestion='lemma.tutor.draft:'+tuple(owner,'other path')+':question'
  const open=holdTutorDraftImages(scope,question),other=holdTutorDraftImages(scope,otherQuestion)
  expect(readTutorDraftImageHolds(question)).toBeNull()
  open.keep(['one','two']);other.keep(['other'])
  vi.spyOn(Date,'now').mockReturnValue(Date.now()+2*24*60*60_000)
  expect(readTutorDraftImageHolds(question)).toEqual(['one','two'])
  expect(readTutorDraftImageHolds(otherQuestion)).toEqual(['other'])
  open.close();other.close()
  expect(readTutorDraftImageHolds(question)).toEqual([])
 })
 it.each(['different owner','new generation','demo mode'])('does nothing for a stale deletion scope: %s',async kind=>{
  const generation=authGeneration(),stored=keys()
  for(const key of stored)localStorage.setItem(key,'keep')
  if(kind==='different owner')publishAuth({id:'other'})
  if(kind==='new generation'){publishAuth(null);publishAuth({id:owner})}
  if(kind==='demo mode')mocks.mode='demo'
  expect(await removeDeletedOwnerTutorData(owner,generation)).toBe(false)
  expect(tutorOwnerDeleted(owner)).toBe(false)
  for(const key of stored)expect(localStorage.getItem(key)).toBe('keep')
 })
 it('keeps the deletion fence and tries the remaining keys when an individual removal fails',async()=>{
  const [blocked,...removed]=keys(),remove=Storage.prototype.removeItem
  for(const key of [blocked,...removed])localStorage.setItem(key,'content')
  vi.spyOn(Storage.prototype,'removeItem').mockImplementation(function(this:Storage,key:string){
   if(key===blocked)throw new DOMException('Storage is unavailable','SecurityError')
   remove.call(this,key)
  })
  expect(await removeDeletedOwnerTutorData(owner,authGeneration())).toBe(false)
  expect(localStorage.getItem(blocked)).toBe('content')
  for(const key of removed)expect(localStorage.getItem(key)).toBeNull()
  expect(tutorLocalScopeActive({ownerId:owner,generation:authGeneration()})).toBe(false)
 })
 it('retries a full-store deletion marker after removing the owner content',async()=>{
  const stored=keys()[0],set=Storage.prototype.setItem
  localStorage.setItem(stored,'content')
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(function(this:Storage,key:string,value:string){
   if(key.startsWith('lemma.tutor.deleted.v1:')&&this.getItem(stored)!==null)throw new DOMException('Full','QuotaExceededError')
   set.call(this,key,value)
  })
  expect(await removeDeletedOwnerTutorData(owner,authGeneration())).toBe(true)
  expect(localStorage.getItem('lemma.tutor.deleted.v1:'+JSON.stringify(owner))).toBe('1')
 })
 it('reports a missing durable fence while blocking same-tab writes when browser storage rejects it',async()=>{
  const key=keys()[0],scope={ownerId:owner,generation:authGeneration()},set=Storage.prototype.setItem
  localStorage.setItem(key,'content')
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(function(this:Storage,key:string,value:string){
   if(key.startsWith('lemma.tutor.deleted.v1:'))throw new DOMException('Denied','SecurityError')
   set.call(this,key,value)
  })
  expect(await removeDeletedOwnerTutorData(owner,scope.generation)).toBe(false)
  expect(localStorage.getItem(key)).toBeNull()
  expect(()=>writeTutorLocal(scope,key,'late private content')).toThrow('account changed')
  expect(localStorage.getItem(key)).toBeNull()
 })
 it('honors a deletion marker from another tab and cannot write across owner scopes',()=>{
  const scope={ownerId:owner,generation:authGeneration()},key=keys()[0]
  expect(()=>writeTutorLocal(scope,keys('other')[0],'wrong owner')).toThrow('account changed')
  localStorage.setItem('lemma.tutor.deleted.v1:'+JSON.stringify(owner),'1')
  expect(()=>writeTutorLocal(scope,key,'late')).toThrow('account changed')
  expect(localStorage.getItem(key)).toBeNull()
 })
 it('removes a cross-tab late write even when deletion occurs between its guard and the storage write',()=>{
  const scope={ownerId:owner,generation:authGeneration()},key=keys()[0],set=Storage.prototype.setItem
  vi.spyOn(Storage.prototype,'setItem').mockImplementation(function(this:Storage,storageKey:string,value:string){
   if(storageKey===key)set.call(this,'lemma.tutor.deleted.v1:'+JSON.stringify(owner),'1')
   set.call(this,storageKey,value)
  })
  expect(()=>writeTutorLocal(scope,key,'late')).toThrow('account changed')
  expect(localStorage.getItem(key)).toBeNull()
 })
 it.each(['read','write'])('rejects an IndexedDB %s before and after an account generation changes during open',async kind=>{
  const scope={ownerId:owner,generation:authGeneration(),pathId:'path',checkpointId:'cp'}
  const db={transaction:vi.fn(),close:vi.fn()}
  const request:{result:typeof db;onsuccess?:()=>void}={result:db}
  const open=vi.fn(()=>request)
  vi.stubGlobal('indexedDB',{open})
  try {
   const access=()=>kind==='read'?readInkDraft(scope):writeInkDraft(scope,emptyInk)
   const pending=access()
   expect(open).toHaveBeenCalledTimes(1)
   publishAuth(null);publishAuth({id:owner})
   request.onsuccess!()
   await expect(pending).rejects.toThrow('account changed')
   expect(db.transaction).not.toHaveBeenCalled()
   expect(db.close).toHaveBeenCalledOnce()
   await expect(access()).rejects.toThrow('account changed')
   expect(open).toHaveBeenCalledTimes(1)
  } finally {vi.unstubAllGlobals()}
 })
 it('rejects an in-flight conversation read after deletion without recreating its confirmed cache',async()=>{
  let resolve!:(value:unknown)=>void
  mocks.rpc.mockReturnValue(new Promise(done=>{resolve=done}))
  const api=openLiveManualTutor({ownerId:owner,generation:authGeneration(),pathId:'path',checkpointId:'cp'})
  const read=api.resume()
  await removeDeletedOwnerTutorData(owner,authGeneration())
  resolve(ok(saved))
  await expect(read).rejects.toThrow('account changed')
  expect(localStorage.getItem(keys()[0])).toBeNull()
  await expect(api.resume()).rejects.toThrow('account changed')
  expect(mocks.rpc).toHaveBeenCalledTimes(1)
 })
 it('removes a pending submission and rejects its late receipt and any further writes after deletion',async()=>{
  let resolve!:(value:unknown)=>void
  mocks.rpc.mockReturnValue(new Promise(done=>{resolve=done}))
  const api=openLiveManualTutor({ownerId:owner,generation:authGeneration(),pathId:'path',checkpointId:'cp'})
  const submission=api.submit('operation',{question:'Private question',selectedContext:[]},0)
  expect(localStorage.getItem(keys()[1])).toContain('Private question')
  await removeDeletedOwnerTutorData(owner,authGeneration())
  resolve(ok({operationId:'operation',status:'submitted'}))
  await expect(submission).rejects.toThrow('account changed')
  await expect(api.submit('later',{question:'Late question',selectedContext:[]},0)).rejects.toThrow('account changed')
  for(const key of keys())expect(localStorage.getItem(key)).toBeNull()
  expect(mocks.rpc).toHaveBeenCalledTimes(1)
 })
})
