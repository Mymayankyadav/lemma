import {authGeneration,authOwner,authSignedOut} from './authBoundary';
import {readDeviceSession,subscribeDeviceSession} from './deviceSession';
import {getDemoProfile,getMode} from './mode';

export const database='lemma-line-outbox';
export const OUTBOX_CHANGED='lemma:line-outbox-changed';
export type Binding={owner:string;key:string};
export function binding():Binding|null {
  if(getMode()==='demo'){
    const owner='demo:'+getDemoProfile();
    return {owner,key:owner};
  }
  const session=readDeviceSession();
  if(!session||authSignedOut()||session.ownerId!==authOwner())return null;
  return {owner:session.ownerId,key:session.ownerId+':'+session.sessionId};
}

/** The last removal deletes the key. Check for this session's key only,
 * without reading any sealed value or creating a database on first use. */
export async function hasWaitingKey(key:string,db:IDBFactory=indexedDB):Promise<boolean> {
  if(db.databases&&!(await db.databases()).some(item=>item.name===database))return false;
  return new Promise((resolve,reject)=>{
    const request=db.open(database);
    request.onupgradeneeded=()=>{
      request.transaction?.abort();
      resolve(false);
    };
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const connection=request.result;
      try{
        const check=connection.transaction('lists','readonly').objectStore('lists').getKey(key);
        check.onsuccess=()=>resolve(check.result===key);
        check.onerror=()=>reject(check.error);
      }catch(error){reject(error);}
      finally{connection.close();}
    };
  });
}

type Worker=Pick<typeof import('./outbox'),'watchWaitingOwner'|'resumeWaiting'>;

/** One shell listener, independent of the selected appearance. A delayed
 * storage check or chunk load cannot move work into another account. */
export function startOutbox(enabled:boolean,load:()=>Promise<Worker>,refresh:()=>void,
  present=hasWaitingKey,scope=binding) {
  if(typeof indexedDB==='undefined')return;
  let active=true,watch:(()=>void)|undefined;
  let running:string|undefined;
  const check=async()=>{
    const account=scope(),generation=authGeneration();
    if(!active||!account)return;
    const key=account.key,tag=JSON.stringify([key,generation]);
    if(running===tag)return;
    running=tag;
    const current=()=>active&&scope()?.key===key&&authGeneration()===generation;
    try{
      if(!enabled&&!await present(key))return;
      if(!current())return;
      const worker=await load();
      if(!current())return;
      watch??=worker.watchWaitingOwner();
      if(navigator.onLine===false)return;
      const count=await worker.resumeWaiting(account.owner,current);
      if(count&&current())refresh();
    }finally{
      if(running===tag)running=undefined;
    }
  };
  const request=()=>queueMicrotask(()=>void check().catch(()=>{}));
  const visible=()=>{if(document.visibilityState==='visible')request();};
  const stop=subscribeDeviceSession(request);
  window.addEventListener('online',request);
  window.addEventListener(OUTBOX_CHANGED,request);
  document.addEventListener('visibilitychange',visible);
  request();
  return ()=>{
    active=false;
    stop();
    watch?.();
    window.removeEventListener('online',request);
    window.removeEventListener(OUTBOX_CHANGED,request);
    document.removeEventListener('visibilitychange',visible);
  };
}
