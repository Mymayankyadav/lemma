import {createElement, lazy, type ComponentProps, type ComponentType} from 'react';

const delays=[500,1500];
let attemptNumber=0;

const moduleFetchFailure=/failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module/i;

/** The browser's message when a dynamic import, or any module in its static graph, could not be fetched. */
export function isModuleFetchError(error:unknown):boolean {
 return error instanceof Error&&moduleFetchFailure.test(error.message);
}

function moduleUrl(error:unknown):URL|null {
 if(!isModuleFetchError(error))return null;
 const message=(error as Error).message;
 const source=message.match(/(?:https?|capacitor):\/\/[^\s)]+/)?.[0];
 if(!source)return null;
 try{
  const url=new URL(source);
  return url.protocol===window.location.protocol&&url.host===window.location.host&&/\.[cm]?[jt]sx?$/.test(url.pathname)?url:null;
 }catch{return null;}
}

/** Cache a successful import and share the same retry budget across intent and rendering. The `?lemma-retry` import
 *  recovers a failed top-level module only: the browser keeps a failed static dependency in this document's module map
 *  under its own URL, so a re-keyed parent fails again. At boot, `runBoot` reloads the document for that case (BUG2219). */
export function createLazyModule<T>(load:()=>Promise<T>){
 let pending:Promise<T>|undefined, resolved:T|undefined;
 let failedUrl:URL|null=null;
 const read=()=>pending??=retry().then(module=>{resolved=module;return module;}).catch(error=>{pending=undefined;throw error;});
 async function retry():Promise<T>{
  for(let attempt=0;;attempt++){
   try{
    if(failedUrl){
     // A browser may remember the rejected module fetch for this document.
     const url=new URL(failedUrl);
     url.searchParams.set('lemma-retry',String(++attemptNumber));
     return await import(/* @vite-ignore */ url.href) as T;
    }
    return await load();
   }catch(error){
    if(typeof window!=='undefined')failedUrl=moduleUrl(error)??failedUrl;
    if(attempt===delays.length)throw error;
    await new Promise(resolve=>setTimeout(resolve,delays[attempt]));
   }
  }
 }
 return {read,peek:()=>resolved,warm:()=>{void read().catch(()=>undefined);}};
}

const failedComponents=new Set<()=>void>();

/** React.lazy keeps a rejected promise even when the module loader can read again. */
export function resetFailedLazyComponents(){
 for(const reset of failedComponents)reset();
 failedComponents.clear();
}

type ImportableComponent=ComponentType<any>;

export function lazyFromModule<C extends ImportableComponent>(read:()=>Promise<{default:C}>){
 const load=()=>read().catch(error=>{
  failedComponents.add(reset);
  throw error;
 });
 let Body=lazy(load);
 function reset(){Body=lazy(load);}
 return function RetryableComponent(props:ComponentProps<typeof Body>){return createElement(Body,props);};
}

export function retryLazy<C extends ImportableComponent>(load:()=>Promise<{default:C}>){
 return lazyFromModule(createLazyModule(load).read);
}

export function retryNamed<T,C extends ImportableComponent>(load:()=>Promise<T>,select:(module:T)=>C){
 const chunk=createLazyModule(load);
 return lazyFromModule<C>(()=>chunk.read().then(module=>({default:select(module)})));
}

/** Warm after paint so speculative downloads never hold up the initial render. */
export function afterPaintOnIdle(run:()=>void){
 const supportsIdle=typeof window.requestIdleCallback==='function';
 let task:number|undefined;
 const frame=requestAnimationFrame(()=>{
  task=supportsIdle?window.requestIdleCallback(run,{timeout:2000}):window.setTimeout(run,300);
 });
 return ()=>{
  cancelAnimationFrame(frame);
  if(task!==undefined){if(supportsIdle)window.cancelIdleCallback(task);else window.clearTimeout(task);}
 };
}

type BootStorage=Pick<Storage,'getItem'|'setItem'|'removeItem'>;
export type BootRecovery={storage?:BootStorage|null;reload?:()=>void};

/** BUG2219: set before Lemma reloads itself after a boot chunk failed; cleared once a boot completes. */
export const BOOT_RELOAD_KEY='lemma.boot-chunk-reload';

function bootStorage(recovery:BootRecovery):BootStorage|null{
 if(recovery.storage!==undefined)return recovery.storage;
 try{return typeof sessionStorage==='undefined'?null:sessionStorage;}catch{return null;}
}

/** A module fetch that failed during boot cannot be retried in this document, so reload it once (a fresh module map).
 *  The session guard makes a second failure in the reloaded document fall through to the recovery page, never a loop.
 *  Returns whether a reload was started. */
export function reloadOnceAfterBootFailure(error:unknown,recovery:BootRecovery={}):boolean{
 if(!isModuleFetchError(error))return false;
 const storage=bootStorage(recovery);
 if(!storage)return false;
 try{
  if(storage.getItem(BOOT_RELOAD_KEY)!==null)return false;
  storage.setItem(BOOT_RELOAD_KEY,String(Date.now()));
 }catch{return false;}
 (recovery.reload??(()=>window.location.reload()))();
 return true;
}

/** Load the app, then mount it and wait for what the first screen needs. A module-fetch failure at either step reloads
 *  the document once; after that, a failed app load shows `recover` and a failed first-screen chunk leaves the app's own
 *  error screen in place. Any other error is rethrown unchanged. */
export async function runBoot<T>(app:{read:()=>Promise<T>},mount:(module:T)=>unknown,recover:()=>void,
 recovery:BootRecovery={}):Promise<void>{
 let module:T;
 try{module=await app.read();}catch(error){
  if(!reloadOnceAfterBootFailure(error,recovery))recover();
  return;
 }
 try{
  await mount(module);
 }catch(error){
  if(reloadOnceAfterBootFailure(error,recovery)||isModuleFetchError(error))return;
  throw error;
 }
 try{bootStorage(recovery)?.removeItem(BOOT_RELOAD_KEY);}catch{/* Storage can be unavailable; the guard then never set. */}
}
