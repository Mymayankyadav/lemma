import {beforeEach,describe,expect,it,vi} from 'vitest'
import {LiveAdapter} from '../../../src/data/live/adapter'
import {liveClient} from '../../../src/data/live/client'
vi.mock('../../../src/data/live/client',()=>({liveClient:vi.fn()}))
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'worker'}))

// N299 (Owner: archiving a path failed with "new row violates row-level security policy visible_project").
// Production RLS hides archived paths from authenticated reads, so the app may not archive or restore with a
// direct UPDATE … RETURNING: status changes go through lemma_set_project_status.
const row=(status:string,pinned=false)=>({id:'p1',user_id:'owner',slug:'analysis',title:'Analysis',goal:'Study',style:'socratic',
 status,pinned,subject_id:'sub',created_at:'2026-11-01T00:00:00Z'})
let calls:Array<[string,...unknown[]]>=[]
let stored=row('active')
// The server's storage_cleanup outbox: the purge commits its files here; only acknowledged ones leave.
type Pending={id:string;bucket:string;key:string}
let outbox:Pending[]=[],failing=new Set<string>(),loseResponse=false
const file=(bucket:string,key:string)=>({id:bucket+':'+key,bucket,key})
const client={auth:{getUser:async()=>({data:{user:{id:'owner'}},error:null})},
 rpc(name:string,args?:Record<string,unknown>){
  calls.push(['rpc',name,args])
  if(name==='lemma_set_project_status'){stored={...stored,status:String(args?.p_status)};return Promise.resolve({data:stored,error:null})}
  if(name==='lemma_archived_project_summaries')return Promise.resolve({data:[{id:'p2',slug:'old',title:'Old',status:'archived'}],error:null})
  if(name==='lemma_purge_project'){
   outbox.push(file('sources','owner/a.pdf'),file('tutor-ink','owner/i1'),file('tutor-ink','owner/i2'))
   // The purge committed, but its response never reached the app.
   if(loseResponse)return Promise.reject(new TypeError('Failed to fetch'))
   return Promise.resolve({data:{projectId:args?.p_project,pendingFiles:3},error:null})
  }
  if(name==='lemma_purge_expired_projects')return Promise.resolve({data:{purged:2,remaining:0,pendingFiles:150},error:null})
  if(name==='lemma_storage_cleanup_pending')return Promise.resolve({data:outbox.slice(0,Number(args?.p_limit)),error:null})
  if(name==='lemma_storage_cleanup_done'){
   const ids=new Set(args?.p_ids as string[]),before=outbox.length
   outbox=outbox.filter(entry=>!ids.has(entry.id))
   return Promise.resolve({data:before-outbox.length,error:null})
  }
  if(name==='lemma_trash_project')return Promise.resolve({data:{projectId:args?.p_project,requestedAt:'2026-12-01T10:00:00Z',purgeAfter:'2026-12-08T10:00:00Z'},error:null})
  throw new Error('Unexpected RPC '+name)
 },
 storage:{from(bucket:string){return {remove(keys:string[]){
  calls.push(['remove',bucket,keys])
  return Promise.resolve(failing.has(bucket)?{data:null,error:{message:'Storage unavailable'}}:{data:keys.map(name=>({name})),error:null})
 }}}},
 from(table:string){
  const q:any={update(patch:Record<string,unknown>){
   calls.push(['update',table,patch])
   // As in production: an archived row is not visible to the reading UPDATE.
   if(patch.status==='archived'||stored.status==='archived')
    return {eq:()=>({eq:()=>({select:()=>({single:()=>Promise.resolve({data:null,error:{code:'42501',message:'new row violates row-level security policy "visible_project" for table "projects"'}})})})})}
   stored={...stored,...patch}
   return {eq:()=>({eq:()=>({select:()=>({single:()=>Promise.resolve({data:stored,error:null})})})})}
  }}
  return q
 }}
beforeEach(()=>{calls=[];stored=row('active');outbox=[];failing=new Set();loseResponse=false;vi.mocked(liveClient).mockReturnValue(client as never)})
const steps=()=>calls.map(call=>call[0]==='rpc'?String(call[1]):call[0]+' '+String(call[1]))

describe('N299 live path status',()=>{
 it('moves a path to Deleted with the typed name, and Delete now removes its files and acknowledges them',async()=>{
  const api=new LiveAdapter()
  expect(await api.trashProject('p1','Analysis')).toEqual({requestedAt:'2026-12-01T10:00:00Z',purgeAfter:'2026-12-08T10:00:00Z'})
  expect(calls).toEqual([['rpc','lemma_trash_project',{p_project:'p1',p_confirm:'Analysis'}]])
  calls=[]
  expect(await api.purgeProject('p1')).toEqual({filesPending:0})
  expect(calls).toEqual([['rpc','lemma_purge_project',{p_project:'p1'}],['rpc','lemma_storage_cleanup_pending',{p_limit:100}],
   ['remove','sources',['owner/a.pdf']],['remove','tutor-ink',['owner/i1','owner/i2']],
   ['rpc','lemma_storage_cleanup_done',{p_ids:['sources:owner/a.pdf','tutor-ink:owner/i1','tutor-ink:owner/i2']}],
   ['rpc','lemma_storage_cleanup_pending',{p_limit:100}]])
  expect(outbox).toEqual([])
 })
 it('reports files still pending when Storage refuses, keeps them unacknowledged, and removes them on a later call',async()=>{
  const api=new LiveAdapter()
  failing.add('tutor-ink')
  expect(await api.purgeProject('p1')).toEqual({filesPending:2})
  expect(outbox.map(entry=>entry.key)).toEqual(['owner/i1','owner/i2'])
  failing.clear();calls=[]
  // As after a reload: nothing but the outbox remembers the files.
  expect(await new LiveAdapter().removeDeletedPathFiles()).toBe(0)
  expect(steps()).toEqual(['lemma_storage_cleanup_pending','remove tutor-ink','lemma_storage_cleanup_done','lemma_storage_cleanup_pending'])
  expect(outbox).toEqual([])
 })
 it('still removes the files when the purge response is lost',async()=>{
  loseResponse=true
  await expect(new LiveAdapter().purgeProject('p1')).rejects.toThrow('Failed to fetch')
  expect(outbox).toHaveLength(3)
  expect(await new LiveAdapter().removeDeletedPathFiles()).toBe(0)
  expect(outbox).toEqual([])
 })
 it('removes only the keys the outbox lists, 100 at a time',async()=>{
  outbox=Array.from({length:150},(_,i)=>file('tutor-ink','owner/x'+i))
  expect(await new LiveAdapter().purgeExpiredProjects()).toEqual({purged:2,remaining:0})
  expect(await new LiveAdapter().removeDeletedPathFiles()).toBe(0)
  const removed=calls.filter(call=>call[0]==='remove').map(call=>call[2] as string[])
  expect(removed.map(keys=>keys.length)).toEqual([100,50])
  expect(removed.flat()).toEqual(Array.from({length:150},(_,i)=>'owner/x'+i))
 })
 it('archives through lemma_set_project_status instead of a direct update',async()=>{
  const project=await new LiveAdapter().updateProject('p1',{status:'archived'})
  expect(project.status).toBe('archived')
  expect(calls).toEqual([['rpc','lemma_set_project_status',{p_project:'p1',p_status:'archived'}]])
 })
 it('restores an archived path before writing its other fields',async()=>{
  stored=row('archived')
  const project=await new LiveAdapter().updateProject('p1',{status:'active',pinned:true})
  expect(project).toMatchObject({status:'active',pinned:true})
  expect(calls.map(call=>call.slice(0,2))).toEqual([['rpc','lemma_set_project_status'],['update','projects']])
 })
 it('writes other fields before archiving, and pins without the status function',async()=>{
  await new LiveAdapter().updateProject('p1',{pinned:true})
  expect(calls).toEqual([['update','projects',{pinned:true}]])
  calls=[]
  const project=await new LiveAdapter().updateProject('p1',{title:'Analysis I',status:'archived'})
  expect(project).toMatchObject({title:'Analysis I',status:'archived'})
  expect(calls.map(call=>call.slice(0,2))).toEqual([['update','projects'],['rpc','lemma_set_project_status']])
 })
 it('lists archived paths from their owner-checked function',async()=>{
  expect((await new LiveAdapter().listArchivedProjects()).map(project=>project.slug)).toEqual(['old'])
  expect(calls).toEqual([['rpc','lemma_archived_project_summaries',undefined]])
 })
})
