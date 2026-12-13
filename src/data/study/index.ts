// The study API for the current data mode. Screens call getStudyApi(); adapters live in demo.ts and live.ts.
import { getDemoProfile, getMode, type DataMode } from '../mode';
import { deferredApi } from '../deferredApi';
import {observeStudyCall} from '../sync/notebookCalls';
import type { StudyApi } from './contract';

export type * from './contract';
const loadDemo=()=>import('./demo'),loadLive=()=>import('./live');

export function warmStudyData(mode:DataMode){void (mode==='demo'?loadDemo():loadLive()).catch(()=>undefined);}

let cached: { api: StudyApi; firstUse: boolean } | null = null;
let testApi: StudyApi | null = null;
export function getStudyApi(): StudyApi {
 const mode = getMode();
  if (testApi?.mode === mode) return testApi;
  const firstUse = mode === 'demo' && getDemoProfile() === 'first-use';
  if (!cached || cached.api.mode !== mode || cached.firstUse !== firstUse)
    cached = {api:mode==='demo'
      ?deferredApi('demo',async()=>(await loadDemo()).createDemoStudyApi(firstUse),['replayTimerAction'])
      :deferredApi('live',async()=>(await loadLive()).createLiveStudyApi(),[],observeStudyCall),firstUse};
  return cached.api;
}
/** Tests only: use a fake adapter (pass null to reset). */
export function setStudyApiForTests(api: StudyApi | null): void { testApi = api; cached = null; }
