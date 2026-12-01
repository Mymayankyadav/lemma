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
const client={auth:{getUser:async()=>({data:{user:{id:'owner'}},error:null})},
 rpc(name:string,args?:Record<string,unknown>){
  calls.push(['rpc',name,args])
  if(name==='lemma_set_project_status'){stored={...stored,status:String(args?.p_status)};return Promise.resolve({data:stored,error:null})}
  if(name==='lemma_archived_project_summaries')return Promise.resolve({data:[{id:'p2',slug:'old',title:'Old',status:'archived'}],error:null})
  if(name==='lemma_purge_project')return Promise.resolve({data:{projectId:args?.p_project,storage:{sources:['owner/a.pdf'],tutorInk:['owner/i1','owner/i2']}},error:null})
  if(name==='lemma_purge_expired_projects')return Promise.resolve({data:{purged:2,storage:{sources:[],tutorInk:Array.from({length:150},(_,i)=>'owner/x'+i)}},error:null})
  if(name==='lemma_trash_project')return Promise.resolve({data:{projectId:args?.p_project,requestedAt:'2026-12-01T10:00:00Z',purgeAfter:'2026-12-08T10:00:00Z'},error:null})
  throw new Error('Unexpected RPC '+name)
 },
 storage:{from(bucket:string){return {remove(keys:string[]){calls.push(['remove',bucket,keys.length]);return Promise.resolve({data:[],error:null})}}}},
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
beforeEach(()=>{calls=[];stored=row('active');vi.mocked(liveClient).mockReturnValue(client as never)})

describe('N299 live path status',()=>{
 it('moves a path to Deleted with the typed name, and Delete now removes its files with the Storage API',async()=>{
  const api=new LiveAdapter()
  expect(await api.trashProject('p1','Analysis')).toEqual({requestedAt:'2026-12-01T10:00:00Z',purgeAfter:'2026-12-08T10:00:00Z'})
  expect(calls).toEqual([['rpc','lemma_trash_project',{p_project:'p1',p_confirm:'Analysis'}]])
  calls=[]
  await api.purgeProject('p1')
  expect(calls).toEqual([['rpc','lemma_purge_project',{p_project:'p1'}],['remove','sources',1],['remove','tutor-ink',2]])
 })
 it('erases expired paths and removes their files in batches of at most 100',async()=>{
  expect(await new LiveAdapter().purgeExpiredProjects()).toBe(2)
  expect(calls.slice(1)).toEqual([['remove','tutor-ink',100],['remove','tutor-ink',50]])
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
