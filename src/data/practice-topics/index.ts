// N57.1 facade; N57.2 replaces the read-only live placeholder with RPC-backed actions.
import {getMode} from '../mode';
import {deferredApi} from '../deferredApi';
import type {PracticeTopicApi} from './contract';
export type * from './contract';
let cached:PracticeTopicApi|null=null;
/** All v6 callers access the module through this mode-aware, test-injectable API. */
export function getPracticeTopicApi():PracticeTopicApi{
 const mode=getMode();
 if(!cached||cached.mode!==mode)
  cached=mode==='demo'?deferredApi('demo',async()=>(await import('./demo')).createDemoPracticeTopicApi())
   :deferredApi('live',async()=>(await import('./live')).createLivePracticeTopicApi());
 return cached;
}
export function setPracticeTopicApiForTests(api:PracticeTopicApi|null):void{cached=api}
