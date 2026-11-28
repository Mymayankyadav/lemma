import type {DataMode} from './mode';
import {LemmaError} from './api';
import {authGeneration,authOwner} from './authBoundary';

/** Keep synchronous adapter selection while fetching the implementation on the first operation. */
export function deferredApi<T extends {readonly mode:DataMode}>(
 mode:T['mode'], load:()=>Promise<T>, omitted:readonly (keyof T)[] = [],
):T{
 let pending:Promise<T>|undefined;
 return new Proxy({mode} as T,{
  get(target,property){
   if(property==='mode')return target.mode;
   if(typeof property!=='string'||['then','catch','finally'].includes(property)||omitted.includes(property as keyof T))return undefined;
   return (...args:unknown[])=>{
    const generation=authGeneration(),owner=mode==='live'?authOwner():null;
    pending??=load().catch(error=>{pending=undefined;throw error;});
    return pending.then(api=>{
     if(owner&&authGeneration()!==generation)throw new LemmaError('auth','The signed-in account changed. Reopen this screen.');
     const method=api[property as keyof T];
     if(typeof method!=='function')throw new TypeError('Unknown '+mode+' adapter method: '+property);
     return Reflect.apply(method,api,args);
    });
   };
  },
 });
}
