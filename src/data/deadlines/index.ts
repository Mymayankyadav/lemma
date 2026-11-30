// N56.1: stable module facade. N56.2 replaces the live placeholder with
// the owner-RLS and deadline_command RPC adapter without changing screens.
import {getMode} from '../mode';
import {deferredApi} from '../deferredApi';
import type {DeadlineApi} from './contract';
export type * from './contract';
let cached:DeadlineApi|null=null;
export function getDeadlineApi():DeadlineApi{
 const mode=getMode();
 if(!cached||cached.mode!==mode)
  cached=mode==='demo'?deferredApi('demo',async()=>(await import('./demo')).createDemoDeadlineApi())
   :deferredApi('live',async()=>(await import('./live')).createLiveDeadlineApi());
 return cached;
}
/** Tests only: provide a fake module; null resets the cache. */
export function setDeadlineApiForTests(api:DeadlineApi|null):void{cached=api}
