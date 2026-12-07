import {expect,test} from '@playwright/test'
import type {TutorThreadView} from '../../src/data/tutor/manual-api'
import type {TutorAttachment} from '../../src/data/tutor/attachment-types'
import {liveTutorFixtureResponse,prepareLiveTutor} from './helpers/live-tutor'

for(const scenario of ['expired-metadata','server-rejection','lost-receipt','fresh-upload-fails'] as const){
 test('retrying a retained tutor image: '+scenario,async({page})=>{
  const {owner,cpId,threadId,payload}=await prepareLiveTutor(page)
  const old='12345678-0123-4123-8123-123456789abc'
  const text='Before [[lemma-image:'+old+']] after.'
  const key='lemma.tutor.draft:'+JSON.stringify([owner,'logic',cpId])
  const bytes=[...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ZkAAAAASUVORK5CYII=','base64')]
  const uploads:string[]=[]
  const starts:{question:string;operationId:string;attachments:TutorAttachment[]}[]=[]
  let expired=false, committed=false
  let thread:TutorThreadView={head:{threadId:null,lastSequence:0,pendingTurnId:null},turns:[],recoveredDrafts:[],canSubmit:true,canConnect:false}
  await page.route('**/storage/v1/**',async route=>{
   const request=route.request(),path=new URL(request.url()).pathname,id=path.split('/').at(-1)!
   if(path.includes('/object/info/')){
    if(id!==old)return route.fulfill({status:404,json:{message:'Object not found'}})
    return route.fulfill({json:{size:bytes.length,created_at:scenario==='expired-metadata'?'2020-01-01T00:00:00Z':new Date().toISOString()}})
   }
   if(request.method()==='POST'&&path.includes('/object/tutor-ink/')){
    uploads.push(id)
    expect(request.postDataBuffer()?.includes(Buffer.from(bytes))).toBe(true)
    if(expired&&id===old)return route.fulfill({status:409,json:{statusCode:'409',error:'Duplicate',message:'The resource already exists'}})
    if(expired&&scenario==='fresh-upload-fails')return route.fulfill({status:503,json:{message:'Offline'}})
    return route.fulfill({json:{Key:'tutor-ink/'+owner+'/'+id}})
   }
   return route.fulfill({body:Buffer.from(bytes),contentType:'image/png'})
  })
  await page.route('**/rest/v1/**',route=>{
   const request=route.request(),endpoint=new URL(request.url()).pathname.split('/rest/v1/')[1]
   if(endpoint==='rpc/tutor_thread_state')return route.fulfill({json:thread})
   if(endpoint==='rpc/tutor_owner_ink_command'){
    const {p_command:command,p_attachments:attachments}=request.postDataJSON()
    const start={question:command.question,operationId:command.operationId,attachments:attachments as TutorAttachment[]}
    starts.push(start)
    if(!expired)return route.fulfill({status:409,json:{code:'40001',message:'The turn changed'}})
    if(attachments[0].id===old)return route.fulfill({status:400,json:{code:'22023',message:'Tutor image is unavailable'}})
    expect(attachments).toHaveLength(1)
    expect(command.question).toBe(text.replace(old,attachments[0].id))
    if(committed){
     expect(start).toEqual(starts.at(-2))
     return route.fulfill({json:{status:'submitted',operationId:command.operationId}})
    }
    committed=true
    thread={...thread,head:{threadId,lastSequence:1,pendingTurnId:command.operationId},turns:[{
     id:command.operationId,threadId,sequence:1,version:1,status:'awaiting-tutor',
     snapshot:{question:command.question,selectedContext:[],attachments},
    }]}
    if(scenario==='lost-receipt')return route.abort('failed')
    return route.fulfill({json:{status:'submitted',operationId:command.operationId}})
   }
   return route.fulfill({json:liveTutorFixtureResponse(payload,endpoint,request.headers().accept)})
  })
  const flags='/lemma/?demo=0&flags=v7Shell,tutorThreads,tutorScratch#'
  await page.goto(flags+'/settings?section=data')
  await expect(page.getByRole('heading',{name:'Data and account',exact:true})).toBeVisible()
  await page.evaluate(async({key,text,old,bytes})=>{
   localStorage.setItem(key+':question',text)
   await new Promise<void>((resolve,reject)=>{
    const request=indexedDB.open('lemma-tutor-ink',1)
    request.onupgradeneeded=()=>request.result.createObjectStore('drafts')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
     const db=request.result,tx=db.transaction('drafts','readwrite')
     tx.objectStore('drafts').put({strokes:[],width:3,accent:false,inlineImages:true,
      photos:[{id:old,kind:'photo',mimeType:'image/png',blob:new Blob([Uint8Array.from(bytes)],{type:'image/png'})}]},key+':ink')
     tx.oncomplete=()=>{db.close();resolve()}
     tx.onabort=()=>{db.close();reject(tx.error)}
    }
   })
  },{key,text,old,bytes})
  await page.evaluate(()=>{location.hash='/p/logic/cp/CP1/tutor'})
  const answer=page.getByRole('textbox',{name:'Your answer',exact:true})
  const send=page.getByRole('button',{name:'Send',exact:true})
  await expect(answer.getByRole('button',{name:'View photo',exact:true})).toBeVisible()
  await expect(send).toBeEnabled()
  await send.click()
  await expect(page.getByRole('alert')).toContainText('The turn changed')
  expect(uploads).toEqual([old])
  expect(starts).toHaveLength(1)
  await expect(answer.getByRole('button',{name:'View photo',exact:true})).toBeVisible()
  expired=true
  await send.click()
  if(scenario==='fresh-upload-fails'){
   await expect.poll(()=>uploads.length).toBe(3)
   await expect(page.getByRole('alert')).toBeVisible()
   await expect(answer.getByRole('button',{name:'View photo',exact:true})).toBeVisible()
   await expect(answer).toContainText('Before')
   expect(await page.evaluate(key=>localStorage.getItem(key+':question'),key)).toBe(text)
   const retained=await page.evaluate(async key=>{
    const photos=await new Promise<{id:string;blob:Blob}[]>((resolve,reject)=>{
     const request=indexedDB.open('lemma-tutor-ink')
     request.onerror=()=>reject(request.error)
     request.onsuccess=()=>{
      const db=request.result,tx=db.transaction('drafts'),get=tx.objectStore('drafts').get(key+':ink')
      tx.oncomplete=()=>{db.close();resolve(get.result.photos)}
      tx.onabort=()=>{db.close();reject(tx.error)}
     }
    })
    return Promise.all(photos.map(async({id,blob})=>({id,bytes:[...new Uint8Array(await blob.arrayBuffer())]})))
   },key)
   expect(retained).toEqual([{id:old,bytes}])
   expect(committed).toBe(false)
   return
  }
  await expect.poll(()=>committed).toBe(true)
  if(scenario==='lost-receipt'){
   await expect(page.getByRole('region',{name:'Pending tutor submission'})).toBeVisible()
   await page.reload()
   await expect.poll(()=>starts.length).toBe(4)
  }
  expect(uploads).toHaveLength(3)
  expect(uploads.slice(0,2)).toEqual([old,old])
  expect(uploads[2]).not.toBe(old)
  expect(starts.at(-1)?.attachments[0].id).toBe(uploads[2])
  expect(starts.length).toBe(scenario==='expired-metadata'?2:scenario==='lost-receipt'?4:3)
  await expect(page.getByText('Before',{exact:false}).first()).toBeVisible()
  await expect.poll(()=>page.evaluate(key=>localStorage.getItem(key+':question'),key)).toBe(null)
  await expect(answer.getByRole('button',{name:'View photo',exact:true})).toHaveCount(0)
 })
}
