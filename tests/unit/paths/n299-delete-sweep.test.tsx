import React, {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {sweepDeletedPaths, type DeletedPathsApi} from '../../../src/features/projects/v7/deletedPathsSweep'
import type {ProjectSummary} from '../../../src/data/types'

// N299 (review of 1ea87e6): erasing expired paths must drain the server's batches of 5, run again whenever Paths
// opens or returns to the foreground, never run twice at once for one owner, and retry after a failure. The delete
// sheet must not enable its destructive button until the preview of what goes has loaded.

const fake=(batches:Array<{purged:number;remaining:number}|Error>,files=0)=>{
 const api={purgeExpiredProjects:vi.fn(async()=>{const next=batches.shift()??{purged:0,remaining:0};if(next instanceof Error)throw next;return next}),
  removeDeletedPathFiles:vi.fn(async()=>files)}
 return api as typeof api&DeletedPathsApi
}

describe('N299 expired path sweep',()=>{
 it('drains every due path beyond the first batch of 5, then removes pending files',async()=>{
  const api=fake([{purged:5,remaining:1},{purged:1,remaining:0}],2)
  expect(await sweepDeletedPaths(api,'owner-a')).toEqual({purged:6,filesPending:2})
  expect(api.purgeExpiredProjects).toHaveBeenCalledTimes(2)
  expect(api.removeDeletedPathFiles).toHaveBeenCalledTimes(1)
 })
 it('stops when a batch erases nothing, so a restored path cannot loop',async()=>{
  const api=fake([{purged:0,remaining:3}])
  expect(await sweepDeletedPaths(api,'owner-a')).toEqual({purged:0,filesPending:0})
  expect(api.purgeExpiredProjects).toHaveBeenCalledTimes(1)
 })
 it('joins a sweep already running for the same owner, but not for another owner',async()=>{
  const api=fake([{purged:1,remaining:0},{purged:2,remaining:0}])
  const [first,second,other]=[sweepDeletedPaths(api,'owner-a'),sweepDeletedPaths(api,'owner-a'),sweepDeletedPaths(api,'owner-b')]
  expect(second).toBe(first)
  expect(other).not.toBe(first)
  await Promise.all([first,other])
  expect(api.purgeExpiredProjects).toHaveBeenCalledTimes(2)
 })
 it('lets the next call retry after a failure',async()=>{
  const api=fake([new Error('offline'),{purged:1,remaining:0}])
  await expect(sweepDeletedPaths(api,'owner-a')).rejects.toThrow('offline')
  expect(await sweepDeletedPaths(api,'owner-a')).toEqual({purged:1,filesPending:0})
  expect(api.purgeExpiredProjects).toHaveBeenCalledTimes(2)
 })
 it('runs again on a later call, as when Paths opens again after the clock passed another purge date',async()=>{
  const api=fake([{purged:0,remaining:0},{purged:1,remaining:0}])
  expect((await sweepDeletedPaths(api,'owner-a')).purged).toBe(0)
  expect((await sweepDeletedPaths(api,'owner-a')).purged).toBe(1)
 })
})

const preview={current:{} as Record<string,unknown>}
const purge=vi.fn(),trash=vi.fn()
vi.mock('../../../src/data/hooks',()=>({
 useProjectDeletePreview:()=>preview.current,
 useTrashProject:()=>({mutateAsync:trash,isPending:false}),
 usePurgeProject:()=>({mutateAsync:purge,isPending:false}),
}))
const notify=vi.fn()
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>notify}))
const {DeletePathSheet}=await import('../../../src/features/projects/v7/DeletePathSheet')

const project={id:'p1',slug:'analysis',title:'Analysis',status:'archived'} as ProjectSummary
const counts={checkpoints:2,sessions:1,cards:3,sources:1,concepts:2,timeEntries:0,tasks:0,calendarBlocks:0,sharedConcepts:0,sharedPaths:[]}
let host:HTMLDivElement,root:Root
beforeEach(()=>{
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true})
 host=document.createElement('div');document.body.append(host);root=createRoot(host)
 for(const [name,open] of [['showModal',true],['close',false]] as const)
  Object.defineProperty(HTMLDialogElement.prototype,name,{configurable:true,value(this:HTMLDialogElement){this.open=open}})
 purge.mockReset().mockResolvedValue({filesPending:0});trash.mockReset();notify.mockReset()
})
afterEach(async()=>{await act(async()=>root.unmount());host.remove()})
const render=async(mode:'trash'|'purge')=>{await act(async()=>root.render(<DeletePathSheet project={project} mode={mode} onClose={()=>{}}/>))}
const confirmButton=(name:string)=>[...document.querySelectorAll('button')].find(button=>button.textContent?.includes(name))!
async function typeName(value:string){
 const input=document.querySelector<HTMLInputElement>('input')!
 const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!
 await act(async()=>{set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))})
}

describe('N299 delete sheet preview gate',()=>{
 it('keeps the button disabled while the preview is loading, even with the exact name',async()=>{
  preview.current={isSuccess:false,isFetching:true,isError:false,data:undefined,refetch:vi.fn()}
  await render('trash')
  await typeName('Analysis')
  expect(confirmButton('Move to Deleted').disabled).toBe(true)
  expect(document.querySelector('[aria-busy="true"]')?.textContent).toContain('Counting')
 })
 it('keeps the button disabled when the preview failed, and offers to try again',async()=>{
  const refetch=vi.fn()
  preview.current={isSuccess:false,isFetching:false,isError:true,data:undefined,refetch}
  await render('purge')
  await typeName('Analysis')
  expect(confirmButton('Delete permanently').disabled).toBe(true)
  const alert=document.querySelector('[role="alert"]')!
  expect(alert.textContent).toContain('can’t be deleted yet')
  await act(async()=>{(alert.querySelector('button') as HTMLButtonElement).click()})
  expect(refetch).toHaveBeenCalledTimes(1)
 })
 it('keeps the button disabled while a stale preview refetches',async()=>{
  preview.current={isSuccess:true,isFetching:true,isError:false,data:counts,refetch:vi.fn()}
  await render('purge')
  await typeName('Analysis')
  expect(confirmButton('Delete permanently').disabled).toBe(true)
 })
 it('enables the button with a loaded preview and the exact name, and says when files are still being removed',async()=>{
  preview.current={isSuccess:true,isFetching:false,isError:false,data:counts,refetch:vi.fn()}
  await render('purge')
  await typeName('analysis')
  expect(confirmButton('Delete permanently').disabled).toBe(true)
  await typeName('Analysis')
  expect(confirmButton('Delete permanently').disabled).toBe(false)
  purge.mockResolvedValue({filesPending:2})
  await act(async()=>{confirmButton('Delete permanently').click()})
  expect(purge).toHaveBeenCalledWith('p1')
  expect(notify.mock.calls[0]?.[0]).toMatch(/^Path deleted\. 2 files are still being removed/)
 })
})
