import type {DataMode} from './mode';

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
    pending??=load().catch(error=>{pending=undefined;throw error;});
    return pending.then(api=>{
     const method=api[property as keyof T];
     if(typeof method!=='function')throw new TypeError('Unknown '+mode+' adapter method: '+property);
     return Reflect.apply(method,api,args);
    });
   };
  },
 });
}
