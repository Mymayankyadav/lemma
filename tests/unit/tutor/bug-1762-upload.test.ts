import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {uploadTutorImage} from '../../../src/data/tutor/ink-storage'

const {upload,info}=vi.hoisted(()=>({upload:vi.fn(),info:vi.fn()}))
vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live',getDemoProfile:()=> 'default'}))
vi.mock('../../../src/data/live/client',()=>({liveClient:()=>({storage:{from:()=>({upload,info})}})}))
const image={id:'12345678-0123-4123-8123-123456789abc',kind:'photo' as const,mimeType:'image/jpeg' as const,blob:new Blob(['photo bytes'])}
const duplicate=new Error('The resource already exists')

beforeEach(()=>{upload.mockReset();info.mockReset();vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-07T12:00:00Z'))})
afterEach(()=>vi.useRealTimers())

describe('tutor duplicate image upload',()=>{
 it('does not accept a same-size object beyond the 24-hour binding window as ready',async()=>{
  upload.mockResolvedValue({error:duplicate})
  info.mockResolvedValue({error:null,data:{size:image.blob.size,createdAt:'2026-12-06T11:59:59Z'}})
  await expect(uploadTutorImage('owner',image,()=>{})).rejects.toThrow(/image upload is unavailable/i)
  expect(upload).toHaveBeenCalledWith('owner/'+image.id,image.blob,{contentType:image.mimeType,upsert:false})
 })
 it('accepts a recent matching immutable object',async()=>{
  upload.mockResolvedValue({error:duplicate})
  info.mockResolvedValue({error:null,data:{size:image.blob.size,createdAt:'2026-12-06T12:00:01Z'}})
  await expect(uploadTutorImage('owner',image,()=>{})).resolves.toEqual({id:image.id,kind:image.kind,mimeType:image.mimeType})
  expect(upload).toHaveBeenCalledTimes(1)
 })
})
