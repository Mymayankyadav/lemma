import {discardWaiting,listWaiting,outboxOwner,queueTick,type Tick,type Waiting} from '../../../data/outbox';
import {getTaskApi} from '../../../data/tasks';
import type {TaskRecord} from '../../../data/tasks/contract';
import {tickIntent} from './waitingTicks';
import {waitingTask} from './waitingConflict';
import type {Thing} from './dayThings';

const older=()=>Error('This changed on another device.');

export async function writeWaitingTick(item:Thing,owner:string|null) {
  if(!owner||owner!==outboxOwner())throw older();
  const waiting=await listWaiting(owner);
  const decision=tickIntent(owner,item,waiting,crypto.randomUUID());
  if(owner!==outboxOwner())throw older();
  if(decision.kind==='queue'){
    const {operationId}=decision.command;
    await queueTick(decision.command);
    return ()=>discardWaiting(owner,operationId,true);
  }
  if(decision.kind==='discard'){
    const job=waiting.find((row):row is Tick&Waiting=>row.operationId===decision.operationId&&
      (row.kind==='task'||row.kind==='block'));
    if(!job)throw older();
    await discardWaiting(owner,decision.operationId,true);
    return async()=>{
      if(outboxOwner()!==owner)throw older();
      const rows=await listWaiting(owner);
      if(rows.some(row=>row.kind===job.kind&&row.id===job.id))throw older();
      await queueTick({kind:job.kind,owner,id:job.id,expectedVersion:job.expectedVersion,done:job.done,operationId:job.operationId});
    };
  }
  throw older();
}

/** Only an explicit choice can replace a newer due date. Both versions
 * are checked again immediately before the new, separate command. */
export function dayConflict(owner:string|null,rows:readonly Waiting[],tasks:readonly TaskRecord[],now:number) {
  if(!owner)return;
  for(const row of rows){
    if(row.kind!=='line'||row.status!=='conflict'||row.owner!==owner||row.part.action!=='taskMove')continue;
    const ref=row.part.values.task;
    if(!ref)continue;
    const current=tasks.find(t=>t.id===ref.id);
    const decision=waitingTask(owner,row,current??null,now);
    if(decision.kind!=='choose')continue;
    const {due,expectedVersion}=decision;
    const choose=async(here:boolean)=>{
      if(owner!==outboxOwner()||!navigator.onLine)throw older();
      const waiting=await listWaiting(owner);
      if(owner!==outboxOwner()||!waiting.some(item=>item.status==='conflict'&&item.operationId===row.operationId))throw older();
      if(here)await getTaskApi().updateTask(ref.id,expectedVersion,{due});
      if(owner!==outboxOwner())throw older();
      await discardWaiting(owner,row.operationId);
    };
    return {conflict:{...decision.conflict,retry:()=>choose(true)},choose};
  }
}
