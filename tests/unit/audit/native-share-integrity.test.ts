import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act} from 'react';
import type {Root} from 'react-dom/client';
import {publishAuth} from '../../../src/data/authBoundary';
import type {SharedItem} from '../../../src/platform/bridge';
import {startNative} from '../../../src/platform/start';
import {acknowledgeCaptureText,holdCaptureText,peekCaptureText,takeCaptureText,takeSharedSources} from '../../../src/platform/share';

const f=vi.hoisted(()=>({native:null as any,items:[] as SharedItem[],launchUrl:null as string|null,restoringOwner:false,
 savedSession:null as {ownerId:string;sessionId:string}|null,
 onAppState:null as ((event:{isActive:boolean})=>void)|null,ack:vi.fn(),toast:vi.fn(),roots:[] as Array<{root:Root;host:Node}>}));
vi.mock('react-dom/client',async importOriginal=>{
 const actual=await importOriginal<typeof import('react-dom/client')>();
 return {...actual,createRoot:(...args:Parameters<typeof actual.createRoot>)=>{
  const root=actual.createRoot(...args);f.roots.push({root,host:args[0]});return root;
 }};
});
vi.mock('../../../src/data/live/client',()=>({liveClient:()=>({auth:{onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},rpc:async()=>({data:{},error:null})})}));
vi.mock('../../../src/data/authBoundary',async importOriginal=>{
 const actual=await importOriginal<typeof import('../../../src/data/authBoundary')>();
 return {...actual,authSignedOut:()=>!f.restoringOwner&&actual.authSignedOut()};
});
vi.mock('../../../src/data/deviceSession',async importOriginal=>({
 ...await importOriginal<typeof import('../../../src/data/deviceSession')>(),
 readDeviceSession:()=>f.savedSession??(f.restoringOwner?{ownerId:'owner-a',sessionId:'saved-session'}:null),
}));
vi.mock('../../../src/data/env',()=>({supabaseUrl:'https://example.invalid',supabasePublishableKey:'fake'}));
vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live'}));
vi.mock('../../../src/data',()=>({getApi:()=>({getAuth:async()=>null,getHome:async()=>({projects:[],due:0}),getSettings:async()=>({timeZone:'UTC',notify:{enabled:false}})})}));
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>({activeStudyEntry:async()=>null,listCalendarBlocks:async()=>[]})}));
vi.mock('../../../src/data/parked-thoughts',()=>({getThoughtApi:()=>({})}));
vi.mock('../../../src/ui/Toast',()=>({toast:f.toast}));
vi.mock('../../../src/platform/bridge',()=>({lemmaNative:async()=>f.native}));
vi.mock('../../../src/platform/device',async importOriginal=>({
 ...await importOriginal<typeof import('../../../src/platform/device')>(),
 checkForUpdate:async()=>{},readDevicePref:()=>false,
}));
vi.mock('../../../src/platform/splash',()=>({whenRootPainted:()=>{}}));
vi.mock('../../../src/platform/NativeWelcome',()=>({default:()=>null}));
vi.mock('@capacitor/app',()=>({App:{getInfo:async()=>({version:'1'}),
 addListener:async(name:string,listener:(event:{isActive:boolean})=>void)=>{if(name==='appStateChange')f.onAppState=listener;return {};},
 getLaunchUrl:async()=>f.launchUrl?{url:f.launchUrl}:null,toggleBackButtonHandler:async()=>{},
}}));
vi.mock('@capacitor/core',()=>({Capacitor:{convertFileSrc:(path:string)=>path}}));
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 f.items=[];f.launchUrl=null;f.restoringOwner=false;f.savedSession=null;f.onAppState=null;
 localStorage.clear();
 publishAuth(null);publishAuth({id:'owner-a'});
 f.ack.mockReset().mockResolvedValue(undefined);f.toast.mockReset();
 while(takeCaptureText()!==null){/* drain the previous test */}takeSharedSources();
 f.native=new Proxy({pushToken:async()=>({configured:false,token:null}),timerPendingActions:async()=>({actions:[]}),shareTake:async()=>({items:f.items.splice(0)}),shareAck:f.ack},
  {get(target:any,key){if(key==='then')return undefined;return key in target?target[key]:async()=>({});}});
 vi.spyOn(window,'setInterval').mockReturnValue(1);vi.spyOn(window,'setTimeout').mockReturnValue(1);
});
async function start(launch=startNative){
 // Startup intentionally launches Welcome without awaiting it. Drain that
 // import and its real React render while this test still owns its DOM.
 await act(async()=>{await launch();await vi.dynamicImportSettled();});
}
async function resume(){
 await act(async()=>{f.onAppState!({isActive:true});await vi.dynamicImportSettled();});
}
function runCaptureAttempt(delay:number){
 const attempt=vi.mocked(window.setTimeout).mock.calls.find(([,ms])=>ms===delay)?.[0];
 if(typeof attempt!=='function')throw Error('Capture timer was not scheduled.');
 attempt();
}
afterEach(async()=>{
 await act(async()=>{await vi.dynamicImportSettled();});
 await act(async()=>{
  for(const {root,host} of f.roots.splice(0)){root.unmount();host.parentNode?.removeChild(host);}
 });
 vi.restoreAllMocks();vi.unstubAllGlobals();
});

it('opens an empty Capture draft from the Android launcher shortcut',async()=>{
 history.replaceState(null,'','#/review');
 f.launchUrl='https://mymayankyadav.github.io/lemma/#/?capture=1';
 const opened=vi.fn();window.addEventListener('v7:capture',opened);
 try{
  await start();expect(location.hash).toBe('#/');expect(takeCaptureText()).toBeNull();
  runCaptureAttempt(50);expect(opened).toHaveBeenCalledOnce();
 }finally{window.removeEventListener('v7:capture',opened);}
});

describe('native shares retain accepted input (#1795, #1796)',()=>{
 it('stops trying to open Capture once the shared text has been consumed',async()=>{
  f.items=[{kind:'text',text:'Shared proof'}];
  const consume=vi.fn(takeCaptureText);window.addEventListener('v7:capture',consume);
  try{
   await start();runCaptureAttempt(50);runCaptureAttempt(250);
   expect(consume).toHaveBeenCalledOnce();expect(consume).toHaveReturnedWith('Shared proof');
  }finally{window.removeEventListener('v7:capture',consume);}
 });
 it('preserves both texts drained together until each capture consumes one',async()=>{
  f.items=[{kind:'text',text:'Lemma one'},{kind:'text',text:'Lemma two'}];
  await start();
  expect(takeCaptureText()).toBe('Lemma one');expect(takeCaptureText()).toBe('Lemma two');expect(takeCaptureText()).toBeNull();
 });
 it('preserves separate share deliveries with the same text',async()=>{
  f.items=[{kind:'text',text:'Identical proof'},{kind:'text',text:'Identical proof'}];
  await start();
  expect(takeCaptureText()).toBe('Identical proof');expect(takeCaptureText()).toBe('Identical proof');expect(takeCaptureText()).toBeNull();
 });
 it('does not overwrite a text already waiting for capture',()=>{
  holdCaptureText('Original proof');holdCaptureText('New proof');
  expect(takeCaptureText()).toBe('Original proof');expect(takeCaptureText()).toBe('New proof');
 });
 it('keeps the remaining FIFO after the saved owner is verified and clears it on re-sign-in',async()=>{
  publishAuth(null);f.restoringOwner=true;
  f.items=[{kind:'text',text:'First proof'},{kind:'text',text:'Second proof'},{kind:'text',text:'Third proof'}];
  await start();
  const first=peekCaptureText();expect(first?.text).toBe('First proof');acknowledgeCaptureText(first!.id);
  f.restoringOwner=false;publishAuth({id:'owner-a'});
  const second=peekCaptureText();expect(second?.text).toBe('Second proof');acknowledgeCaptureText(second!.id);
  expect(peekCaptureText()?.text).toBe('Third proof');
  publishAuth(null);publishAuth({id:'owner-a'});
  expect(peekCaptureText()).toBeNull();
 });
 it('does not consume or acknowledge a native file when the bridge responds 404',async()=>{
  f.items=[{kind:'file',files:[{path:'local-notes',name:'proof.pdf',mime:'application/pdf',size:16}]}];
  const blob=vi.fn(async()=>new Blob(['Missing local file']));vi.stubGlobal('fetch',async()=>({ok:false,status:404,blob}));
  await start();
  expect(blob).not.toHaveBeenCalled();expect(takeSharedSources()).toEqual([]);expect(f.ack).not.toHaveBeenCalled();
  expect(f.toast).toHaveBeenCalledWith('Lemma could not open what was shared. Try again.',{tone:'danger'});
 });
 it.each([404,206,200])('retries a failed HTTP %s or wrong-size handoff after the native queue drains',async status=>{
  const bytes=new Blob(['0123456789abcdef']);
  f.items=[{kind:'file',files:[{path:'local-notes',name:'proof.pdf',mime:'application/pdf',size:bytes.size}]}];
  const readFailedBody=vi.fn(async()=>new Blob(['x']));
  const failed={ok:status!==404,status,blob:readFailedBody};
  const fetch=vi.fn().mockResolvedValueOnce(failed).mockResolvedValueOnce(failed)
   .mockResolvedValue({ok:true,status:200,blob:async()=>bytes});
  vi.stubGlobal('fetch',fetch);
  await start();
  expect(f.items).toHaveLength(0);expect(takeSharedSources()).toEqual([]);expect(f.ack).not.toHaveBeenCalled();
  await resume();
  expect(fetch).toHaveBeenCalledTimes(2);expect(takeSharedSources()).toEqual([]);expect(f.ack).not.toHaveBeenCalled();
  expect(readFailedBody).toHaveBeenCalledTimes(status===200?2:0);
  await resume();
  expect(fetch).toHaveBeenCalledTimes(3);expect(f.ack).toHaveBeenCalledExactlyOnceWith({paths:['local-notes']});
  expect(takeSharedSources().map(file=>[file.name,file.size])).toEqual([['proof.pdf',bytes.size]]);
  await resume();
  expect(fetch).toHaveBeenCalledTimes(3);expect(takeSharedSources()).toEqual([]);
 });
 it('drops a failed file handoff on account change before the next resume',async()=>{
  f.items=[{kind:'file',files:[{path:'local-notes',name:'proof.md',mime:'text/markdown',size:1}]}];
  const fetch=vi.fn(async()=>({ok:false,status:404}));vi.stubGlobal('fetch',fetch);
  await start();expect(fetch).toHaveBeenCalledOnce();
  publishAuth(null);publishAuth({id:'owner-b'});
  await resume();
  expect(fetch).toHaveBeenCalledOnce();expect(f.ack).not.toHaveBeenCalled();expect(takeSharedSources()).toEqual([]);
 });
 it('acknowledges successful bytes only after staging all files',async()=>{
  const bytes=new Blob(['My proof'],{type:'text/markdown'});vi.stubGlobal('fetch',async()=>({ok:true,status:200,blob:async()=>bytes}));
  f.items=[{kind:'file',files:[{path:'local-notes',name:'proof.md',mime:'text/markdown',size:bytes.size}]}];
  let staged:File[]|undefined;
  f.ack.mockImplementation(async()=>{staged=takeSharedSources();});
  await start();expect(f.ack).toHaveBeenCalledOnce();expect(f.ack).toHaveBeenCalledWith({paths:['local-notes']});
  expect(staged?.map(file=>[file.name,file.size])).toEqual([['proof.md',bytes.size]]);
 });

 it.each([
  {ownerId:'owner-a',sessionId:'session-a',restored:true},
  {ownerId:'owner-b',sessionId:'session-b',restored:false},
  {ownerId:'owner-a',sessionId:'session-b',restored:false},
 ])('only retries a drained file after WebView recreation into the same saved session ($ownerId/$sessionId)',async ({ownerId,sessionId,restored})=>{
  const bytes=new Blob(['Original PDF bytes']);
  const path='/data/user/0/io.github.mymayankyadav.lemma/cache/shared/446f7944-b07c-4737-8158-8b478afeedce-proof.pdf';
  f.savedSession={ownerId:'owner-a',sessionId:'session-a'};
  f.items=[{kind:'file',files:[{path,name:'proof.pdf',mime:'application/pdf',size:bytes.size}]}];
  const fetch=vi.fn().mockResolvedValueOnce({ok:false,status:404})
   .mockResolvedValue({ok:true,status:200,blob:async()=>bytes});
  vi.stubGlobal('fetch',fetch);
  await start();
  expect(f.items).toEqual([]);expect(fetch).toHaveBeenCalledOnce();expect(f.ack).not.toHaveBeenCalled();
  expect(takeSharedSources()).toEqual([]);

  f.savedSession={ownerId,sessionId};
  vi.resetModules();
  const freshStart=await import('../../../src/platform/start');
  const freshShares=await import('../../../src/platform/share');
  const freshAuth=await import('../../../src/data/authBoundary');
  f.restoringOwner=restored;
  freshAuth.publishAuth(restored?null:{id:ownerId});
  let staged:File[]|undefined;
  f.ack.mockImplementation(async()=>{staged=freshShares.takeSharedSources();});
  await start(freshStart.startNative);
  if(restored){
   expect(fetch).toHaveBeenCalledTimes(2);
   expect(staged?.map(file=>[file.name,file.size])).toEqual([['proof.pdf',bytes.size]]);
   expect(f.ack).toHaveBeenCalledExactlyOnceWith({paths:[path]});
   f.restoringOwner=false;freshAuth.publishAuth({id:ownerId});
  }else{
   expect(fetch).toHaveBeenCalledOnce();expect(f.ack).not.toHaveBeenCalled();expect(freshShares.takeSharedSources()).toEqual([]);
  }
  await resume();
  expect(fetch).toHaveBeenCalledTimes(restored?2:1);
 });
});
