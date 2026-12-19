import type {DataMode} from './mode';
import {LemmaError} from './api';
import {authGeneration,authOwner} from './authBoundary';

export type ObserveAdapterCall=(property:PropertyKey,args:unknown[],invoke:()=>Promise<unknown>)=>Promise<unknown>;
/** Keep synchronous adapter selection while fetching the implementation on the first operation. */
export function deferredApi<T extends {readonly mode:DataMode}>(
 mode:T['mode'], load:()=>Promise<T>, omitted:readonly (keyof T)[] = [],observe?:ObserveAdapterCall,
):T{
 let pending:Promise<T>|undefined;
 const target={mode} as T;
 const unavailable=(property:PropertyKey)=>typeof property!=='string'||['then','catch','finally'].includes(property)||omitted.includes(property as keyof T);
 function expose(property:PropertyKey){
  if(Reflect.has(target,property)||unavailable(property))return;
  // Keep the adapter's methods stable and configurable, as on a concrete adapter.
  // Observers and test doubles can inspect or replace a method without loading it.
  Reflect.defineProperty(target,property,{configurable:true,writable:true,enumerable:false,value:(...args:unknown[])=>{
    const generation=authGeneration(),owner=mode==='live'?authOwner():null;
    const invoke=()=>{
     pending??=load().catch(error=>{pending=undefined;throw error;});
     return pending.then(api=>{
     if(owner&&authGeneration()!==generation)throw new LemmaError('auth','The signed-in account changed. Reopen this screen.');
     const method=api[property as keyof T];
     if(typeof method!=='function')throw new TypeError('Unknown '+mode+' adapter method: '+String(property));
     return Reflect.apply(method,api,args);
     });
    };
    return observe?observe(property,args,invoke):invoke();
   }});
 }
 return new Proxy(target,{
  get(target,property,receiver){
   if(unavailable(property))return undefined;
   expose(property);
   return Reflect.get(target,property,receiver);
  },
  getOwnPropertyDescriptor(target,property){
   expose(property);
   return Reflect.getOwnPropertyDescriptor(target,property);
  },
 });
}
