import type {LemmaApi} from './api';
import {deferredApi} from './deferredApi';
import {observeCoreCall} from './sync/notebookCalls';
import {getMode,getDemoProfile,type DataMode,type DemoProfile} from './mode';

const loadLive=()=>import('./live/adapter');
const loadDemo=()=>import('./demo/entry');
const live=deferredApi<LemmaApi>('live',async()=>new (await loadLive()).LiveAdapter(),[],observeCoreCall);
const demos:Partial<Record<DemoProfile,LemmaApi>>={};

function demoApi(profile:DemoProfile):LemmaApi{
 return demos[profile]??=deferredApi('demo',async()=>(await loadDemo()).demoAdapter(profile),[],observeCoreCall);
}

export function warmCoreData(mode:DataMode){void (mode==='demo'?loadDemo():loadLive()).catch(()=>undefined);}

/** Preview-only adapter. Never dispatch first-card mutations to the live adapter. */
export function getFirstCardDemoApi():LemmaApi|null{
 return getMode()==='demo'&&getDemoProfile()==='first-use'?demoApi('first-use'):null;
}

export function getApi():LemmaApi{
 return getMode()==='live'?live:demoApi(getDemoProfile());
}

export * from './types';
export * from './api';
