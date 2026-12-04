// Mode-aware quick-capture facade. Demo never imports the live SDK.
import {getMode} from '../mode';
import type {QuickCaptureApi} from './contract';
import {createDemoQuickCaptureApi} from './demo';
import {createLiveQuickCaptureApi} from './live';

export type * from './contract';
let cached:QuickCaptureApi|null=null;
export function getQuickCaptureApi():QuickCaptureApi{
 const mode=getMode();
 if(!cached||cached.mode!==mode)cached=mode==='demo'?createDemoQuickCaptureApi():createLiveQuickCaptureApi();
 return cached;
}
export function setQuickCaptureApiForTests(api:QuickCaptureApi|null):void{cached=api;}
