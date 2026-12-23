import type {Part} from '../actions';
import {authGeneration,authOwner,authSignedOut,onAccountChange} from './authBoundary';
import {readDeviceSession,subscribeDeviceSession} from './deviceSession';
import {deviceLines,type WrittenLine} from './line/lines';
import {getDemoProfile,getMode} from './mode';
import {getStudyApi} from './study';
import {getTaskApi} from './tasks';

export const OUTBOX_CHANGED='lemma:line-outbox-changed';
const database='lemma-line-outbox';
const week=7*24*60*60*1000;
const limit=30;
const operation=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const lineKinds=['note','thought','taskAdd','taskDone','taskMove','timeStudied'] as const;
type Base={owner:string;operationId:string};
export type Tick=Base&{kind:'task'|'block';id:string;expectedVersion:number;done:boolean};
export type LineWaiting=Base&{kind:'line';part:Part;text:string;page:string;zone:string;at:number;studyEntryId?:string|null};
export type WaitingCommand=Tick|LineWaiting;
type Delivery={status:'queued'|'conflict';reason?:string;queuedAt:number};
export type Waiting=WaitingCommand&Delivery;
type Receipt={status:'conflict';reason:string}|{status:'sent'}|void;
type Replay=(command:LineWaiting,current:()=>boolean)=>Promise<Receipt>;
type Binding={owner:string;key:string};
type Store=NonNullable<Parameters<typeof deviceLines>[0]>;
type Sealed=Awaited<ReturnType<Store['get']>>;
type Entry={command:WaitingCommand;status:Delivery['status'];reason?:string;sequence:number};

function binding():Binding|null{
  if(getMode()==='demo'){
    const owner='demo:'+getDemoProfile();
    return {owner,key:owner};
  }
  const session=readDeviceSession();
  if(!session||authSignedOut()||session.ownerId!==authOwner())return null;
  return {owner:session.ownerId,key:session.ownerId+':'+session.sessionId};
}
export function outboxOwner(){return binding()?.owner??null;}

function open():Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(database,1);
    request.onupgradeneeded=()=>request.result.createObjectStore('lists');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}

/** deviceLines owns sealing and the session-bound storage lock. Only the database is different. */
const store:Store={
  async get(id){
    const db=await open();
    try{
      return await new Promise<Sealed>((resolve,reject)=>{
        const request=db.transaction('lists').objectStore('lists').get(id);
        request.onsuccess=()=>resolve(request.result);
        request.onerror=()=>reject(request.error);
      });
    }finally{db.close();}
  },
  async replace(id,value){
    const db=await open();
    try{
      await new Promise<void>((resolve,reject)=>{
        const tx=db.transaction('lists','readwrite');
        const rows=tx.objectStore('lists');
        if(value)rows.put(value,id);else rows.delete(id);
        tx.oncomplete=()=>resolve();
        tx.onabort=()=>reject(tx.error);
      });
    }finally{db.close();}
  },
};

/** Other on-device queues share this session binding and storage without sharing command records. */
export const outboxStorage=store;
export const outboxBinding=binding;

function validCommand(cmd:WaitingCommand){
  if(!cmd.owner||!operation.test(cmd.operationId))return false;
  if(cmd.kind==='line'){
    return (lineKinds as readonly string[]).includes(cmd.part?.action)&&typeof cmd.text==='string'&&
      typeof cmd.page==='string'&&typeof cmd.zone==='string'&&Number.isSafeInteger(cmd.at);
  }
  return (cmd.kind==='task'||cmd.kind==='block')&&typeof cmd.id==='string'&&!!cmd.id.trim()&&
    Number.isSafeInteger(cmd.expectedVersion)&&cmd.expectedVersion>0&&typeof cmd.done==='boolean';
}
function decode(row:WrittenLine,owner:string):Entry{
  const entry:Entry=JSON.parse(row.text);
  if(entry.command?.operationId!==row.id||entry.command.owner!==owner||!validCommand(entry.command)||
    !Number.isSafeInteger(entry.sequence)||!['queued','conflict'].includes(entry.status))throw Error('Open the waiting list again.');
  return entry;
}
const changed=()=>{if(typeof window!=='undefined')window.dispatchEvent(new Event(OUTBOX_CHANGED));};

async function sendTick(cmd:Tick){
  const options={operationId:cmd.operationId};
  if(cmd.kind==='task'){
    await getTaskApi().updateTask(cmd.id,cmd.expectedVersion,{status:cmd.done?'completed':'backlog'},options);
  }else{
    await getStudyApi().updateCalendarBlock(cmd.id,cmd.expectedVersion,{status:cmd.done?'done':'planned'},options);
  }
}

/** All producers share the same FIFO, including commands queued in the same millisecond. */
export function deviceOutbox(storage:Store=store,scope:()=>Binding|null=binding,now:()=>number=()=>Date.now(),
  tick:(job:Tick)=>Promise<void>=sendTick){
  const records=deviceLines(storage,()=>scope()?.key??null,now);
  let pending:Promise<unknown>=Promise.resolve();
  function run<T>(owner:string,action:(current:()=>boolean)=>Promise<T>,hidden?:()=>T){
    const before=scope(),generation=authGeneration();
    const current=()=>!!before&&owner===before.owner&&before.key===scope()?.key&&authGeneration()===generation;
    const apply=()=>{
      if(current())return action(current);
      if(hidden)return hidden();
      throw Error('Open your account again.');
    };
    const next=pending.then(async()=>{
      if(typeof navigator!=='undefined'&&navigator.locks)return navigator.locks.request(database,apply);
      return apply();
    });
    pending=next.catch(()=>{});
    return next;
  }
  function alive(row:WrittenLine){return row.at>now()-week;}
  async function read(owner:string,current:()=>boolean){
    const stored=await records.read();
    if(!current())return [];
    if(stored.some(row=>!alive(row)))await records.update(rows=>rows.filter(alive));
    if(!current())return [];
    return stored.filter(alive).map(row=>({...decode(row,owner),queuedAt:row.at}))
      .sort((a,b)=>a.sequence-b.sequence);
  }
  function listWaiting(owner:string):Promise<Waiting[]>{
    return run(owner,async current=>(await read(owner,current)).map(({command,status,reason,queuedAt})=>({
      ...command,status,reason,queuedAt,
    })),()=>[]);
  }
  function enqueueWaiting(input:WaitingCommand){
    const command=structuredClone(input);
    return run(command.owner,async current=>{
      if(!validCommand(command))throw Error('This needs a connection.');
      const saved=await records.update(rows=>{
        const items=rows.filter(alive);
        const prior=items.find(row=>row.id===command.operationId);
        if(prior){
          if(JSON.stringify(decode(prior,command.owner).command)!==JSON.stringify(command))throw Error('This line has changed.');
          return items;
        }
        if(items.length>=limit)throw Error('Send a waiting line first.');
        const sequence=1+Math.max(0,...items.map(row=>decode(row,command.owner).sequence));
        const entry:Entry={command,status:'queued',sequence};
        return [...items,{id:command.operationId,at:now(),text:JSON.stringify(entry),page:'',parts:[]}];
      });
      if(!current()||!saved.some(row=>row.id===command.operationId))throw Error('Open your account again.');
      changed();
    });
  }
  function discardWaiting(owner:string,operationId:string,requireQueued=false){
    return run(owner,async current=>{
      await records.update(rows=>{
        if(requireQueued&&!rows.some(row=>alive(row)&&row.id===operationId&&decode(row,owner).status==='queued'))
          throw Error('This line has already changed.');
        return rows.filter(row=>alive(row)&&row.id!==operationId);
      });
      if(current())changed();
    });
  }
  function replayWaiting(owner:string,send?:Replay){
    return run(owner,async current=>{
      const items=await read(owner,current);
      let sent=0;
      for(const entry of items){
        if(!current())break;
        if(entry.status==='conflict')continue;
        const command=entry.command;
        let result:Receipt;
        try{
          if(command.kind==='line'){
            if(!send)break;
            result=await send(command,current);
          }else result=await tick(command);
        }catch(error){
          const code=error&&typeof error==='object'&&'code' in error?error.code:undefined;
          if(code!=='conflict'&&code!=='not_found'&&code!=='invalid')break;
          result={status:'conflict',reason:code==='not_found'?'This is no longer here.':'This changed on another device.'};
        }
        if(!current())break;
        const reason=result?.status==='conflict'?result.reason:undefined;
        await records.update(rows=>rows.flatMap(row=>{
          if(row.id!==command.operationId)return [row];
          if(!reason)return [];
          const item=decode(row,owner);
          return [{...row,text:JSON.stringify({...item,status:'conflict',reason})}];
        }));
        if(!current())break;
        if(!reason)sent++;
        changed();
      }
      return sent;
    },()=>0);
  }
  return {enqueueWaiting,queueTick:(job:Tick)=>enqueueWaiting(job),listWaiting,discardWaiting,
    replayWaiting,replayTicks:(owner:string)=>replayWaiting(owner),clear:records.clear};
}

const queue=deviceOutbox();
export const {queueTick,enqueueWaiting,listWaiting,discardWaiting,replayTicks,replayWaiting}=queue;

/** Call from the enabled host. A session change never hands an old queue to the next account. */
export function watchWaitingOwner(){
  let previous=binding();
  function refresh(){
    const next=binding(),prior=previous;
    previous=next;
    if(prior&&prior.key!==next?.key)void queue.clear(prior.key).catch(()=>{});
  }
  const stopSession=subscribeDeviceSession(refresh),stopAccount=onAccountChange(refresh);
  return ()=>{stopSession();stopAccount();};
}
