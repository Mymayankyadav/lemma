import type {QueryClient} from '@tanstack/react-query'
import type {ObserveAdapterCall} from '../deferredApi'
import type {TaskQuery} from '../tasks/contract'
import type {StudyRange} from '../study/contract'
import {authGeneration,authOwner,authSignedOut} from '../authBoundary'
import {readDeviceSession} from '../deviceSession'
import {getMode,getDemoProfile} from '../mode'
import {LemmaError} from '../api'
import {isFlagOn} from '../../flags'
import {invalidateAfterWrite} from './keys'

let bound:QueryClient|undefined,revision=0
/** App owns one notebook client; tests may bind and unbind their own. */
export function bindNotebookCalls(client?:QueryClient):void{bound=client;revision++}
export function retireNotebookCalls(client:QueryClient):void{if(bound===client)revision++}
function scope(){
 const client=bound,mode=getMode(),profile=getDemoProfile(),epoch=revision
 const generation=authGeneration(),session=readDeviceSession(),owner=authOwner()??session?.ownerId
 const current=()=>bound===client&&revision===epoch&&getMode()===mode&&(mode==='demo'?getDemoProfile()===profile:
  !authSignedOut()&&(!authOwner()||authOwner()===owner)&&
  (authGeneration()===generation||generation===0&&authGeneration()===1&&authOwner()===owner)&&
  (!session||(session.ownerId===owner&&readDeviceSession()?.ownerId===session.ownerId&&readDeviceSession()?.sessionId===session.sessionId)))
 return {client,mode,owner,current}
}
function read(key:readonly unknown[],invoke:()=>Promise<unknown>):Promise<unknown>{
 const {client,mode,owner,current}=scope()
 if(!client||mode!=='live'||!owner||!isFlagOn('v6Shell'))return invoke()
 if(!current())return Promise.reject(new LemmaError('auth','The signed-in account changed.'))
 return client.fetchQuery({queryKey:key,queryFn:async()=>{
  if(!current())throw new LemmaError('auth','The signed-in account changed.')
  const data=await invoke()
  if(!current())throw new LemmaError('auth','The signed-in account changed.')
  return data
 }})
}
async function write(prefixes:readonly string[],invoke:()=>Promise<unknown>):Promise<unknown>{
 const {client,current}=scope()
 const result=await invoke()
 // The receipt is authoritative; a cache refresh failure is not a failed write.
 if(client&&current())void invalidateAfterWrite(client,prefixes,current).catch(()=>undefined)
 return result
}
/** The variant editor and first-card flow call the core adapter directly,
 * outside useWrite. Their receipts must invalidate future schedules too. */
export const observeCoreCall:ObserveAdapterCall=(property,_args,invoke)=>
 ['rescheduleCard','resetCard','createFirstCard'].includes(String(property))
  ?write(['card','cards','decks','home','insights','review-log','projects','project'],invoke):invoke()

const taskWrites=['createTask','updateTask','updateTaskExtra','deleteTask','restoreDeletedTask']
export const observeTaskCall:ObserveAdapterCall=(property,args,invoke)=>{
 if(property==='listTasks'){
  const query=(args[0]??{}) as TaskQuery
  const key=['tasks','page',query.status??['backlog','in_progress'],query.limit??20,query.cursor??null]
  return read(query.completedSince===undefined?key:[...key,query.completedSince],invoke)
 }
 return taskWrites.includes(String(property))?write(['tasks','calendar-dues','home','planner','day-plans'],invoke):invoke()
}
const studyWrites=['startStudyEntry','pauseStudyEntry','resumeStudyEntry','breakStudyEntry','takeLease','nextPhase','excludeMinutes',
 'saveStudyEntry','discardStudyEntry','correctStudyEntry','splitStudyEntry','voidStudyEntry','restoreStudyEntry','createManualStudyEntry',
 'createCalendarBlock','updateCalendarBlock','deleteCalendarBlock']
export const observeStudyCall:ObserveAdapterCall=(property,args,invoke)=>{
 if(property==='listCalendarBlocks'||property==='listStudyEntries'){
  const range=args[0] as StudyRange
  return read(['calendar',property==='listCalendarBlocks'?'blocks':'entries',range.start,range.end],invoke)
 }
 return studyWrites.includes(String(property))?write(['calendar','calendar-ranges','calendar-dues','home','progress-study','planner','day-plans'],invoke):invoke()
}
