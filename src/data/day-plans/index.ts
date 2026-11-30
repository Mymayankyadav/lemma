// N60.2: mode-aware day-plan facade, with explicit test injection.
import {getMode} from '../mode';
import {deferredApi} from '../deferredApi';
import type {DayPlanApi} from './contract';
import {getStudyApi} from '../study';
export type * from './contract';
let cached:DayPlanApi|null=null;
export function getDayPlanApi():DayPlanApi{
 const mode=getMode();
 if(!cached||cached.mode!==mode){
  if(mode==='demo'){
   const study=getStudyApi();
   cached=deferredApi('demo',async()=>(await import('./demo')).createDemoDayPlanApi(undefined,study));
  }else cached=deferredApi('live',async()=>(await import('./live')).createLiveDayPlanApi());
 }
 return cached;
}
export function setDayPlanApiForTests(api:DayPlanApi|null):void{cached=api}
