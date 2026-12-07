import {expect,test,type Page} from '@playwright/test'
import {openScratch} from './helpers/scratch';
import type {TutorThreadView} from '../../src/data/tutor/manual-api'
import {encodeAuthoredDraft} from '../../src/features/tutor/writingAid/authorship'
import {liveTutorFixtureResponse,prepareLiveTutor} from './helpers/live-tutor'

function waitForStartReceipt(page:Page,endpoint:'tutor_owner_command'|'tutor_owner_ink_command',operationId:string){
 return page.waitForResponse(response=>{
  const request=response.request()
  if(!response.ok()||request.method()!=='POST'||!new URL(request.url()).pathname.endsWith('/rest/v1/rpc/'+endpoint))return false
  const command=request.postDataJSON()?.p_command
  return command?.operation==='start'&&command.operationId===operationId
 })
}

for(const queued of [false,true]){
 test(queued?'Reconnect keeps a queued answer with missing images editable':'Scratch off still blocks a restored image reference',async({page})=>{
  const {owner,cpId,payload}=await prepareLiveTutor(page)
  const thread:TutorThreadView={head:{threadId:null,lastSequence:0,pendingTurnId:null},turns:[],recoveredDrafts:[],canSubmit:true,canConnect:false}
  const starts:{endpoint:string;question:string}[]=[]
  await page.route('**/rest/v1/**',route=>{
   const request=route.request(),endpoint=new URL(request.url()).pathname.split('/rest/v1/')[1]
   if(endpoint==='rpc/tutor_thread_state')return route.fulfill({json:thread})
   if(endpoint==='rpc/tutor_owner_command'||endpoint==='rpc/tutor_owner_ink_command'){
    const {p_command:command}=request.postDataJSON()
    starts.push({endpoint,question:command.question})
    return route.fulfill({json:{operationId:command.operationId,status:'submitted'}})
   }
   return route.fulfill({json:liveTutorFixtureResponse(payload,endpoint,request.headers().accept)})
  })
  const flags='/lemma/?demo=0&flags=v7Shell,tutorThreads,'+(queued?'tutorScratch':'-tutorScratch')+'#'
  await page.goto(flags+'/settings?section=data')
  await expect(page.getByRole('heading',{name:'Data and account',exact:true})).toBeVisible()
  const key='lemma.tutor.draft:'+JSON.stringify([owner,'logic',cpId])
  const text='Keep this explanation.'
  await page.evaluate(async ({key,text,queued})=>{
   const question=text+'[[lemma-image:12345678-0123-4123-8123-123456789abc]]'
   localStorage.setItem(key+':question',question)
   if(queued)await new Promise<void>((resolve,reject)=>{
    const request=indexedDB.open('lemma-tutor-ink',1)
    request.onupgradeneeded=()=>request.result.createObjectStore('drafts')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
     const db=request.result,tx=db.transaction('drafts','readwrite')
     tx.objectStore('drafts').put({strokes:[],photos:[],width:3,accent:false,queuedText:question},key+':ink')
     tx.oncomplete=()=>{db.close();resolve()}
     tx.onabort=()=>{db.close();reject(tx.error)}
    }
   })
  },{key,text,queued})
  await page.evaluate(()=>{location.hash='/p/logic/cp/CP1/tutor'})
  await expect(page).toHaveURL(/#\/p\/logic\/cp\/CP1\/tutor$/)
  const send=page.getByRole('button',{name:'Send',exact:true}),answer=page.getByRole('textbox',{name:'Your answer',exact:true})
  if(queued){
   await expect(page.getByText('Queued answer needs its images.',{exact:false})).toBeVisible()
   await expect(answer).toHaveAttribute('aria-readonly','true')
   await page.getByRole('button',{name:'Keep as draft',exact:true}).click()
  }
  await expect(send).toBeDisabled()
  await answer.press('Control+Enter')
  expect(starts).toEqual([])
  await page.getByRole('button',{name:queued?'Remove image unavailable':'Remove image references',exact:true}).click()
  if(queued)await expect(answer).toHaveText(text)
  else await expect(answer).toHaveValue(text)
  await send.click()
  await expect.poll(()=>starts).toEqual([{endpoint:'rpc/tutor_owner_command',question:text}])
 })
}

test('Account deletion removes only that owner’s tutor ink and fences a delayed write in another tab',async({page,context})=>{
 const deletionPage=await context.newPage()
 const {owner,cpId,payload}=await prepareLiveTutor(page)
 await prepareLiveTutor(deletionPage)
 const mockRest=(target:Page)=>target.route('**/rest/v1/**',route=>{
  const request=route.request(),resource=new URL(request.url()).pathname.split('/rest/v1/')[1]
  if(resource==='rpc/tutor_thread_state')return route.fulfill({json:{head:{threadId:null,lastSequence:0,pendingTurnId:null},
   turns:[],recoveredDrafts:[],canSubmit:true,canConnect:false}})
  return route.fulfill({json:liveTutorFixtureResponse(payload,resource,request.headers().accept)})
 })
 await mockRest(page);await mockRest(deletionPage)
 await deletionPage.route('**/functions/v1/account-delete',route=>route.fulfill({json:{deleted:true}}))
 const flags='/lemma/?demo=0&flags=v7Shell,tutorThreads,tutorScratch#'
 await page.goto(flags+'/settings?section=data')
 await expect(page.getByRole('heading',{name:'Data and account',exact:true})).toBeVisible()
 const liveKey=(id:string,checkpoint:string)=>'lemma.tutor.draft:'+JSON.stringify([id,'logic',checkpoint])+':ink'
 const currentKey=liveKey(owner,cpId),priorKey=liveKey(owner,'earlier-checkpoint')
 const preserved=[liveKey(owner+'-other',cpId),'lemma.demo-tutor:'+JSON.stringify(['default','logic',cpId])+':ink'].sort()
 await page.evaluate(async ({priorKey,preserved})=>{
  await new Promise<void>((resolve,reject)=>{
   const request=indexedDB.open('lemma-tutor-ink',1)
   request.onupgradeneeded=()=>request.result.createObjectStore('drafts')
   request.onerror=()=>reject(request.error)
   request.onsuccess=()=>{
    const db=request.result,tx=db.transaction('drafts','readwrite'),store=tx.objectStore('drafts')
    const draft={strokes:[[{x:4,y:5}]],width:3,accent:false,inlineImages:true,queuedText:'Queued private answer',
     photos:[{id:'12345678-0123-4123-8123-123456789abc',kind:'photo',mimeType:'image/jpeg',blob:new Blob(['image'])}]}
    for(const key of [priorKey,...preserved])store.put(draft,key)
    tx.oncomplete=()=>{db.close();resolve()}
    tx.onabort=()=>{db.close();reject(tx.error)}
   }
  })
 },{priorKey,preserved})
 await page.evaluate(()=>{location.hash='/p/logic/cp/CP1/tutor'})
 await expect(page).toHaveURL(/#\/p\/logic\/cp\/CP1\/tutor$/)
 await page.getByRole('button',{name:'Write a question',exact:true}).click()
 await openScratch(page)
 await expect(page.getByRole('button',{name:'Pen',exact:true})).toBeEnabled()
 await page.evaluate(()=>{
  const open=IDBFactory.prototype.open
  IDBFactory.prototype.open=function(name,version){
   const request=open.call(this,name,version)
   if(name==='lemma-tutor-ink'){
    IDBFactory.prototype.open=open
    request.addEventListener('success',event=>{
     event.stopImmediatePropagation()
     window.addEventListener('release-delayed-tutor-write',()=>request.onsuccess?.call(request,event),{once:true})
     document.documentElement.dataset.tutorInkWriteHeld='true'
    },{once:true})
   }
   return request
  }
 })
 const paper=await page.getByRole('region',{name:'Drawing paper'}).boundingBox()
 await page.mouse.click(paper!.x+25,paper!.y+30)
 await expect(page.locator('html')).toHaveAttribute('data-tutor-ink-write-held','true')
 await deletionPage.goto(flags+'/settings?section=data')
 await deletionPage.getByRole('button',{name:'Delete…',exact:true}).click()
 const dialog=deletionPage.getByRole('dialog',{name:'Delete your account?',exact:true})
 await dialog.getByRole('checkbox').check()
 await dialog.getByRole('textbox').fill('DELETE MY ACCOUNT')
 await dialog.getByRole('button',{name:'Delete account permanently',exact:true}).click()
 await expect(deletionPage).toHaveURL(/#\/sign-in/)
 await page.evaluate(()=>window.dispatchEvent(new Event('release-delayed-tutor-write')))
 const retained=await page.evaluate(()=>new Promise<IDBValidKey[]>((resolve,reject)=>{
  const request=indexedDB.open('lemma-tutor-ink')
  request.onerror=()=>reject(request.error)
  request.onsuccess=()=>{
   const db=request.result,tx=db.transaction('drafts'),keys=tx.objectStore('drafts').getAllKeys()
   tx.oncomplete=()=>{db.close();resolve(keys.result)}
   tx.onabort=()=>{db.close();reject(tx.error)}
  }
 }))
 expect(retained).toEqual(preserved)
 expect(retained).not.toContain(currentKey)
})

const receiptScenarios=[
 ['saved','a confirmed attachment stays available when a newer draft in another tab still uses it'],
 ['pending','Send preserves a newer tab draft and its image while the final keystroke autosave is pending'],
 ['elapsed','Send preserves a newer tab draft and its image when the autosave runs before acknowledgement'],
 ['peer-pending','a Send receipt preserves images while the other Tutor tab is still debouncing its edit'],
 ['peer-interleaved','a Send receipt cannot erase a peer autosave racing the confirmed draft removal'],
 ['peer-open','a Tutor tab can edit both photos after the other tab confirms Send'],
 ['peer-reconciles','a Tutor tab keeps both photos when it reconciles another tab’s pending Send'],
 ['peer-loading','a Tutor tab restoring the shared draft keeps both photos through the other tab’s receipt'],
 ['peer-unmount','leaving Tutor saves a post-receipt edit and keeps both photos'],
 ['peer-close','leaving an untouched peer composer releases both submitted photos'],
 ['legacy-queued','a confirmed legacy queued answer does not reinsert its submitted photos'],
 ['legacy-peer','legacy photos stay available to a peer without reappearing in the sender’s draft'],
 ['unchanged','Send retires its own earlier saved draft and images while the final keystroke autosave is pending'],
 ['rejected','Send rejection leaves the pending draft and its images available after autosave'],
] as const
for(const [scenario,title] of receiptScenarios)test(title,async({page,context})=>{
 const {owner,cpId,threadId,payload}=await prepareLiveTutor(page)
 const reused='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',submittedOnly='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
 const legacyPeer=scenario==='legacy-peer',legacy=legacyPeer||scenario==='legacy-queued'
 const question=legacy?'Original proof':`Original proof [[lemma-image:${reused}]] [[lemma-image:${submittedOnly}]]`
 const peerPending=scenario==='peer-pending',peerLoading=scenario==='peer-loading'
 const peerInterleaved=scenario==='peer-interleaved'
 const peerUnmount=scenario==='peer-unmount',peerClose=scenario==='peer-close',peerReconciles=scenario==='peer-reconciles'
 const peerComposer=peerPending||peerInterleaved||peerLoading||peerUnmount||peerClose||peerReconciles||legacyPeer||scenario==='peer-open'
 const submittedQuestion=scenario==='saved'||peerComposer||legacy?question:'Final '+question
 const competingDraft=scenario==='saved'||scenario==='pending'||scenario==='elapsed'
 const newerQuestion=`Revised proof [[lemma-image:${reused}]]`
 const newerDraft=encodeAuthoredDraft(newerQuestion,[{start:0,end:7,text:'Revised',source:'tutor'}])
 const key='lemma.tutor.draft:'+JSON.stringify([owner,'logic',cpId])
 let thread:TutorThreadView={head:{threadId:null,pendingTurnId:null,lastSequence:0},turns:[],recoveredDrafts:[],canSubmit:true,canConnect:false}
 let sentQuestion:string|undefined,sentOperation:string|undefined,refreshedAfterReceipt=false,peerRefreshedAfterReceipt=false,release!:()=>void
 const receipt=new Promise<void>(resolve=>{release=resolve})
 await page.route('**/storage/v1/**',route=>route.fulfill({json:{}}))
 const mockRest=(target:Page)=>target.route('**/rest/v1/**',async route=>{
  const request=route.request(),path=new URL(request.url()).pathname.split('/rest/v1/')[1]
  if(path==='rpc/tutor_thread_state'){
   if(target===page&&thread.turns.length)refreshedAfterReceipt=true
   if(target!==page&&thread.turns.length)peerRefreshedAfterReceipt=true
   return route.fulfill({json:thread})
  }
  if((target===page||peerReconciles)&&path==='rpc/tutor_owner_ink_command'){
   const {p_command:command,p_attachments:attachments}=request.postDataJSON()
   if(target===page){sentQuestion=command.question;sentOperation=command.operationId;await receipt}
   else expect(command.operationId).toBe(sentOperation)
   if(scenario==='rejected')return route.fulfill({json:{status:'turn-pending',operationId:command.operationId}})
   thread={...thread,head:{threadId,pendingTurnId:command.operationId,lastSequence:1},turns:[{
    id:command.operationId,threadId,sequence:1,version:1,status:'awaiting-tutor',
    snapshot:{question:command.question,selectedContext:[],attachments},
   }]}
   return route.fulfill({json:{status:'submitted',operationId:command.operationId}})
  }
  return route.fulfill({json:liveTutorFixtureResponse(payload,path,request.headers().accept)})
 })
 await mockRest(page)
 const flags='/lemma/?demo=0&flags=v7Shell,tutorThreads,tutorScratch#'
 await page.goto(flags+'/settings?section=data')
 await expect(page.getByRole('heading',{name:'Data and account',exact:true})).toBeVisible()
 const originalPhotos=await page.evaluate(async ({key,question,ids,legacy})=>{
  const canvas=document.createElement('canvas')
  canvas.width=2;canvas.height=2
  const ctx=canvas.getContext('2d')!
  const photos=[]
  for(const [index,id] of ids.entries()){
   ctx.fillStyle=index?'blue':'red';ctx.fillRect(0,0,2,2)
   const blob=await new Promise<Blob>(resolve=>canvas.toBlob(value=>resolve(value!)))
   photos.push({id,kind:'photo',mimeType:'image/png',blob})
  }
  localStorage.setItem(key+':question',question)
  await new Promise<void>((resolve,reject)=>{
   const request=indexedDB.open('lemma-tutor-ink',1)
   request.onupgradeneeded=()=>request.result.createObjectStore('drafts')
   request.onerror=()=>reject(request.error)
   request.onsuccess=()=>{
    const db=request.result,tx=db.transaction('drafts','readwrite')
    tx.objectStore('drafts').put({strokes:[],photos,width:3,accent:false,...(legacy?{queuedText:question}:{inlineImages:true})},key+':ink')
    tx.oncomplete=()=>{db.close();resolve()}
    tx.onabort=()=>{db.close();reject(tx.error)}
   }
  })
  return Promise.all(photos.map(async ({id,blob})=>({id,bytes:[...new Uint8Array(await blob.arrayBuffer())]})))
 },{key,question,ids:[reused,submittedOnly],legacy})
 await page.evaluate(()=>{location.hash='/p/logic/cp/CP1/tutor'})
 if(legacy)await expect.poll(()=>sentQuestion).toBe(submittedQuestion)
 const newerTab=await context.newPage()
 try {
  const peerAnswer=newerTab.getByRole('textbox',{name:'Your answer',exact:true})
  if(peerComposer){
   await prepareLiveTutor(newerTab)
   await mockRest(newerTab)
   if(peerLoading)await newerTab.addInitScript(()=>{
    const open=IDBFactory.prototype.open
    IDBFactory.prototype.open=function(name,version){
     const request=open.call(this,name,version)
     if(name==='lemma-tutor-ink'){
      IDBFactory.prototype.open=open
      request.addEventListener('success',event=>{
       event.stopImmediatePropagation()
       window.addEventListener('restore-tutor-images',()=>request.onsuccess?.call(request,event),{once:true})
       document.documentElement.dataset.tutorInkRestoreHeld='true'
      },{once:true})
     }
     return request
    }
   })
   await newerTab.goto(flags+'/p/logic/cp/CP1/tutor')
   if(peerLoading)await expect(newerTab.locator('html')).toHaveAttribute('data-tutor-ink-restore-held','true')
   else if(legacyPeer)await expect(newerTab.getByRole('button',{name:'Keep as draft',exact:true})).toBeVisible()
   else await expect(peerAnswer.getByRole('button',{name:'View photo',exact:true})).toHaveCount(2)
  }else{
   await newerTab.route('**/tutor-draft-fixture',route=>route.fulfill({contentType:'text/html',body:'<html></html>'}))
   await newerTab.goto('/tutor-draft-fixture')
  }
  await page.bringToFront()
  const send=page.getByRole('button',{name:'Send',exact:true})
  const storedQuestion=()=>newerTab.evaluate(key=>localStorage.getItem(key+':question'),key)
  const storedPhotos=()=>newerTab.evaluate(async key=>{
   const photos=await new Promise<{id:string;blob:Blob}[]>((resolve,reject)=>{
    const request=indexedDB.open('lemma-tutor-ink')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
     const db=request.result,tx=db.transaction('drafts'),stored=tx.objectStore('drafts').get(key+':ink')
     tx.oncomplete=()=>{db.close();resolve(stored.result.photos)}
     tx.onabort=()=>{db.close();reject(tx.error)}
    }
   })
   return Promise.all(photos.map(async ({id,blob})=>({id,bytes:[...new Uint8Array(await blob.arrayBuffer())]})))
  },key)
  if(!legacy)await expect(send).toBeEnabled()
  if(!legacy&&(scenario==='saved'||peerComposer))await send.click()
  if(!legacy&&scenario!=='saved'&&!peerComposer){
   const answer=page.getByRole('textbox',{name:'Your answer',exact:true})
   const now=Date.now()
   await page.clock.install({time:now})
   await page.clock.pauseAt(now+1000)
   await answer.press('Control+Home')
   await page.keyboard.insertText('Final ')
   await expect(answer).toContainText('Final Original proof')
   await answer.press('Control+Enter')
  }
  await expect.poll(()=>sentQuestion).toBe(submittedQuestion)
  expect(await storedQuestion()).toBe(question)
  async function editPeer() {
   await newerTab.bringToFront()
   const now=Date.now()
   await newerTab.clock.install({time:now})
   await newerTab.clock.pauseAt(now+1000)
   await peerAnswer.press('Control+Home')
   await newerTab.keyboard.insertText('Revised ')
   await expect(peerAnswer).toContainText('Revised Original proof')
  }
  if(peerPending||peerInterleaved){
   await editPeer()
   expect(await storedQuestion()).toBe(question)
  }
  if(peerInterleaved){
   await page.evaluate(draftKey=>{
    const remove=Storage.prototype.removeItem
    const locks=navigator.locks,request=locks.request
    let finishRemoval:(()=>void)|undefined,unblock!:()=>void
    const removing=new Promise<void>(resolve=>{unblock=resolve})
    locks.request=((name:string,...args:unknown[])=>{
     const change=args.at(-1)
     if(name===draftKey&&typeof change==='function')args[args.length-1]=async (lock:Lock|null)=>{
      const result=change(lock)
      if(finishRemoval)await removing
      return result
     }
     return Reflect.apply(request,locks,[name,...args])
    }) as typeof request
    Storage.prototype.removeItem=function(this:Storage,name:string){
     if(this===localStorage&&name===draftKey){
      Storage.prototype.removeItem=remove
      // Hold the storage deletion after comparison without releasing its real browser lock.
      finishRemoval=()=>remove.call(this,name)
      document.documentElement.dataset.tutorDraftRemoval='held'
      return
     }
     remove.call(this,name)
    }
    window.addEventListener('finish-tutor-draft-removal',()=>{
     finishRemoval?.()
     locks.request=request
     unblock()
    },{once:true})
   },key+':question')
  }
  if(competingDraft)await newerTab.evaluate(({key,newerDraft})=>localStorage.setItem(key+':question',newerDraft),{key,newerDraft})
  if(scenario==='elapsed')await page.clock.runFor(600)
  if(peerReconciles){
   const peerReceipt=waitForStartReceipt(newerTab,'tutor_owner_ink_command',sentOperation!)
   await newerTab.bringToFront()
   await newerTab.evaluate(()=>window.dispatchEvent(new Event('focus')))
   await peerReceipt
   await expect.poll(()=>peerRefreshedAfterReceipt).toBe(true)
   // The sender's response is still held while the peer applies the receipt.
   await expect.poll(storedQuestion).toBeNull()
   await expect(peerAnswer.getByRole('button',{name:'View photo',exact:true})).toHaveCount(2)
  }
  release()
  if(peerInterleaved){
   await expect(page.locator('html')).toHaveAttribute('data-tutor-draft-removal','held')
   await newerTab.clock.runFor(600)
   await expect.poll(()=>newerTab.evaluate(async ({draftKey,edited})=>{
    if(localStorage.getItem(draftKey)===edited)return true
    const {pending}=await navigator.locks.query()
    return pending?.some(lock=>lock.name===draftKey)??false
   },{draftKey:key+':question',edited:'Revised '+question})).toBe(true)
   await page.evaluate(()=>window.dispatchEvent(new Event('finish-tutor-draft-removal')))
  }
  if(legacy){
   await expect.poll(()=>refreshedAfterReceipt).toBe(true)
   const answer=page.getByRole('textbox',{name:'Your answer',exact:true})
   await expect(answer).toBeVisible()
   await expect(answer.getByRole('button',{name:'View photo',exact:true})).toHaveCount(0)
   await expect.poll(storedPhotos).toEqual(legacyPeer?originalPhotos:[])
   if(legacyPeer){
    await newerTab.bringToFront()
    await newerTab.evaluate(()=>window.dispatchEvent(new Event('focus')))
    await expect(peerAnswer.getByRole('button',{name:'View photo',exact:true})).toHaveCount(2)
    await newerTab.reload()
    await expect(peerAnswer).toContainText(question)
    await expect(peerAnswer.getByRole('button',{name:'View photo',exact:true})).toHaveCount(2)
    await expect.poll(storedPhotos).toEqual(originalPhotos)
    await expect(answer.getByRole('button',{name:'View photo',exact:true})).toHaveCount(0)
   }else expect(await storedQuestion()).toBeNull()
   return
  }
  if(peerComposer){
   await expect.poll(()=>refreshedAfterReceipt).toBe(true)
   if(!peerInterleaved)expect(await storedQuestion()).toBeNull()
   await expect.poll(storedPhotos).toEqual(originalPhotos)
   if(peerLoading)await newerTab.evaluate(()=>window.dispatchEvent(new Event('restore-tutor-images')))
   if(!peerPending&&!peerInterleaved&&!peerClose)await editPeer()
   if(peerUnmount||peerClose){
    expect(await storedQuestion()).toBeNull()
    await newerTab.evaluate(()=>{location.hash='/settings?section=data'})
    await expect(newerTab.getByRole('heading',{name:'Data and account',exact:true})).toBeVisible()
   }else if(!peerInterleaved)await newerTab.clock.runFor(600)
   if(!peerClose){
    await expect.poll(storedQuestion).toBe('Revised '+question)
    await newerTab.clock.resume()
    // The paused read fixture belongs to the first document only.
    const restored=peerLoading?await context.newPage():newerTab
    try {
     if(peerLoading){await prepareLiveTutor(restored);await mockRest(restored)}
     if(peerLoading||peerUnmount)await restored.goto(flags+'/p/logic/cp/CP1/tutor')
     else await restored.reload()
     const restoredAnswer=restored.getByRole('textbox',{name:'Your answer',exact:true})
     await expect(restoredAnswer).toContainText('Revised Original proof')
     await expect(restoredAnswer.getByRole('button',{name:'View photo',exact:true})).toHaveCount(2)
    } finally {if(peerLoading)await restored.close()}
   }
  }
  if(scenario==='rejected'){
   await expect(page.getByText('The question was not saved. Your draft was kept.',{exact:true})).toBeVisible()
   await page.clock.runFor(600)
  }
  const peerEdited=peerComposer&&!peerClose
  const expectedQuestion=peerEdited?'Revised '+question:competingDraft?newerDraft:scenario==='rejected'?submittedQuestion:null
  const expectedPhotos=competingDraft?originalPhotos.slice(0,1):scenario==='rejected'||peerEdited?originalPhotos:[]
  await expect.poll(async()=>({question:await storedQuestion(),photos:await storedPhotos()}))
   .toEqual({question:expectedQuestion,photos:expectedPhotos})
  if(scenario==='pending'||scenario==='unchanged'){
   await page.clock.runFor(600)
   expect(await storedQuestion()).toBe(expectedQuestion)
  }
 } finally {
  if(peerInterleaved)await page.evaluate(()=>window.dispatchEvent(new Event('finish-tutor-draft-removal'))).catch(()=>{})
  release();await newerTab.close()
 }
})

const peerDraftScenarios=[
 ['fresh','a fresh Tutor edit saves after another tab confirms Send'],
 ['pending','a pending Tutor edit saves when another tab confirms Send of the old draft'],
 ['unchanged','Tutor autosave leaves a confirmed answer cleared when its pending text is unchanged'],
 ['peer-saved','Tutor autosaves a new edit started after another tab saves a draft'],
 ['closed-pending','Tutor recovers an edit when its tab closes before the autosave can acquire the lock'],
 ['closed-peer','Tutor keeps a newer peer autosave when reopening after a blocked tab closes'],
] as const
for(const [scenario,title] of peerDraftScenarios){
 test(title,async({page,context})=>{
  const {owner,cpId,threadId,payload}=await prepareLiveTutor(page)
  const other=await context.newPage()
  const key='lemma.tutor.draft:'+JSON.stringify([owner,'logic',cpId])+':question'
  const original='Shared old answer.',fresh='A newer unsent proof.',peerDraft='An answer saved in the other tab.'
  const flags='/lemma/?demo=0&flags=v7Shell,tutorThreads,-tutorScratch#'
  const tutor=flags+'/p/logic/cp/CP1/tutor'
  const closes=scenario==='closed-pending'||scenario==='closed-peer'
  let thread:TutorThreadView={head:{threadId:null,pendingTurnId:null,lastSequence:0},turns:[],recoveredDrafts:[],canSubmit:true,canConnect:false}
  let sentQuestion:string|undefined,release!:()=>void
  const receipt=new Promise<void>(resolve=>{release=resolve})
  const mockRest=(target:Page)=>target.route('**/rest/v1/**',async route=>{
   const request=route.request(),path=new URL(request.url()).pathname.split('/rest/v1/')[1]
   if(path==='rpc/tutor_thread_state')return route.fulfill({json:thread})
   if(target===other&&path==='rpc/tutor_owner_command'){
    const {p_command:command}=request.postDataJSON()
    sentQuestion=command.question
    await receipt
    thread={...thread,head:{threadId,pendingTurnId:command.operationId,lastSequence:1},turns:[{
     id:command.operationId,threadId,sequence:1,version:1,status:'awaiting-tutor',
     snapshot:{question:command.question,selectedContext:[]},
    }]}
    return route.fulfill({json:{status:'submitted',operationId:command.operationId}})
   }
   return route.fulfill({json:liveTutorFixtureResponse(payload,path,request.headers().accept)})
  })
  try {
   await prepareLiveTutor(other)
   await Promise.all([mockRest(page),mockRest(other)])
   await page.bringToFront()
   await page.goto(flags+'/settings?section=data')
   await expect(page.getByRole('heading',{name:'Data and account',exact:true})).toBeVisible()
   await page.evaluate(({key,original})=>localStorage.setItem(key,original),{key,original})
   await page.goto(tutor)
   const answer=page.getByRole('textbox',{name:'Your answer',exact:true})
   await expect(answer).toHaveValue(original)
   await other.bringToFront()
   await other.goto(tutor)
   const peerAnswer=other.getByRole('textbox',{name:'Your answer',exact:true})
   await expect(peerAnswer).toHaveValue(original)
   const stored=()=>page.evaluate(key=>localStorage.getItem(key),key)
   if(scenario==='peer-saved'){
    await peerAnswer.fill(peerDraft)
    await expect.poll(stored).toBe(peerDraft)
   }else if(!closes){
    await other.getByRole('button',{name:'Send',exact:true}).click()
    await expect.poll(()=>sentQuestion).toBe(original)
   }
   await page.bringToFront()
   const now=Date.now()
   await page.clock.install({time:now})
   await page.clock.pauseAt(now+1000)
   if(closes){
    await other.evaluate(key=>{
     let release!:()=>void
     const held=new Promise<void>(resolve=>{release=resolve})
     window.addEventListener('release-tutor-draft-close-lock',release,{once:true})
     void navigator.locks.request(key,()=>{
      document.documentElement.dataset.tutorDraftCloseLock='held'
      return held
     })
    },key)
    await expect(other.locator('html')).toHaveAttribute('data-tutor-draft-close-lock','held')
    await answer.fill(fresh)
    expect(await stored()).toBe(original)
    await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide')))
    const pendingClosingWrites=()=>other.evaluate(async name=>{
     const {held,pending}=await navigator.locks.query()
     const holder=held?.find(lock=>lock.name===name)
     return pending?.filter(lock=>lock.name===name&&lock.clientId!==holder?.clientId).length??0
    },key)
    await expect.poll(pendingClosingWrites).toBeGreaterThan(0)
    await page.close()
    // Chromium can report the page closed before its queued request is discarded.
    await expect.poll(pendingClosingWrites).toBe(0)
    const peerStored=()=>other.evaluate(key=>localStorage.getItem(key),key)
    expect(await peerStored()).toBe(original)
    // The paused clock belongs to the browser context and survives the closed tab.
    await other.clock.resume()
    await other.evaluate(()=>window.dispatchEvent(new Event('release-tutor-draft-close-lock')))
    if(scenario==='closed-peer'){
     await peerAnswer.fill(peerDraft)
     await expect.poll(peerStored).toBe(peerDraft)
    }
    await other.reload()
    const expected=scenario==='closed-peer'?peerDraft:fresh
    await expect(peerAnswer).toHaveValue(expected)
    await expect.poll(peerStored).toBe(expected)
    return
   }
   if(scenario==='pending'||scenario==='unchanged'){
    await answer.fill(fresh)
    if(scenario==='unchanged')await answer.fill(original)
    expect(await stored()).toBe(original)
   }
   if(scenario!=='peer-saved'){
    release()
    await expect.poll(stored).toBeNull()
   }
   if(scenario==='fresh'||scenario==='peer-saved')await answer.fill(fresh)
   expect(await stored()).toBe(scenario==='peer-saved'?peerDraft:null)
   await page.clock.runFor(600)
   const expected=scenario==='unchanged'?null:fresh
   expect(await stored()).toBe(expected)
   await page.clock.resume()
   await page.reload()
   await expect(answer).toHaveValue(expected??'')
  } finally {release();await other.close()}
 })
}

for(const entry of ['chat','Pad'] as const){
 test('signed-in '+entry+' warns when attaching a source page to a saved draft exceeds storage quota',async({page})=>{
  const {owner,cpId,projectId,payload}=await prepareLiveTutor(page)
  const refId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',short='Logic notes'
  const excerpt='A statement and its converse are different implications.'
  const source={kind:'source',refId,page:1,version:'1',excerpt}
  const checkpoint=(payload.checkpoints as Record<string,unknown>[])[0]
  checkpoint.source_id=refId
  payload.sources=[{id:refId,user_id:owner,project_id:projectId,short,title:short,kind:'notes'}]
  payload['rpc/tutor_thread_state']={head:{threadId:null,pendingTurnId:null,lastSequence:0},turns:[],recoveredDrafts:[],canSubmit:true,canConnect:false}
  payload['rpc/tutor_source_preview']=source
  await page.route('**/rest/v1/**',route=>{
   const request=route.request(),resource=new URL(request.url()).pathname.split('/rest/v1/')[1]
   return route.fulfill({json:liveTutorFixtureResponse(payload,resource,request.headers().accept)})
  })
  const draftKey='lemma.tutor.draft:'+JSON.stringify([owner,'logic',cpId])
  await page.addInitScript(key=>{
   const setItem=Storage.prototype.setItem
   Storage.prototype.setItem=function(name,value){
    if(this===localStorage&&name===key)throw new DOMException('Storage full','QuotaExceededError')
    setItem.call(this,name,value)
   }
  },draftKey+':source')

  const chat=entry==='chat'
  await page.goto('/lemma/?demo=0&flags=v7Shell,padLocal,tutorThreads,-tutorScratch#'+(chat?'/p/logic/cp/CP1/tutor':'/pad?path=logic&checkpoint=CP1'))
  const tutor=page.getByRole(chat?'main':'dialog',{name:'Checkpoint tutor'})
  if(chat)await tutor.getByRole('button',{name:'Write a question',exact:true}).click()
  else await page.getByRole('button',{name:'Open checkpoint tutor',exact:true}).click()
  const question=tutor.getByRole('textbox',{name:chat?'Your answer':'Question',exact:true})
  const text='Can I reverse this implication?'
  await question.fill(text)
  const warning=/draft.*may be lost on reload/i
  await expect(tutor.getByRole('alert').filter({hasText:warning})).toHaveCount(0)

  if(chat){
   await tutor.getByRole('button',{name:'Attach context',exact:true}).click()
  }
  const context=chat?page.getByRole('dialog',{name:'Context for your tutor'}):tutor
  await context.getByText('Add a page from '+short,{exact:true}).click()
  await context.getByRole('button',{name:'Preview page'}).click()
  await context.getByRole('button',{name:'Add source excerpt'}).click()
  await expect(context.getByRole('region',{name:'Attached source excerpt'})).toContainText(excerpt)
  expect(await page.evaluate(key=>[localStorage.getItem(key+':question'),localStorage.getItem(key+':source')],draftKey)).toEqual([text,null])
  const alert=context.getByRole('alert').filter({hasText:warning})
  await expect(alert).toBeVisible()
  await context.getByRole('button',{name:'Remove source excerpt'}).click()
  await expect(alert).toHaveCount(0)
  if(chat)await context.getByRole('button',{name:'Close',exact:true}).click()
  await expect(question).toHaveValue(text)
 })
}

test('live checkpoint restores a lost acknowledgement, accepts a reviewed paste and opens its exact card proposal',async({page})=>{
 const {owner,cpId,threadId,projectId,proposalId,payload}=await prepareLiveTutor(page)
 let thread:TutorThreadView={head:{threadId:null,pendingTurnId:null,lastSequence:0},turns:[],recoveredDrafts:[],canSubmit:true,canConnect:false}
 let startCount=0
 let startCommand:({operationId:string}&Record<string,unknown>)|undefined
 const errors:string[]=[]
 page.on('pageerror',error=>errors.push(error.message))
 await page.route('**/rest/v1/**',async route=>{
  const request=route.request(),path=new URL(request.url()).pathname.split('/rest/v1/')[1]
  if(path.startsWith('rpc/tutor_')){
   const args=request.postDataJSON()
   expect([args.p_owner,args.p_slug,args.p_checkpoint]).toEqual([owner,'logic',cpId])
   // N228: the tutor's questionnaires on this thread (none in this fixture).
   if(path==='rpc/tutor_questionnaire_state')return route.fulfill({json:[]})
   if(path==='rpc/tutor_followup_state')return route.fulfill({json:[]})
   if(path==='rpc/tutor_thread_state')return route.fulfill({json:thread})
   const c=args.p_command
   if(c.operation==='start'){
    startCount++
    if(startCount===1){
     startCommand=c
     const turn={id:c.operationId,threadId,sequence:1,status:'awaiting-tutor' as const,version:1,snapshot:{question:c.question,selectedContext:[]}}
     thread={...thread,head:{threadId,pendingTurnId:turn.id,lastSequence:1},turns:[turn]}
     return route.abort('failed') // The request committed; the browser did not receive its receipt.
    }
    expect(c).toEqual(startCommand);return route.fulfill({json:{status:'submitted',operationId:c.operationId}})
   }
   const turn=thread.turns[0]
   if(c.operation==='manual'){
    expect(c.body).toBe('A reviewed paste.')
    thread={...thread,head:{...thread.head,pendingTurnId:null},turns:[{...turn,status:'completed',version:2,
     finalReply:{body:c.body,turnId:turn.id,messageId:c.messageId,provenance:{kind:'manual-import',label:'Imported by you'},citations:[],suggestions:[]}}]}
    return route.fulfill({json:{status:'completed',operationId:c.operationId}})
   }
   if(c.operation==='suggest_card'&&turn.status==='completed'){
    const first={id:'77777777-7777-4777-8777-777777777777',kind:'card',project_id:projectId,user_id:owner,origin:'other',
     status:'pending',created_at:'2026-10-01',payload:{type:'basic',kind:'other',front:'Earlier unrelated card',back:'Earlier answer'}}
    payload.proposals=[first,{...first,id:proposalId,created_at:'2026-10-02',payload:{...first.payload,front:c.front,back:c.back}}]
    thread={...thread,turns:[{...turn,finalReply:{...turn.finalReply,suggestions:[{kind:'card',proposalId,intentId:'suggestion',status:'pending',summary:'From a reviewed tutor reply'}]}}]}
    return route.fulfill({json:{status:'proposed',operationId:c.operationId}})
   }
   return route.fulfill({status:400,json:{code:'22023'}})
  }
  let result=payload[path]??[]
  if(request.headers()['accept']?.includes('vnd.pgrst.object')&&Array.isArray(result))result=result[0]??null
  return route.fulfill({json:result})
 })
 await page.goto('/lemma/?demo=0&flags=v7Shell,padLocal,tutorThreads,-tutorScratch#/pad?path=logic&checkpoint=CP1')
 const open=page.getByRole('button',{name:'Open checkpoint tutor'})
 await open.click()
 const dialog=page.getByRole('dialog',{name:'Checkpoint tutor'})
 await dialog.getByLabel('Question',{exact:true}).fill('Can I reverse this implication?')
 await dialog.getByRole('button',{name:'Save question',exact:true}).click()
 await expect(dialog.getByRole('region',{name:'Pending tutor submission'})).toContainText('Can I reverse this implication?')
 // The saved conversation can display the handoff before the replay is confirmed.
 const replayedReceipt=waitForStartReceipt(page,'tutor_owner_command',startCommand!.operationId)
 await page.reload()
 await open.click()
 await replayedReceipt
 await expect(dialog.getByLabel('Text for your tutor')).toHaveValue('Can I reverse this implication?')
 await expect(dialog.getByRole('button',{name:'Check for reply',exact:true})).toBeEnabled()
 await expect(dialog.getByRole('region',{name:'Pending tutor submission'})).toHaveCount(0)
 expect(startCount).toBe(2)
 await dialog.getByLabel('Paste reply').fill('A reviewed paste.')
 await dialog.getByRole('button',{name:'Preview import'}).click()
 await expect(dialog.getByRole('region',{name:'Import preview'})).toContainText('A reviewed paste.')
 await dialog.getByRole('button',{name:'Confirm import'}).click()
 const result=dialog.getByRole('article',{name:'Imported reply'})
 await expect(result.getByRole('heading',{name:'Imported by you'})).toBeVisible()
 // N227: Make a card is an icon under the reply; its fields are in a sheet.
 await expect(result.getByRole('group',{name:'Reply actions'}).getByRole('button').nth(0)).toHaveAccessibleName('Copy reply')
 await expect(result.getByRole('group',{name:'Reply actions'}).getByRole('button').nth(3)).toHaveAccessibleName('Make a card')
 await result.getByRole('button',{name:'Make a card',exact:true}).click()
 const cardSheet=page.getByRole('dialog',{name:'Make a card'})
 await cardSheet.getByLabel('Front').fill('Is the converse always true?')
 await cardSheet.getByLabel('Back').fill('It needs a separate proof.')
 await cardSheet.getByRole('button',{name:'Propose card'}).click()
 await expect(result.getByRole('link',{name:'Review proposal'})).toHaveAttribute('href',new RegExp('/proposals[?]card='+proposalId+'$'))
 await result.getByRole('link',{name:'Review proposal'}).click()
 await expect(page.locator('[data-proposal="'+proposalId+'"]')).toContainText('Is the converse always true?')
 expect(errors).toEqual([])
})

const savedThread=(threadId:string):TutorThreadView=>({
 head:{threadId,pendingTurnId:null,lastSequence:1},canSubmit:false,canConnect:false,recoveredDrafts:[],
 turns:[{id:'saved-turn',threadId,sequence:1,version:2,status:'completed',snapshot:{question:'Previously saved question',selectedContext:[]},
  finalReply:{turnId:'saved-turn',messageId:'saved-reply',body:'Previously confirmed answer',provenance:{kind:'manual-import',label:'Imported by you'},citations:[],suggestions:[]}}],
})

test('a focused device refreshes deletions in all loaded Tutor history pages',async({page:writer,browser,baseURL})=>{
 const device=await browser.newContext({baseURL})
 try {
  const reader=await device.newPage()
  const {threadId,payload}=await prepareLiveTutor(writer)
  await prepareLiveTutor(reader)
  const seed=savedThread(threadId), turns:TutorThreadView['turns']=[1,2,3].map(sequence=>({
   id:'history-turn-'+sequence,threadId,sequence,version:2,status:'completed',
   snapshot:{question:'History question '+sequence,selectedContext:[]},
   finalReply:{turnId:'history-turn-'+sequence,messageId:'history-reply-'+sequence,body:'History answer '+sequence,
    provenance:{kind:'manual-import',label:'Imported by you'},citations:[],suggestions:[]},
  }))
  let deleted=false
  const readerCursors:(number|null)[]=[]
  for(const target of [writer,reader]){
   await target.route('**/rest/v1/**',route=>{
    const request=route.request(),resource=new URL(request.url()).pathname.split('/rest/v1/')[1]
    if(resource==='rpc/tutor_thread_state'){
     const cursor=request.postDataJSON().p_before as number|null
     if(target===reader)readerCursors.push(cursor)
     const sequence=cursor===null?3:cursor-1,turn=turns[sequence-1]
     return route.fulfill({json:{...seed,head:{...seed.head,lastSequence:3},canSubmit:true,
      before:sequence>1?sequence:null,turns:[sequence===1&&deleted?{...turn,questionDeleted:true}:turn]}})
    }
    if(resource==='rpc/tutor_delete_messages'){
     expect(target).toBe(writer)
     expect(request.postDataJSON().p_messages).toEqual([{kind:'question',id:'history-turn-1'}])
     deleted=true
     return route.fulfill({json:true})
    }
    return route.fulfill({json:liveTutorFixtureResponse(payload,resource,request.headers().accept)})
   })
   await target.goto('/lemma/?demo=0&flags=v7Shell,tutorThreads#/p/logic/cp/CP1/tutor')
   const load=target.getByRole('button',{name:'Load earlier questions'})
   await load.click()
   await expect(target.getByText('History question 2',{exact:true})).toBeVisible()
   await load.click()
   await expect(target.getByText('History question 1',{exact:true})).toBeVisible()
  }
  await writer.locator('[data-tutor-message="question:history-turn-1"]').press('Space')
  await writer.getByRole('group',{name:'Selected messages'}).getByRole('button',{name:'Delete',exact:true}).click()
  await writer.getByRole('dialog',{name:'Delete this message?'}).getByRole('button',{name:'Delete',exact:true}).click()
  await expect(writer.getByText('History question 1',{exact:true})).toHaveCount(0)
  // Distinct browser contexts do not share the writer's local deletion cache.
  readerCursors.length=0
  await reader.bringToFront()
  await reader.evaluate(()=>dispatchEvent(new Event('focus')))
  await expect.poll(()=>readerCursors).toContain(null)
  await expect(reader.getByText('History question 1',{exact:true})).toHaveCount(0)
  await expect(reader.getByText('History answer 1',{exact:true})).toBeVisible()
  await expect(reader.getByText('History question 2',{exact:true})).toBeVisible()
  await expect(reader.getByText('History question 3',{exact:true})).toBeVisible()
 }finally {await device.close()}
})

test('global hold keeps owner history and receipt recovery available without submitting new work',async({page})=>{
 const {owner,cpId,threadId,payload}=await prepareLiveTutor(page,false)
 const state=savedThread(threadId),receipts:string[]=[],writes:unknown[]=[]
 const committed={operation:'start',operationId:'77777777-7777-4777-8777-777777777777',expectedVersion:0,question:'Previously saved question'}
 const unconfirmed={operation:'start',operationId:'88888888-8888-4888-8888-888888888888',expectedVersion:1,question:'Never submitted question'}
 await page.addInitScript(({owner,cpId,committed,unconfirmed})=>{
  const key=JSON.stringify([owner,'logic',cpId])
  for(const command of [committed,unconfirmed])localStorage.setItem('lemma.tutor.pending.v1:'+key+':'+command.operationId,JSON.stringify(command))
  localStorage.setItem('lemma.tutor.draft:'+key+':question','A later unsent question')
 },{owner,cpId,committed,unconfirmed})
 await page.route('**/rest/v1/**',async route=>{
  const request=route.request(),path=new URL(request.url()).pathname.split('/rest/v1/')[1]
  if(path==='rpc/tutor_thread_state')return route.fulfill({json:state})
  if(path==='rpc/tutor_owner_receipt'){
   const args=request.postDataJSON(),command=args.p_command
   expect([args.p_owner,args.p_slug,args.p_checkpoint]).toEqual([owner,'logic',cpId])
   receipts.push(command.operationId)
   return route.fulfill({json:{operationId:command.operationId,status:command.operationId===committed.operationId?'submitted':'unconfirmed'}})
  }
  if(path==='rpc/tutor_owner_command'){writes.push(request.postDataJSON());return route.fulfill({status:503,json:{code:'55000'}})}
  let data=payload[path]??[]
  if(request.headers()['accept']?.includes('vnd.pgrst.object')&&Array.isArray(data))data=data[0]??null
  return route.fulfill({json:data})
 })
 await page.goto('/lemma/?demo=0&flags=v7Shell,tutorThreads,-tutorScratch#/p/logic/cp/CP1/tutor')
 const tutor=page.getByRole('main',{name:'Checkpoint tutor'})
 await expect(tutor.getByRole('article',{name:'Imported reply'})).toContainText('Previously confirmed answer')
 const draft=tutor.getByRole('textbox',{name:'Your answer'})
 await expect(draft).toHaveValue('A later unsent question')
 await expect(draft).toHaveJSProperty('readOnly',true)
 await expect(tutor.getByRole('region',{name:'Pending tutor submission'})).toContainText('Never submitted question')
 await expect(tutor.getByRole('button',{name:'Send',exact:true})).toBeDisabled()
 await expect(tutor.getByRole('button',{name:'Make a card',exact:true})).toHaveCount(0)
 await tutor.getByRole('button',{name:'Check saved receipt'}).click()
 await expect(tutor.getByRole('alert')).toContainText('No saved receipt was found')
 expect(receipts).toContain(committed.operationId);expect(receipts).toContain(unconfirmed.operationId)
 expect(writes).toEqual([])
 const retained=await page.evaluate(({owner,cpId,operationId})=>localStorage.getItem('lemma.tutor.pending.v1:'+JSON.stringify([owner,'logic',cpId])+':'+operationId),{owner,cpId,operationId:unconfirmed.operationId})
 expect(JSON.parse(retained!)).toEqual(unconfirmed)
})

test('a previously available checkpoint reopens its confirmed conversation offline in recovery-only mode',async({page,context})=>{
 const {threadId,payload}=await prepareLiveTutor(page)
 const saved=savedThread(threadId)
 const state:TutorThreadView={...saved,head:{threadId,pendingTurnId:'pending-turn',lastSequence:2},canSubmit:true,canConnect:true,
  turns:[...saved.turns,{id:'pending-turn',threadId,sequence:2,version:1,status:'awaiting-tutor',snapshot:{question:'A sealed pending question',selectedContext:[]}}]}
 let offline=false
 const writes:unknown[]=[]
 await page.route('**/rest/v1/**',async route=>{
  const request=route.request(),path=new URL(request.url()).pathname.split('/rest/v1/')[1]
  if(offline)return route.abort('internetdisconnected')
  if(path==='rpc/tutor_thread_state')return route.fulfill({json:state})
  if(path==='rpc/tutor_owner_command'){writes.push(request.postDataJSON());return route.fulfill({status:503,json:{code:'55000'}})}
  let data=payload[path]??[]
  if(request.headers()['accept']?.includes('vnd.pgrst.object')&&Array.isArray(data))data=data[0]??null
  return route.fulfill({json:data})
 })
 await page.goto('/lemma/?demo=0&flags=v7Shell,padLocal,tutorThreads,-tutorScratch#/pad?path=logic&checkpoint=CP1')
 const open=page.getByRole('button',{name:'Open checkpoint tutor'}),dialog=page.getByRole('dialog',{name:'Checkpoint tutor'})
 await open.click()
 await expect(dialog.getByRole('article',{name:'Imported reply'})).toContainText('Previously confirmed answer')
 await dialog.getByRole('button',{name:'Close',exact:true}).click()
 offline=true;await context.setOffline(true)
 await open.click()
 await expect(dialog.getByRole('status').filter({hasText:'Offline.'})).toBeVisible()
 await expect(dialog.getByRole('article',{name:'Imported reply'})).toContainText('Previously confirmed answer')
 await expect(dialog.getByLabel('Text for your tutor')).toHaveValue('A sealed pending question')
 await expect(dialog.getByRole('button',{name:'Preview import'})).toHaveCount(0)
 await expect(dialog.getByRole('button',{name:'Create a connector grant for this question'})).toHaveCount(0)
 await expect(dialog.getByRole('button',{name:'Cancel question',exact:true})).toHaveCount(0)
 expect(writes).toEqual([])
})
