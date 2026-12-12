import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act} from 'react';
import type {Root} from 'react-dom/client';
import {publishAuth} from '../../../src/data/authBoundary';
import type {SharedItem, ShareTakeOptions} from '../../../src/platform/bridge';
import {startNative} from '../../../src/platform/start';
import {acknowledgeCaptureText,holdCaptureText,peekCaptureText,takeCaptureText,takeMoneyShare,takeSharedSources} from '../../../src/platform/share';

const f=vi.hoisted(()=>({native:null as any,items:[] as SharedItem[],launchUrl:null as string|null,restoringOwner:false,mode:'live' as 'live'|'demo',money:false,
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
vi.mock('../../../src/data/mode',()=>({getMode:()=>f.mode,getDemoProfile:()=> 'default'}));
vi.mock('../../../src/flags',async importOriginal=>{
 const actual=await importOriginal<typeof import('../../../src/flags')>();
 return {...actual,isFlagOn:(flag:Parameters<typeof actual.isFlagOn>[0])=>flag==='money'?f.money:actual.isFlagOn(flag)};
});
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
 f.items=[];f.launchUrl=null;f.restoringOwner=false;f.savedSession={ownerId:'owner-a',sessionId:'session-a'};f.onAppState=null;f.mode='live';f.money=false;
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
function useDurableQueue(rejectUnscoped = false, intakeSession = f.savedSession) {
 const scope = f.mode === 'demo' ? 'demo:default' : intakeSession && JSON.stringify([intakeSession.ownerId,intakeSession.sessionId]);
 const deliver = async (options?: ShareTakeOptions) => {
  if (!options) {
   if (rejectUnscoped) throw Error('Share session required');
   return {items: f.items.splice(0)};
  }
  return {items: options.session === scope ? f.items : []};
 };
 const take = vi.fn(deliver);
 f.native.shareTake = take;
 f.ack.mockImplementation(async ({id, session, paths}: {id: string; session: string; paths?: string[]}) => {
  if (scope !== session) return;
  f.items = f.items.flatMap(item => {
   if (item.id !== id) return [item];
   const waiting = item.files?.filter(file => !paths?.includes(file.path));
   return waiting?.length ? [{...item, files: waiting}] : [];
  });
 });
 return {take, deliver};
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
 it('BUG2103 isolates a malformed retained file descriptor from a valid sibling delivery',async()=>{
  f.items=[{id:'malformed',kind:'file',files:[null]} as unknown as SharedItem,{id:'valid',kind:'text',text:'Valid sibling'}];
  useDurableQueue();
  await start();
  expect(takeCaptureText()).toBe('Valid sibling');
  expect(f.ack).toHaveBeenCalledWith(expect.objectContaining({id:'valid'}));
  expect(f.items.map(item=>item.id)).toEqual(['malformed']);
  await resume();
  expect(takeCaptureText()).toBeNull();
  expect(f.ack).toHaveBeenCalledTimes(1);
 });
 it.each(['','file://'].flatMap(scheme=>['proof#1.pdf','proof%20one.pdf','proof?draft.pdf'].map(name=>({scheme,name}))))(
  'BUG2103 reads the literal native filename $scheme $name through URL decoding',async({scheme,name})=>{
  const localPath='/data/user/0/io.github.mymayankyadav.lemma/files/shared/'+name,path=scheme+localPath;
  const bytes=new Blob(['Original PDF bytes']);
  f.items=[{id:'literal-filename',kind:'file',files:[{path,name,mime:'application/pdf',size:bytes.size}]}];
  useDurableQueue();
  const fetch=vi.fn(async(input:string)=>{
   const resolved=decodeURIComponent(new URL(input,'https://localhost').pathname);
   return {ok:resolved===localPath,status:resolved===localPath?200:404,blob:async()=>bytes};
  });
  vi.stubGlobal('fetch',fetch);
  await start();
  expect(takeSharedSources().map(file=>[file.name,file.size])).toEqual([[name,bytes.size]]);
  expect(f.items).toEqual([]);
  expect(f.ack).toHaveBeenCalledWith(expect.objectContaining({paths:[path]}));
 });
 it.each([21,50])('BUG2103 accepts an intact %s MiB source with its smaller sibling',async megabytes=>{
  const large=new Blob([new Uint8Array(megabytes*1024*1024)]),small=new Blob(['Proof']);
  f.items=[{id:'large-source',kind:'file',files:[
   {path:'large',name:'book.pdf',mime:'application/pdf',size:large.size},
   {path:'small',name:'notes.md',mime:'text/markdown',size:small.size},
  ]}];
  useDurableQueue();
  vi.stubGlobal('fetch',async(path:string)=>({ok:true,status:200,blob:async()=>path==='large'?large:small}));
  await start();
  expect(takeSharedSources().map(file=>[file.name,file.size])).toEqual([['book.pdf',large.size],['notes.md',small.size]]);
  expect(f.items).toEqual([]);
  expect(f.ack).toHaveBeenCalledOnce();
 });
 it('BUG2103 reports a retained unsupported delivery once across resumes and still accepts it after Money is enabled',async()=>{
  const bytes=new Blob(['Complete file']);
  const statement={path:'retained-statement',name:'statement.csv',mime:'text/csv',size:bytes.size};
  f.items=[{id:'retained-mixed',kind:'file',files:[statement,
   {path:'lesson',name:'lesson.tex',mime:'text/x-tex',size:bytes.size}]}];
  useDurableQueue();
  vi.stubGlobal('fetch',async()=>({ok:true,status:200,blob:async()=>bytes}));
  await start();
  expect(takeSharedSources().map(file=>file.name)).toEqual(['lesson.tex']);
  await resume();
  expect(f.toast).toHaveBeenCalledOnce();
  await resume();
  await resume();
  expect(f.toast).toHaveBeenCalledOnce();
  expect(f.items).toEqual([{id:'retained-mixed',kind:'file',files:[statement]}]);
  f.money=true;
  await resume();
  expect(takeMoneyShare().map(file=>file.name)).toEqual(['statement.csv']);
  expect(f.items).toEqual([]);
 });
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
 it('retries a dropped acknowledgement without staging a text twice or collapsing separate identical deliveries',async()=>{
  f.savedSession={ownerId:'owner-a',sessionId:'session-a'};
  f.items=[
   {id:'share-1',kind:'text',text:'Identical proof'},
   {id:'share-2',kind:'text',text:'Identical proof'},
  ];
  const {take}=useDurableQueue();
  f.ack.mockRejectedValueOnce(new Error('Interrupted write'));
  await start();
  const session=take.mock.calls[0][0]!.session;
  expect(f.ack.mock.calls).toEqual([[{id:'share-1',session}],[{id:'share-2',session}]]);
  expect(f.items.map(item=>item.id)).toEqual(['share-1']);
  expect(takeCaptureText()).toBe('Identical proof');
  expect(takeCaptureText()).toBe('Identical proof');
  await resume();
  expect(f.ack).toHaveBeenLastCalledWith({id:'share-1',session});
  expect(f.items).toEqual([]);expect(takeCaptureText()).toBeNull();
 });
 it.each([
  {ownerId:'owner-a',sessionId:'session-a',restored:true},
  {ownerId:'owner-b',sessionId:'session-b',restored:false},
  {ownerId:'owner-a',sessionId:'session-b',restored:false},
 ])('restores a file interrupted before the WebView receives its native descriptor ($ownerId/$sessionId)',async ({ownerId,sessionId,restored})=>{
  const path='/data/user/0/io.github.mymayankyadav.lemma/files/shared/446f7944-b07c-4737-8158-8b478afeedce-proof.pdf';
  const bytes=new Blob(['Original file bytes']);
  f.savedSession={ownerId:'owner-a',sessionId:'session-a'};
  f.items=[{id:'interrupted-file',kind:'file',files:[{path,name:'proof.pdf',mime:'application/pdf',size:bytes.size}]}];
  const {take,deliver}=useDurableQueue();
  take.mockImplementationOnce(async options=>{
   await deliver(options);
   throw Error('WebView stopped before receiving the bridge reply');
  });
  const fetch=vi.fn(async(_path:string)=>({ok:true,status:200,blob:async()=>bytes}));vi.stubGlobal('fetch',fetch);
  await start();
  expect(fetch).not.toHaveBeenCalled();expect(f.ack).not.toHaveBeenCalled();

  f.savedSession={ownerId,sessionId};
  vi.resetModules();
  const freshStart=await import('../../../src/platform/start');
  const freshShares=await import('../../../src/platform/share');
  const freshAuth=await import('../../../src/data/authBoundary');
  f.restoringOwner=restored;
  freshAuth.publishAuth(restored?null:{id:ownerId});
  await start(freshStart.startNative);
  if(restored){
   expect(fetch).toHaveBeenCalledExactlyOnceWith(path,{cache:'no-store'});
   expect(freshShares.takeSharedSources().map(file=>[file.name,file.size])).toEqual([['proof.pdf',bytes.size]]);
   expect(f.ack).toHaveBeenCalledExactlyOnceWith({id:'interrupted-file',session:take.mock.calls[0][0]!.session,paths:[path]});
   expect(f.items).toEqual([]);
  }else{
   expect(fetch).not.toHaveBeenCalled();expect(f.ack).not.toHaveBeenCalled();
   expect(freshShares.takeSharedSources()).toEqual([]);expect(f.items).toHaveLength(1);
  }
 });
 it('acknowledges an entire native file delivery only after all files arrive intact',async()=>{
  const bytes=new Blob(['Complete source bytes']);
  f.savedSession={ownerId:'owner-a',sessionId:'session-a'};
  f.items=[{id:'file-set',kind:'file',files:[
   {path:'first',name:'first.pdf',mime:'application/pdf',size:bytes.size},
   {path:'second',name:'second.md',mime:'text/markdown',size:bytes.size},
  ]}];
  useDurableQueue();
  const complete={ok:true,status:200,blob:async()=>bytes};
  const fetch=vi.fn().mockResolvedValueOnce(complete)
   .mockResolvedValueOnce({ok:true,status:206,blob:async()=>new Blob(['x'])}).mockResolvedValue(complete);
  vi.stubGlobal('fetch',fetch);
  await start();
  expect(f.ack).not.toHaveBeenCalled();expect(f.items).toHaveLength(1);expect(takeSharedSources()).toEqual([]);
  await resume();
  expect(f.ack).toHaveBeenCalledOnce();expect(f.items).toEqual([]);
  expect(takeSharedSources().map(file=>[file.name,file.size])).toEqual([['first.pdf',bytes.size],['second.md',bytes.size]]);
 });
 it('keeps all files from consecutive Money shares before acknowledging their native copies',async()=>{
  f.money=true;f.savedSession={ownerId:'owner-a',sessionId:'session-a'};
  const bytes=new Blob(['Money fixture']);
  const files=Array.from({length:12},(_,index)=>({path:'csv-'+index,name:'share-'+index+'.csv',mime:'text/csv',size:bytes.size}));
  f.items=Array.from({length:3},(_,index)=>({id:'money-files-'+index,kind:'file',files:files.slice(index*4,(index+1)*4)}));
  useDurableQueue();
  vi.stubGlobal('fetch',async()=>({ok:true,status:200,blob:async()=>bytes}));
  await start();
  expect(takeMoneyShare().map(file=>file.name)).toEqual(files.map(file=>file.name));
  expect(f.ack).toHaveBeenCalledTimes(3);
  expect(f.items).toEqual([]);
 });
 it('queues separate identical Money product shares instead of overwriting the first draft',async()=>{
  f.money=true;f.savedSession={ownerId:'owner-a',sessionId:'session-a'};
  f.items=['product-1','product-2'].map(id=>({id,kind:'text',text:'₹120 notebook'}));
  useDurableQueue();
  await start();
  const {readMoneyCaptureDraft,clearMoneyCaptureDraft}=await import('../../../src/data/money/capture');
  const first=readMoneyCaptureDraft('/money/ask');
  expect(first?.text).toBe('₹120 notebook');
  clearMoneyCaptureDraft(first);
  const second=readMoneyCaptureDraft('/money/ask');
  expect(second?.text).toBe(first?.text);expect(second).not.toBe(first);
  clearMoneyCaptureDraft(second);
  expect(readMoneyCaptureDraft('/money/ask')).toBeNull();
  expect(f.ack).toHaveBeenCalledTimes(2);
 });
 it('stages and acknowledges the whole mixed study and Money delivery, including both originals',async()=>{
  f.money=true;f.savedSession={ownerId:'owner-a',sessionId:'session-a'};
  const bytes=new Blob(['Complete file']);
  f.items=[{id:'mixed',kind:'file',files:[
   {path:'statement',name:'statement.csv',mime:'text/csv',size:bytes.size},
   {path:'lesson',name:'lesson.md',mime:'text/markdown',size:bytes.size},
  ]}];
  const {take}=useDurableQueue();
  vi.stubGlobal('fetch',async()=>({ok:true,status:200,blob:async()=>bytes}));
  await start();
  expect(takeMoneyShare().map(file=>[file.name,file.size])).toEqual([['statement.csv',bytes.size],['lesson.md',bytes.size]]);
  expect(f.ack).toHaveBeenCalledExactlyOnceWith({id:'mixed',session:take.mock.calls[0][0]!.session,paths:['statement','lesson']});
  expect(f.items).toEqual([]);
 });
 it('acknowledges only the Study file in a mixed delivery until Money becomes available',async()=>{
  f.savedSession={ownerId:'owner-a',sessionId:'session-a'};
  const bytes=new Blob(['Complete file']);
  const statement={path:'statement',name:'statement.csv',mime:'text/csv',size:bytes.size};
  f.items=[{id:'mixed',kind:'file',files:[statement,{path:'lesson',name:'lesson.tex',mime:'text/x-tex',size:bytes.size}]}];
  const {take}=useDurableQueue();
  const fetch=vi.fn(async(_path:string)=>({ok:true,status:200,blob:async()=>bytes}));vi.stubGlobal('fetch',fetch);
  await start();
  expect(takeSharedSources().map(file=>file.name)).toEqual(['lesson.tex']);
  expect(f.items).toEqual([{id:'mixed',kind:'file',files:[statement]}]);
  const session=take.mock.calls[0][0]!.session;
  expect(f.ack).toHaveBeenCalledExactlyOnceWith({id:'mixed',session,paths:['lesson']});
  f.money=true;
  await resume();
  expect(fetch.mock.calls.map(([path])=>path)).toEqual(['lesson','statement']);
  expect(takeMoneyShare().map(file=>file.name)).toEqual(['statement.csv']);
  expect(f.ack).toHaveBeenLastCalledWith({id:'mixed',session,paths:['statement']});
  expect(f.items).toEqual([]);
 });
 it('restores an interrupted demo share across WebView recreations',async()=>{
  f.mode='demo';publishAuth(null);
  f.items=[{id:'guest-share',kind:'text',text:'Guest proof'}];
  const {take,deliver}=useDurableQueue();
  take.mockImplementationOnce(async options=>{
   await deliver(options);
   throw Error('WebView disappeared without acknowledging the guest share');
  });
  await start();
  expect(f.ack).not.toHaveBeenCalled();
  vi.resetModules();
  const freshStart=await import('../../../src/platform/start');
  const freshShares=await import('../../../src/platform/share');
  await start(freshStart.startNative);
  expect(freshShares.takeCaptureText()).toBe('Guest proof');
  const firstScope=take.mock.calls[0][0]!.session;
  expect(take).toHaveBeenLastCalledWith({session:firstScope});
  expect(f.ack).toHaveBeenCalledExactlyOnceWith({id:'guest-share',session:firstScope});
  expect(f.items).toEqual([]);
 });
 it('waits for the verified session before reading its retained delivery',async()=>{
  f.savedSession=null;
  f.items=[{id:'live-share',kind:'text',text:'Restored proof'}];
  useDurableQueue(true,{ownerId:'owner-a',sessionId:'hydrated-session'});
  vi.resetModules();
  const freshStart=await import('../../../src/platform/start');
  const freshShares=await import('../../../src/platform/share');
  const freshAuth=await import('../../../src/data/authBoundary');
  await start(freshStart.startNative);
  expect(freshShares.peekCaptureText()).toBeNull();
  expect(f.ack).not.toHaveBeenCalled();
  expect(f.items).toHaveLength(1);
  await act(async()=>{freshAuth.publishAuth({id:'owner-a'});await vi.dynamicImportSettled();});
  expect(f.ack).not.toHaveBeenCalled();
  f.savedSession={ownerId:'owner-a',sessionId:'hydrated-session'};
  const freshDeviceSession=await import('../../../src/data/deviceSession');
  await act(async()=>{freshDeviceSession.publishDeviceSessionChange();await vi.dynamicImportSettled();});
  expect(freshShares.takeCaptureText()).toBe('Restored proof');
  expect(f.ack).toHaveBeenCalledExactlyOnceWith({id:'live-share',session:JSON.stringify(['owner-a','hydrated-session'])});
  expect(f.items).toEqual([]);
 });
 it('does not overwrite a text already waiting for capture',()=>{
  holdCaptureText('Original proof');holdCaptureText('New proof');
  expect(takeCaptureText()).toBe('Original proof');expect(takeCaptureText()).toBe('New proof');
 });
 it('keeps the remaining FIFO after the saved owner is verified and clears it on re-sign-in',async()=>{
  publishAuth(null);f.restoringOwner=true;
  f.savedSession={ownerId:'owner-a',sessionId:'saved-session'};
  f.items=[{kind:'text',text:'First proof'},{kind:'text',text:'Second proof'},{kind:'text',text:'Third proof'}];
  await start();
  const first=peekCaptureText();expect(first?.text).toBe('First proof');acknowledgeCaptureText(first!.id);
  f.restoringOwner=false;publishAuth({id:'owner-a'});
  const second=peekCaptureText();expect(second?.text).toBe('Second proof');acknowledgeCaptureText(second!.id);
  expect(peekCaptureText()?.text).toBe('Third proof');
  publishAuth(null);publishAuth({id:'owner-a'});
  expect(peekCaptureText()).toBeNull();
 });
 it('never lets a replacement session for the same owner read old staged text or files',async()=>{
  f.savedSession={ownerId:'owner-a',sessionId:'old-session'};
  const bytes=new Blob(['Protected file']);
  f.items=[
   {id:'first-secret',kind:'text',text:'Previous session proof'},
   {id:'second-secret',kind:'file',files:[{path:'private-file',name:'private.md',mime:'text/markdown',size:bytes.size}]},
  ];
  useDurableQueue();
  vi.stubGlobal('fetch',async()=>({ok:true,status:200,blob:async()=>bytes}));
  await start();
  expect(peekCaptureText()?.text).toBe('Previous session proof');
  f.savedSession={ownerId:'owner-a',sessionId:'new-session'};
  const {publishDeviceSessionChange}=await import('../../../src/data/deviceSession');
  publishDeviceSessionChange();
  publishAuth({id:'owner-a'});
  expect(peekCaptureText()).toBeNull();
  expect(takeSharedSources()).toEqual([]);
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
