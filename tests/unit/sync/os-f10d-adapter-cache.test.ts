import {afterEach,describe,expect,it,vi} from 'vitest'
import {QueryClient} from '@tanstack/react-query'
import {deferredApi} from '../../../src/data/deferredApi'
import {publishAuth} from '../../../src/data/authBoundary'
import {CARD_SCHEDULE_KEYS} from '../../../src/data/sync/keys'
import {bindNotebookCalls,observeCoreCall,observeTaskCall,observeStudyCall,retireNotebookCalls} from '../../../src/data/sync/notebookCalls'
import {NotebookQueryClient} from '../../../src/data/sync/queryClient'

afterEach(()=>{bindNotebookCalls();publishAuth(null)})
function owner(){
 sessionStorage.removeItem('lemma.demo')
 window.history.replaceState(null,'','/?demo=0&flags=v6Shell')
 publishAuth({id:'owner-a'})
}
describe('OS-F10D imperative adapter cache',()=>{
 it.each(['rescheduleCard','resetCard','createFirstCard'] as const)('invalidates future-card projections after a direct %s receipt',async method=>{
  owner()
  const cache=new QueryClient(),receipt=vi.fn(async()=>({ok:true}))
  bindNotebookCalls(cache)
  const api=deferredApi('live',async()=>({mode:'live' as const,[method]:receipt}),[],observeCoreCall) as unknown as Record<typeof method,()=>Promise<unknown>>
  for(const key of CARD_SCHEDULE_KEYS)cache.setQueryData([key],{due:'2027-01-10'})
  await api[method]()
  await vi.waitFor(()=>{for(const key of CARD_SCHEDULE_KEYS)expect(cache.getQueryState([key])?.isInvalidated).toBe(true)})
  cache.clear()
 })
 it('uses the cached task page and calendar range without a request',async()=>{
  owner()
  const cache=new NotebookQueryClient(),request=vi.fn(async()=>[])
  bindNotebookCalls(cache)
  const range={start:'2026-12-14',end:'2026-12-15'}
  const tasks={status:['backlog'],limit:50,cursor:null}
  cache.setQueryData(['tasks','page',tasks.status,50,null],{items:[{title:'Cached task'}]})
  cache.setQueryData(['calendar','blocks',range.start,range.end],[{title:'Cached block'}])
  expect(await observeTaskCall('listTasks',[tasks],request)).toEqual({items:[{title:'Cached task'}]})
  expect(await observeStudyCall('listCalendarBlocks',[range],request)).toEqual([{title:'Cached block'}])
  expect(request).not.toHaveBeenCalled()
  cache.clear()
 })
 it('discards a direct receipt after a device retirement even before an SDK event',async()=>{
  owner()
  const cache=new QueryClient()
  bindNotebookCalls(cache)
  let release!:()=>void
  const pending=observeCoreCall('resetCard',[],()=>new Promise(resolve=>{release=()=>resolve({ok:true})}))
  retireNotebookCalls(cache)
  cache.setQueryData(['cards'],['replacement notebook'])
  release()
  await pending
  expect(cache.getQueryState(['cards'])?.isInvalidated).toBe(false)
  cache.clear()
 })
 it('does not invalidate another owner after a direct scheduling receipt arrives late',async()=>{
  owner()
  const cache=new QueryClient()
  bindNotebookCalls(cache)
  let release!:()=>void
  const pending=observeCoreCall('rescheduleCard',[],()=>new Promise(resolve=>{release=()=>resolve({ok:true})}))
  publishAuth({id:'owner-b'})
  cache.setQueryData(['cards'],['new owner'])
  release()
  await pending
  expect(cache.getQueryState(['cards'])?.isInvalidated).toBe(false)
  cache.clear()
 })
})
