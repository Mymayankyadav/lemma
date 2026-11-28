import type {DataMode} from '../data/mode';

/** The demo adapter keeps all changes in memory, so persistence warnings do not apply. */
export const OFFLINE_READY_MESSAGE='Lemma is ready to open offline. Changes still require a connection to save.';
export function offlineReadyNotice(mode:DataMode):string|null {
 return mode==='live'?OFFLINE_READY_MESSAGE:null;
}

export const OFFLINE_SETUP_MESSAGE='Offline app setup failed. You can still use Lemma while online.';
let setupFailed=false;
const listeners=new Set<()=>void>();

export const offlineSetupFailed=()=>setupFailed;
export function subscribeOfflineSetup(listener:()=>void){
 listeners.add(listener);
 return()=>{listeners.delete(listener);};
}

/** Registration can report the same failure through multiple callbacks. */
export function reportOfflineSetupFailure(){
 if(setupFailed)return false;
 setupFailed=true;
 for(const listener of listeners)listener();
 return true;
}
