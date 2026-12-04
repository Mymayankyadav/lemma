import {getDemoProfile,type DemoProfile} from '../mode';
import {DemoAdapter,demoSeedFixture} from './adapter';
import {makeStressStore} from './stress';

const adapters:Partial<Record<DemoProfile,DemoAdapter>>={};
function tabStorage(){try{return globalThis.sessionStorage;}catch{return undefined;}}

function createStressAdapter(profile:'stress'|'extreme'){
 // Unrelated virtual rows still materialize only when their route reads them.
 const start=performance.now();
 const fixture=makeStressStore(demoSeedFixture,profile,{deferSessions:true,deferNotes:true,deferAtlas:true,deferSources:true});
 const generated=performance.now();
 const adapter=new DemoAdapter({fixture,ownedFixture:true,scheduleVersionStorage:tabStorage()});
 const hydrated=performance.now();
 performance.measure('lemma-stress-fixture-generate',{start,end:generated});
 performance.measure('lemma-stress-fixture-hydrate',{start:generated,end:hydrated});
 return adapter;
}

/** One store per demo profile, shared by the API and the demo exam commands. */
export function demoAdapter(profile:DemoProfile=getDemoProfile()):DemoAdapter{
 return adapters[profile]??=(profile==='stress'||profile==='extreme'
  ?createStressAdapter(profile)
  :new DemoAdapter({firstUse:profile==='first-use',authoredCardStorage:tabStorage()}));
}
