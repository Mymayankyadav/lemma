import type {Tick,Waiting} from '../../../data/outbox';
import type {DayItem,Thing} from './dayThings';

type LocalTick=Extract<Waiting,{kind:'task'|'block'}>;
type TickIntent=
  |{kind:'queue';command:Tick}
  |{kind:'discard';operationId:string}
  |{kind:'unchanged'|'review'|'unavailable'};

function sameTick(row:Waiting,item:DayItem):row is LocalTick{
  return (row.kind==='task'||row.kind==='block')&&row.kind===item.kind&&row.id===item.id;
}

/** Reversing a pending tick cancels that intent instead of creating a second stale command. */
export function tickIntent(owner:string|null,item:Thing,waiting:readonly Waiting[],operationId:string):TickIntent{
  if(!owner||!item.tick||item.cancelled||!item.id||!item.version||item.tutor||
      (item.kind!=='task'&&item.kind!=='block'))return {kind:'unavailable'};
  const prior=waiting.find((row):row is LocalTick=>row.owner===owner&&sameTick(row,item));
  const done=item.state!=='done';
  if(prior){
    if(prior.status==='conflict'||prior.expectedVersion!==item.version)return {kind:'review'};
    if(prior.done===done)return {kind:'unchanged'};
    return {kind:'discard',operationId:prior.operationId};
  }
  return {kind:'queue',command:{owner,operationId,kind:item.kind,id:item.id,expectedVersion:item.version,done}};
}

/** The loaded rows are authoritative. A local decision can only cover the version it was made against. */
export function waitingTicks(owner:string|null,items:readonly DayItem[],waiting:readonly Waiting[]){
  const own=owner?waiting.filter(row=>row.owner===owner):[];
  const byKey=new Map<string,LocalTick>();
  const review=new Set<string>(),matched=new Set<string>();
  for(const row of own){
    if(row.kind==='task'||row.kind==='block')byKey.set(row.kind+':'+row.id,row);
  }
  const visible=items.map(item=>{
    if(!item.id||item.cancelled)return item;
    const row=byKey.get(item.kind+':'+item.id);
    if(!row||item.version===undefined)return item;
    if(row.expectedVersion!==item.version||row.status==='conflict'){
      if(item.version>row.expectedVersion){
        if(!!item.doneAt===row.done)matched.add(row.operationId);
        else review.add(item.key);
      }else if(row.status==='conflict')review.add(item.key);
      return item;
    }
    return {...item,doneAt:row.done?new Date(row.queuedAt).toISOString():undefined};
  });
  const count=own.filter(row=>row.status==='queued'&&!matched.has(row.operationId)).length;
  return {items:visible,count,review,matched};
}
