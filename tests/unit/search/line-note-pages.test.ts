import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {createDemoQuickCaptureApi} from '../../../src/data/quick-captures/demo'
import {createDemoThoughtApi} from '../../../src/data/parked-thoughts/demo'
import {createNotePages} from '../../../src/features/search/line/notePages'

const id=(index:number)=>'c0000000-0000-4000-8000-'+String(index).padStart(12,'0')
const now=()=>new Date('2026-12-23T11:00Z')
const current=()=>true
function sample(){
  const set=Array.from({length:100},(_,index)=>{
    const createdAt='2026-12-23T09:00:00.000'+String(index).padStart(3,'0')+'+00:00'
    return {id:id(index),createdAt,index,status:'open',version:1,resolvedAt:null}
  })
  const thoughts=set.map(row=>({...row,text:(row.index===1?'Match ':'Parked ')+row.index,studyEntryId:null,
    destinationKind:null,destinationId:null,updatedAt:row.createdAt}))
  const captures=set.map(row=>({...row,body:(row.index===97?'Match ':'Note ')+row.index,outcome:null,
    attachments:row.index%2?[{id:id(row.index),name:'My photo',bytes:500,mime:'image/jpeg'}]:[]}))
  sessionStorage.setItem('lemma.v6.demo.parked-thoughts.v1',JSON.stringify({schema:1,thoughts}))
  sessionStorage.setItem('lemma.v7.demo.quick-captures.v1',JSON.stringify(captures))
  return {parked:createDemoThoughtApi(),saved:createDemoQuickCaptureApi()}
}
beforeEach(()=>sessionStorage.clear())
afterEach(()=>{sessionStorage.clear();vi.restoreAllMocks()})

it('emits 200 mixed records in pages of 50 with tied ids, exact instants and no eager scan',async()=>{
  const {parked,saved}=sample()
  const a=vi.spyOn(parked,'listRecentThoughts')
  const b=vi.spyOn(saved,'listOpenPage')
  const pages=createNotePages(parked,saved,current,now,'UTC')
  const first=await pages.next()
  expect(first.items).toHaveLength(50)
  expect(first.items.slice(0,4).map(row=>row.kind)).toEqual(['thought','capture','thought','note'])
  expect(a).toHaveBeenCalledOnce()
  expect(b).toHaveBeenCalledOnce()
  const following=await Promise.all([pages.next(),pages.next(),pages.next()])
  const all=[first,...following]
  expect(all.map(page=>page.items.length)).toEqual([50,50,50,50])
  expect(all.map(page=>page.hasMore)).toEqual([true,true,true,false])
  expect(all.map(page=>page.total)).toEqual([200,200,200,200])
  expect(all.flatMap(page=>page.items.map(row=>row.id))).toEqual(Array.from({length:100},(_,n)=>
    ['thought:'+id(99-n),'capture:'+id(99-n)]).flat())
  expect(a.mock.calls[1][0]?.limit).toBe(25)
  expect(b.mock.calls[1][0]?.limit).toBe(25)
  expect((await pages.next()).items).toEqual([])
})
it('starts a new search at the beginning of both sources regardless of an existing cursor',async()=>{
  const {parked,saved}=sample()
  const old=createNotePages(parked,saved,current,now,'UTC')
  await old.next()
  const search=createNotePages(parked,saved,current,now,'UTC','match')
  const result=await search.next()
  expect(result.items.map(row=>row.id)).toEqual(['capture:'+id(97),'thought:'+id(1)])
  expect(result).toMatchObject({total:2,hasMore:false})
  expect((await old.next()).items[0].id).toBe('thought:'+id(74))
})
it('does not consume a partial response if the sibling request fails',async()=>{
  const {parked,saved}=sample()
  const pages=createNotePages(parked,saved,current,now,'UTC')
  await pages.next()
  vi.spyOn(saved,'listOpenPage').mockRejectedValueOnce(Error('Could not open quick captures.'))
  await expect(pages.next()).rejects.toThrow('Could not open quick captures.')
  const second=await pages.next()
  expect(second.items[0].id).toBe('thought:'+id(74))
  expect(second.items.at(-1)?.id).toBe('capture:'+id(50))
})
it('rejects a session change between sending and receiving, including a previously buffered page',async()=>{
  const {parked,saved}=sample()
  let valid=true
  const pages=createNotePages(parked,saved,()=>valid,now,'UTC')
  await pages.next()
  const read=saved.listOpenPage!
  vi.spyOn(saved,'listOpenPage').mockImplementationOnce(async query=>{
    const result=await read(query)
    valid=false
    return result
  })
  await expect(pages.next()).rejects.toThrow('Reopen your notes.')
  await expect(pages.next()).rejects.toThrow('Reopen your notes.')
})
