import {authGeneration,authOwner,authSignedOut,onAccountChange} from '../../data/authBoundary';
import {readDeviceSession} from '../../data/deviceSession';
import {getDemoProfile,getMode} from '../../data/mode';

const liveSession=(owner:string|null,generation:number)=>JSON.stringify(['live',owner,generation]);
/** A render/write belongs to one account session, including sign-out and demo transitions. */
export function recentSession():string {
 return getMode()==='demo'?JSON.stringify(['demo',getDemoProfile()]):liveSession(authOwner(),authGeneration());
}
/** A saved notebook can mount before the SDK publishes its first identity. */
export function recentSessionForMountedView():string {
 if(getMode()==='live'&&!authSignedOut()&&!authOwner()){
  const restored=readDeviceSession();
  // Bind only to the first auth publication if it verifies the restored owner.
  if(restored)return liveSession(restored.ownerId,authGeneration()+1);
 }
 return recentSession();
}
export function subscribeRecentSession(update:()=>void):()=>void {
 const release=onAccountChange(update);
 window.addEventListener('storage',update);window.addEventListener('popstate',update);
 return ()=>{release();window.removeEventListener('storage',update);window.removeEventListener('popstate',update);};
}
/** Old keys have no owner provenance, so never migrate their private titles to a signed-in user. */
export function recentStorageKey(base:string,expectedSession=recentSession()):string|null {
 try {localStorage.removeItem(base);}catch{/* Unowned history is never read, even if removal is unavailable. */}
 if(expectedSession!==recentSession())return null;
 const owner=authOwner();
 if(getMode()==='live'&&!owner)return null;
 return base+':v2:'+JSON.stringify(getMode()==='demo'?['demo',getDemoProfile()]:['live',owner]);
}
