import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {localTutorAnswer,remapTutorImageReferences,submitTutorImages,uploadTutorImage} from '../../../src/data/tutor/ink-storage'
import {TutorImageUnavailableError} from '../../../src/data/tutor/attachment-types'

const {upload,info}=vi.hoisted(()=>({upload:vi.fn(),info:vi.fn()}))
vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live',getDemoProfile:()=> 'default'}))
vi.mock('../../../src/data/env',()=>({supabaseUrl:'https://tutor-test.invalid',supabasePublishableKey:'test-key'}))
vi.mock('@supabase/supabase-js',()=>({
 createClient:()=>({auth:{onAuthStateChange:()=>{}},storage:{from:()=>({upload,info})}}),
}))
const image={id:'12345678-0123-4123-8123-123456789abc',kind:'photo' as const,mimeType:'image/jpeg' as const,blob:new Blob(['photo bytes'])}
const duplicate=new Error('The resource already exists')
const serverReadAt='2026-12-07T12:00:00Z'

beforeEach(()=>{upload.mockReset();info.mockReset();vi.useFakeTimers();vi.setSystemTime(new Date(serverReadAt))})
afterEach(()=>vi.useRealTimers())

describe('tutor duplicate image upload',()=>{
 it('does not accept a same-size object beyond the 24-hour binding window as ready',async()=>{
  upload.mockResolvedValue({error:duplicate})
  info.mockResolvedValue({error:null,data:{size:image.blob.size,createdAt:'2026-12-06T11:59:59Z'}})
  await expect(uploadTutorImage('owner',image,()=>{},serverReadAt)).rejects.toThrow(/image upload is unavailable/i)
  expect(upload).toHaveBeenCalledWith('owner/'+image.id,image.blob,{contentType:image.mimeType,upsert:false})
 })
 it('accepts a recent matching immutable object',async()=>{
  upload.mockResolvedValue({error:duplicate})
  info.mockResolvedValue({error:null,data:{size:image.blob.size,createdAt:'2026-12-06T12:00:01Z'}})
  await expect(uploadTutorImage('owner',image,()=>{},serverReadAt)).resolves.toEqual({id:image.id,kind:image.kind,mimeType:image.mimeType})
  expect(upload).toHaveBeenCalledTimes(1)
 })

 it('keeps an eligible upload when the browser clock runs ahead of the server',async()=>{
  vi.setSystemTime(new Date('2026-12-07T12:02:00Z'))
  upload.mockResolvedValue({error:duplicate})
  info.mockResolvedValue({error:null,data:{size:image.blob.size,createdAt:'2026-12-06T12:01:00Z'}})
  const remember=vi.fn()
  const result=await submitTutorImages('owner',[image],{},()=>{},remember,async attachments=>attachments,serverReadAt)
  expect(result[0].id).toBe(image.id)
  expect(upload).toHaveBeenCalledTimes(1)
  expect(remember).not.toHaveBeenCalled()
 })
})

describe('bounded image upload recovery',()=>{
 it('persists a fresh upload alias before re-uploading the exact bytes',async()=>{
  let aliases:Record<string,string>={}
  upload.mockImplementation(async(path:string,blob:Blob,options:unknown)=>{
   expect(blob).toBe(image.blob)
   expect(options).toEqual({contentType:image.mimeType,upsert:false})
   if(path==='owner/'+image.id)return {error:duplicate}
   expect(aliases[path.split('/')[1]]).toBe(image.id)
   return {error:null}
  })
  info.mockResolvedValue({error:null,data:{size:image.blob.size,createdAt:'2026-12-06T11:59:59Z'}})
  const remember=vi.fn(async(value:Record<string,string>)=>{aliases=value})
  const result=await submitTutorImages('owner',[image],{},()=>{},remember,async(attachments,ids)=>({attachments,ids}),serverReadAt)
  expect(remember).toHaveBeenCalledTimes(1)
  expect(upload).toHaveBeenCalledTimes(2)
  expect(result.attachments[0].id).not.toBe(image.id)
  expect(result.ids.get(image.id)).toBe(result.attachments[0].id)
 })

 it('renews a rejected attachment set once with stable prose, order and authorship offsets',async()=>{
  const second={...image,id:'12345678-0123-4123-8123-123456789abd',blob:new Blob(['second photo'])}
  const question='Before [[lemma-image:'+image.id+']] and [[lemma-image:'+second.id+']] after'
  const acceptedSpans=[{start:0,end:6,text:'Before',source:'tutor' as const}]
  upload.mockResolvedValue({error:null})
  let aliases:Record<string,string>={},submits=0
  const result=await submitTutorImages('owner',[image,second],{},()=>{},async value=>{aliases=value},async(attachments,ids)=>{
   if(++submits===1)throw new TutorImageUnavailableError()
   return {question:remapTutorImageReferences(question,ids),attachments,acceptedSpans}
  })
  expect(submits).toBe(2)
  expect(upload.mock.calls.map(call=>call[1])).toEqual([image.blob,second.blob,image.blob,second.blob])
  expect(result.question).not.toBe(question)
  expect(result.question).toHaveLength(question.length)
  expect(localTutorAnswer({strokes:[],width:3,accent:false,photos:[image,second],uploadAliases:aliases},result)).toEqual({
   question,acceptedSpans,attachments:[image,second].map(({id,kind,mimeType})=>({id,kind,mimeType})),
  })
 })

 it('stops after a second rejection and reuses the persisted alias on a later Send',async()=>{
  upload.mockResolvedValue({error:null})
  let aliases:Record<string,string>={}
  const remember=vi.fn(async(value:Record<string,string>)=>{aliases=value})
  const submit=vi.fn(async()=>{throw new TutorImageUnavailableError()})
  await expect(submitTutorImages('owner',[image],{},()=>{},remember,submit)).rejects.toBeInstanceOf(TutorImageUnavailableError)
  expect(submit).toHaveBeenCalledTimes(2)
  expect(upload).toHaveBeenCalledTimes(2)
  expect(remember).toHaveBeenCalledTimes(1)
  const result=await submitTutorImages('owner',[image],aliases,()=>{},remember,async attachments=>attachments)
  expect(result[0].id).toBe(Object.keys(aliases)[0])
  expect(upload.mock.calls[2][0]).toBe(upload.mock.calls[1][0])
  expect(remember).toHaveBeenCalledTimes(1)
 })

 it('reports an upload failure while another upload is stalled',async()=>{
  const second={...image,id:'12345678-0123-4123-8123-123456789abd'}
  const offline=new Error('Storage is unavailable')
  const stalled=new Promise<never>(()=>{})
  upload.mockImplementation((path:string)=>path.endsWith(image.id)?Promise.resolve({error:offline}):stalled)
  info.mockResolvedValue({error:new Error('Object not found')})
  const remember=vi.fn(),submit=vi.fn()
  await expect(submitTutorImages('owner',[image,second],{},()=>{},remember,submit)).rejects.toBe(offline)
  expect(upload).toHaveBeenCalledTimes(2)
  expect(remember).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
 })

 it('does not retry an ambiguous submission failure or upload if alias persistence fails',async()=>{
  upload.mockResolvedValue({error:null})
  const remember=vi.fn(async()=>{throw new Error('disk unavailable')})
  const unknown=vi.fn(async()=>{throw new TypeError('network failure')})
  await expect(submitTutorImages('owner',[image],{},()=>{},remember,unknown)).rejects.toThrow('network failure')
  expect(upload).toHaveBeenCalledTimes(1)
  expect(unknown).toHaveBeenCalledTimes(1)
  expect(remember).not.toHaveBeenCalled()
  await expect(submitTutorImages('owner',[image],{},()=>{},remember,async()=>{throw new TutorImageUnavailableError()})).rejects.toThrow('disk unavailable')
  expect(upload).toHaveBeenCalledTimes(2)
  expect(remember).toHaveBeenCalledTimes(1)
 })
})
