import {afterEach,describe,expect,it,vi} from 'vitest'
import {QueryClient} from '@tanstack/react-query'
import {NotebookQueryClient} from '../../../src/data/sync/queryClient'
import {prefetchNotebookBoot} from '../../../src/data/sync/boot'
import {publishAuth} from '../../../src/data/authBoundary'
import {OFFLINE_MAX_AGE_MS} from '../../../src/lib/offline-cache'

const api=()=>({
 getHome:vi.fn(async()=>({})),
 listProjects:vi.fn(async()=>[]),
 getDeckTree:vi.fn(async()=>[]),
}) as unknown as Parameters<typeof prefetchNotebookBoot>[1]
afterEach(()=>{publishAuth(null);vi.restoreAllMocks()})
describe('OS-F10D boot and freshness',()=>{
 it.each(['v12Look','-v12Look'])('uses feed freshness for study and preserves network-only reads (%s)',flag=>{
  window.history.replaceState(null,'','/?demo=0&flags=v6Shell,'+flag)
  publishAuth({id:'owner-a'})
  const client=new NotebookQueryClient({defaultOptions:{queries:{staleTime:30_000,refetchOnWindowFocus:true,gcTime:300_000}}})
  for(const queryKey of [['home'],['decks'],['cards','',null],['path-review-forecast'],['calendar-ranges','live:owner-a:1','a','b']]){
   const options=client.defaultQueryOptions({queryKey,staleTime:30_000,refetchOnMount:'always',refetchOnWindowFocus:true})
   expect(options.staleTime).toBe(OFFLINE_MAX_AGE_MS)
   expect(options.gcTime).toBeGreaterThanOrEqual(OFFLINE_MAX_AGE_MS)
   expect(options.refetchOnWindowFocus).toBe(false)
   expect(options.refetchOnMount).toBe(true)
  }
  for(const queryKey of [['home','workspace','owner-a',1],['money'],['life'],['auth']]){
   const options=client.defaultQueryOptions({queryKey,staleTime:30_000,refetchOnWindowFocus:true})
   expect(options.staleTime).toBe(30_000)
   expect(options.refetchOnWindowFocus).toBe(true)
   expect(options.gcTime).toBe(300_000)
  }
  client.clear()
 })
 it('starts Today and Study reads together without waiting for Today',async()=>{
  const client=new QueryClient({defaultOptions:{queries:{retry:false}}})
  const reads=api()
  let release!:()=>void
  const held=new Promise<void>(resolve=>{release=resolve})
  const home=vi.mocked(reads.getHome)
  home.mockImplementationOnce(async()=>{await held;return {} as Awaited<ReturnType<typeof reads.getHome>>})
  const pending=prefetchNotebookBoot(client,reads,()=>true)
  expect(home).toHaveBeenCalledTimes(1)
  expect(reads.listProjects).toHaveBeenCalledTimes(1)
  expect(reads.getDeckTree).toHaveBeenCalledTimes(1)
  release()
  await pending
  client.clear()
 })
 it('does not refetch a fresh cached boot projection or fetch a Life workspace',async()=>{
  window.history.replaceState(null,'','/?demo=0&flags=v6Shell')
  publishAuth({id:'owner-a'})
  const client=new NotebookQueryClient()
  const reads=api()
  client.setQueryData(['projects'],[{title:'saved'}],{updatedAt:Date.now()-60_000})
  client.setQueryData(['decks'],[],{updatedAt:Date.now()-60_000})
  await prefetchNotebookBoot(client,reads,()=>true,false)
  expect(reads.getHome).not.toHaveBeenCalled()
  expect(reads.listProjects).not.toHaveBeenCalled()
  expect(reads.getDeckTree).not.toHaveBeenCalled()
  client.clear()
 })
})
