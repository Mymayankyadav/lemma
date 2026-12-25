import type {Way} from '../app/line/ways';
import {authOwner,onAccountChange} from '../data/authBoundary';
import {getMode} from '../data/mode';
import {lineOn} from '../ui/line/flag';
import {recentSession} from '../ui/v7/recentScope';
import type {LemmaNativePlugin,NativePlace} from './bridge';
import {platformPort} from './port';

const controls=/[\u0000-\u001f\u007f\\]/;
function destination(to:string){
  if(typeof to!=='string'||controls.test(to))return false;
  if(/^web:(?:pages|stars|reading|history|downloads)$/.test(to))return true;
  try{
    const url=new URL(to,'https://localhost');
    if(to.startsWith('/')&&!to.startsWith('//'))return url.origin==='https://localhost';
    return to.startsWith('https://')&&url.protocol==='https:'&&!url.username&&!url.password;
  }catch{return false;}
}
/** Bound the native message without changing or inventing an address. */
export function nativePlaces(items:readonly Way[]):NativePlace[]{
  const result:NativePlace[]=[];
  for(const item of items){
    if(result.length>=300)break;
    if(typeof item.path!=='string'||!item.path.startsWith('/')||item.path.startsWith('//')||
      Array.from(item.path).length>200||controls.test(item.path)||/[?#\s]/.test(item.path)||
      typeof item.name!=='string'||!item.name.trim()||controls.test(item.name)||!destination(item.to)||
      typeof item.sign!=='string'||!/^[a-z][a-z0-9-]{0,23}$/.test(item.sign)||result.some(row=>row.path===item.path))continue;
    const tone=item.tone&&/^[a-z][a-z0-9-]{0,23}$/.test(item.tone)?item.tone:undefined;
    const also=item.also?.filter(word=>typeof word==='string'&&!!word.trim()&&!controls.test(word)&&Array.from(word).length<=120).slice(0,24);
    const seen=Number.isSafeInteger(item.seen)&&item.seen!>=0?item.seen:undefined;
    result.push({path:item.path,name:Array.from(item.name).slice(0,120).join(''),to:item.to,sign:item.sign,
      ...(tone?{tone}:{}),...(also?.length?{also}:{}),...(seen!==undefined?{seen}:{})});
  }
  return result;
}

type Context={session:()=>string|null;ready:()=>boolean;available:()=>boolean;enabled:()=>boolean;
  send:(items:readonly NativePlace[])=>Promise<void>};
/** Serialize table writes with sign-out cleanup, including an already pending native write. */
export function createPlacesSync(context:Context){
  let desired:{session:string;key:string;items:NativePlace[]}|undefined;
  let sent:{session:string;key:string}|undefined;
  let dirty=false;
  let tail=Promise.resolve();
  function enqueue(action:()=>Promise<void>){
    const result=tail.then(action);
    tail=result.catch(()=>{});
    return result;
  }
  const current=()=>context.enabled()&&context.session();
  function flush(force=false){
    return enqueue(async()=>{
      const row=desired;
      if(!row||row.session!==current()||!context.ready()||!context.available())return;
      if(!force&&sent?.session===row.session&&sent.key===row.key)return;
      if(row.items.length)dirty=true;
      await context.send(row.items);
      dirty=row.items.length>0;
      if(row.session===current())sent={session:row.session,key:row.key};
    });
  }
  return {
    publish(items:readonly Way[],session:string){
      if(session!==current())return Promise.resolve();
      const bounded=nativePlaces(items);
      desired={session,key:JSON.stringify(bounded),items:bounded};
      return flush();
    },
    flush,
    forgetStale(){if(desired?.session!==current())desired=undefined;if(sent?.session!==current())sent=undefined;},
    clear(){
      if(!context.enabled()&&!dirty)return Promise.resolve();
      sent=undefined;
      return enqueue(async()=>{
        if(context.available()){await context.send([]);dirty=false;}
        // A previous in-flight publish may have finished while this clear waited.
        sent=undefined;
      });
    },
  };
}

let bridge:LemmaNativePlugin|undefined;
let ready=()=>false;
export const PLACES_READY='lemma:places-ready';
export function nativePlacesAvailable():boolean{
  try{
    const capability=platformPort.discover();
    return capability.kind==='legacy-android'&&capability.methods.includes('placesSet')&&platformPort.life.supports('browserWay');
  }catch{return false;}
}
export function placesSessionReady():boolean{return getMode()==='live'&&!!authOwner()&&ready();}
export function announcePlacesReady(){if(typeof window!=='undefined')window.dispatchEvent(new Event(PLACES_READY));void flushPlaces();}
const sync=createPlacesSync({
  session:()=>getMode()==='live'&&authOwner()?recentSession():null,
  enabled:lineOn,ready:()=>ready(),
  available:()=>{
    return !!bridge?.placesSet&&nativePlacesAvailable();
  },
  send:async items=>{if(!bridge?.placesSet)throw Error('Places are unavailable.');await bridge.placesSet({items});},
});
onAccountChange(()=>{sync.forgetStale();if(typeof window!=='undefined')window.dispatchEvent(new Event(PLACES_READY));});
export function bindPlaces(native:LemmaNativePlugin,isReady:()=>boolean){bridge=native;ready=isReady;}
export function publishPlaces(items:readonly Way[],session=recentSession()):Promise<void>{
  return sync.publish(items,session).catch(()=>{});
}
export function flushPlaces(force=false):Promise<void>{return sync.flush(force).catch(()=>{});}
/** This rejects on failure so account setup waits for the existing cleanup retry. */
export function clearPlaces():Promise<void>{return sync.clear();}
