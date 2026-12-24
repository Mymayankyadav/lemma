// The task API for the current data mode. Screens call getTaskApi(); adapters live in demo.ts and live.ts.
import {getDemoProfile,getMode} from '../mode';
import {demoStartsEmpty} from './demoStart';
import {authGeneration,authOwner} from '../authBoundary';
import {deferredApi} from '../deferredApi';
import {observeTaskCall} from '../sync/notebookCalls';
import type { TaskApi,TaskRecord } from './contract';

export type * from './contract';
type TaskChange={kind:'created';record:TaskRecord}|{kind:'deleted';id:string};
const listeners=new Set<(change:TaskChange)=>void>();
export function onTaskChange(listener:(change:TaskChange)=>void){
 listeners.add(listener);return ()=>{listeners.delete(listener);};
}
function taskScope(){
 return getMode()==='demo'?'demo:'+getDemoProfile():'live:'+authGeneration()+':'+authOwner();
}
function observe(api:TaskApi):TaskApi{
 function publish(owner:string,change:TaskChange){
  if(owner===taskScope())for(const listener of listeners)listener(change);
 }
 return {
  mode:api.mode,
  listTasks:query=>api.listTasks(query),
  getTask:id=>api.getTask(id),
  createdTask:api.createdTask?id=>api.createdTask!(id):undefined,
  updateTask:(id,version,patch)=>api.updateTask(id,version,patch),
  updateTaskExtra:api.updateTaskExtra?(id,version,patch)=>api.updateTaskExtra!(id,version,patch):undefined,
  async createTask(input){
   const owner=taskScope();
   const saved=await api.createTask(input);
   publish(owner,{kind:'created',record:saved.record});
   return saved;
  },
  async restoreDeletedTask(task,actionNo){
   const owner=taskScope();
   if(!api.restoreDeletedTask)throw new Error('Task restoration unavailable');
   const record=await api.restoreDeletedTask(task,actionNo);
   publish(owner,{kind:'created',record});
   return record;
  },
  async deleteTask(id,version){
   const owner=taskScope();
   const saved=await api.deleteTask(id,version);
   publish(owner,{kind:'deleted',id:saved.record.id});
   return saved;
  },
 };
}
let cached: TaskApi | null = null;
let firstUseCache = false;
export function getTaskApi(): TaskApi {
 const mode = getMode();
 const firstUse = mode === 'demo' && demoStartsEmpty();
 if (!cached || cached.mode !== mode || firstUseCache !== firstUse) {
  firstUseCache = firstUse;
  cached = observe(mode==='demo'
   ?deferredApi('demo',async()=>(await import('./demo')).createDemoTaskApi(firstUse))
   :deferredApi('live',async()=>(await import('./live')).createLiveTaskApi(),[],observeTaskCall));
 }
 return cached;
}
/** Tests only: use a fake adapter (pass null to reset). */
export function setTaskApiForTests(api: TaskApi | null): void {
 cached = api;
 firstUseCache = api?.mode === 'demo' && demoStartsEmpty();
}
