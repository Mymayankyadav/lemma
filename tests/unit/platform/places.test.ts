// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {Way} from '../../../src/app/line/ways';
import {publishAuth} from '../../../src/data/authBoundary';
import type {LemmaNativePlugin,NativeBrowserWayInput,NativePlace} from '../../../src/platform/bridge';
import {browserWayAvailable,browserWaySites,openBrowserWay} from '../../../src/platform/browser';
import {bindPlaces,createPlacesSync,nativePlaces} from '../../../src/platform/places';
import {platformPort} from '../../../src/platform/port';
import {createNativeSessionSync} from '../../../src/platform/session';

const table:Way[]=[{path:'/today',name:'Today',to:'/',sign:'sun'},
  {path:'/tutor/topology',name:'Topology',to:'/p/topology',sign:'layers',tone:'neel',also:['spaces'],seen:100}];
function state(){
  const value={session:'owner-a' as string|null,ready:true,available:true,enabled:true};
  const send=vi.fn<(_:readonly NativePlace[])=>Promise<void>>().mockResolvedValue(undefined);
  const sync=createPlacesSync({session:()=>value.session,ready:()=>value.ready,available:()=>value.available,enabled:()=>value.enabled,send});
  return {value,send,sync};
}
function host(methods=true){
  const headers=methods?[{name:'LemmaNative',methods:[{name:'placesSet',rtype:'promise'}]},
    {name:'LemmaLife',methods:[{name:'browserWay',rtype:'promise'}]}]:[];
  const send=vi.fn().mockResolvedValue({sites:[]});
  vi.stubGlobal('Capacitor',{isNativePlatform:()=>true,getPlatform:()=> 'android',PluginHeaders:headers,nativePromise:send});
  vi.stubGlobal('androidBridge',{postMessage:vi.fn()});
  return {headers,send};
}
beforeEach(()=>{
  history.replaceState({},'','/lemma/?flags=v8Look,v12Look,lineLook');publishAuth({id:'owner-a'});
  bindPlaces({placesSet:vi.fn().mockResolvedValue(undefined)} as unknown as LemmaNativePlugin,()=>true);
});
afterEach(()=>{publishAuth(null);vi.restoreAllMocks();vi.unstubAllGlobals();history.replaceState({},'','/lemma/');});

describe('the one native place table',()=>{
  it('sends one copy for an unchanged table and sends a changed address',async()=>{
    const {sync,send}=state();await sync.publish(table,'owner-a');await sync.publish(structuredClone(table),'owner-a');
    expect(send).toHaveBeenCalledExactlyOnceWith(table);
    await sync.publish([{...table[0],to:'/calendar?view=day'}],'owner-a');
    expect(send).toHaveBeenCalledTimes(2);expect(send.mock.calls[1][0][0].to).toBe('/calendar?view=day');
  });
  it('keeps the latest table until native session setup is ready',async()=>{
    const {sync,send,value}=state();value.ready=false;
    await sync.publish(table,'owner-a');await sync.publish([table[0]],'owner-a');expect(send).not.toHaveBeenCalled();
    value.ready=true;await sync.flush();expect(send).toHaveBeenCalledExactlyOnceWith([table[0]]);
  });
  it('sends nothing to an old app or for a never-enabled flag-off session',async()=>{
    const {sync,send,value}=state();value.available=false;await sync.publish(table,'owner-a');await sync.clear();
    expect(send).not.toHaveBeenCalled();value.available=true;value.enabled=false;await sync.publish(table,'owner-a');await sync.clear();
    expect(send).not.toHaveBeenCalled();
  });
  it('orders sign-out clearing after an in-flight write and before the next owner table',async()=>{
    const {sync,send,value}=state();let finish!:()=>void;
    send.mockImplementationOnce(()=>new Promise<void>(resolve=>{finish=resolve;}));
    const first=sync.publish(table,'owner-a');await vi.waitFor(()=>expect(send).toHaveBeenCalledOnce());
    value.session=null;sync.forgetStale();const clear=sync.clear();
    value.session='owner-b';value.ready=false;const next=sync.publish([{...table[0],name:'B today'}],'owner-b');
    expect(send).toHaveBeenCalledOnce();finish();await Promise.all([first,clear,next]);
    expect(send.mock.calls.map(call=>call[0])).toEqual([table,[]]);
    value.ready=true;await sync.flush();expect(send.mock.calls[2][0][0].name).toBe('B today');
    await sync.publish(table,'owner-a');expect(send).toHaveBeenCalledTimes(3);
  });
  it('clears an attempted write after the flag is turned off, including a lost reply',async()=>{
    const {sync,send,value}=state();send.mockRejectedValueOnce(Error('Reply lost'));
    await expect(sync.publish(table,'owner-a')).rejects.toThrow('Reply lost');
    value.enabled=false;await sync.clear();expect(send.mock.calls.map(call=>call[0])).toEqual([table,[]]);
  });
  it('retries a failed write without accepting it as the sent table and refreshes on background',async()=>{
    const {sync,send}=state();send.mockRejectedValueOnce(Error('Unavailable'));
    await expect(sync.publish(table,'owner-a')).rejects.toThrow();await sync.publish(table,'owner-a');
    await sync.flush();expect(send).toHaveBeenCalledTimes(2);await sync.flush(true);expect(send).toHaveBeenCalledTimes(3);
  });
  it('limits transport without inventing or shortening a route',()=>{
    const many=Array.from({length:301},(_,i)=>({...table[0],path:'/today/'+i,name:'x'.repeat(121)}));
    const result=nativePlaces(many);expect(result).toHaveLength(300);expect(result[0].name).toHaveLength(120);
    expect(nativePlaces([{...table[0],path:'/'+ 'x'.repeat(200)},{...table[0],to:'javascript:run()'},
      {...table[0],to:'//another.example'},{...table[0],sign:'x'.repeat(25)}])).toEqual([]);
    expect(nativePlaces([{...table[1],tone:'x'.repeat(25)}])[0].tone).toBeUndefined();
  });
  it('holds the existing native sign-out boundary until the empty place table is accepted',async()=>{
    const {sync,send,value}=state();await sync.publish(table,'owner-a');value.session=null;sync.forgetStale();
    let finish!:()=>void;send.mockImplementationOnce(()=>new Promise<void>(resolve=>{finish=resolve;}));
    const native={setSession:vi.fn(),clearSession:vi.fn().mockResolvedValue(undefined),timerClear:vi.fn().mockResolvedValue(undefined),
      remindersSet:vi.fn().mockResolvedValue({scheduled:0}),shortcutsSet:vi.fn().mockResolvedValue(undefined),calendarRemoveAll:vi.fn().mockResolvedValue({deleted:0})};
    const ready=vi.fn();const session=createNativeSessionSync(native,{isCurrent:()=>true,onReady:ready,onFailure:vi.fn(),clearPlaces:()=>sync.clear()});
    session.update({ownerId:null,generation:2,session:null});
    await vi.waitFor(()=>expect(send).toHaveBeenCalledTimes(2));expect(ready).not.toHaveBeenCalled();finish();
    await vi.waitFor(()=>expect(ready).toHaveBeenCalledOnce());expect(send.mock.calls[1][0]).toEqual([]);
  });
});

describe('the advertised Personal browser way',()=>{
  it('requires both new methods and a current native-ready owner, making no speculative calls',async()=>{
    const {headers,send}=host(false);expect(browserWayAvailable()).toBe(false);expect(await browserWaySites()).toEqual([]);
    expect(await openBrowserWay('history')).toBe('unsupported');expect(send).not.toHaveBeenCalled();
    headers.push({name:'LemmaLife',methods:[{name:'browserWay',rtype:'promise'}]});expect(browserWayAvailable()).toBe(false);
    headers.push({name:'LemmaNative',methods:[{name:'placesSet',rtype:'promise'}]});expect(browserWayAvailable()).toBe(true);
    bindPlaces({} as LemmaNativePlugin,()=>false);expect(browserWayAvailable()).toBe(false);expect(await browserWaySites()).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });
  it('returns only bounded valid Personal first-page sites and sends no private fields',async()=>{
    const {send}=host();send.mockResolvedValue({sites:[{name:'First',address:'https://first.example/'},
      {name:'Private',address:'https://private.example/',private:true},{name:'Credentials',address:'https://a:b@secret.example/'},
      {name:'Unsafe',address:'javascript:run()'},...Array.from({length:30},(_,i)=>({name:'Site '+i,address:'https://site'+i+'.example/'}))]});
    const sites=await browserWaySites();expect(sites).toHaveLength(24);expect(sites[0].name).toBe('First');
    expect(sites.some(site=>/private|secret/.test(site.address))).toBe(false);
    expect(send).toHaveBeenCalledExactlyOnceWith('LemmaLife','browserWay',{action:'list'});
  });
  it('opens only a named browser list and preserves explicit host refusals',async()=>{
    const {send}=host();send.mockResolvedValueOnce({ok:true}).mockResolvedValueOnce({ok:false,error:'unsupported'});
    expect(await openBrowserWay('history')).toBe('opened');expect(await openBrowserWay('downloads')).toBe('unsupported');
    expect(await platformPort.life.browserWay({action:'open',page:'private'} as unknown as NativeBrowserWayInput)).toEqual({ok:false,error:'invalid_request'});
    expect(send.mock.calls).toEqual([['LemmaLife','browserWay',{action:'open',page:'history'}],['LemmaLife','browserWay',{action:'open',page:'downloads'}]]);
  });
  it('discards a returned list or acknowledgement after the owner changes',async()=>{
    const {send}=host();send.mockImplementationOnce(async()=>{publishAuth({id:'owner-b'});return {sites:[{name:'A only',address:'https://a.example/'}]};});
    expect(await browserWaySites()).toEqual([]);
    send.mockImplementationOnce(async()=>{publishAuth({id:'owner-c'});return {ok:true};});
    expect(await openBrowserWay('stars')).toBe('failed');
  });
  it('does not ask the native browser for places when the new look is off',async()=>{
    const {send}=host();history.replaceState({},'','/lemma/?flags=v8Look,v12Look');expect(browserWayAvailable()).toBe(false);
    expect(await browserWaySites()).toEqual([]);expect(await openBrowserWay('pages')).toBe('unsupported');expect(send).not.toHaveBeenCalled();
  });
});
