import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {act,type ReactNode} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {v12On} from '../../../src/ui/v12/flag';
import QuickCaptureSheet from '../../../src/app/v7/QuickCaptureSheet';
import * as captures from '../../../src/data/quick-captures';
import * as ai from '../../../src/data/ai-inbox';
import {publishAuth} from '../../../src/data/authBoundary';
import * as owners from '../../../src/features/settings/v8/settingsOwnerWrite';

vi.mock('../../../src/ui/Toast',()=>({useToast:()=>vi.fn()}));
vi.mock('../../../src/app/v7/LazyOverlay',()=>({OverlayFrame:({children}:{children:ReactNode})=><div>{children}</div>}));

const owner='11111111-1111-4111-8111-111111111111';
const waiting:captures.QuickCapture={id:'q1',body:'Pick a time',attachments:[],status:'open',outcome:null,resolvedAt:null,
 version:1,createdAt:'2026-12-15T10:00:00Z'};
const listOpen=vi.fn<captures.QuickCaptureApi['listOpen']>();
let host:HTMLDivElement,root:Root,client:QueryClient;
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 publishAuth({id:owner});
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
 client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});
 listOpen.mockReset().mockResolvedValue({items:[waiting],total:1});
 vi.spyOn(captures,'getQuickCaptureApi').mockReturnValue({mode:'live',listOpen,save:vi.fn(),discard:vi.fn(),retryCleanup:async()=>0});
 vi.spyOn(owners,'settingsOwnerClient').mockResolvedValue({db:{},owner,sessionId:'test',verify:()=>{}} as never);
});
afterEach(async()=>{
 await act(async()=>root.unmount());client.clear();host.remove();publishAuth(null);
 window.history.replaceState(null,'','/');vi.restoreAllMocks();vi.unstubAllGlobals();
});
async function draw(v12:boolean,aiEnabled=true){
 window.history.replaceState(null,'','/?demo=0&flags=v8Look,'+(v12?'v12Look':'-v12Look')+','+(aiEnabled?'aiInbox':'-aiInbox'));
 expect(v12On()).toBe(v12);
 await act(async()=>root.render(<QueryClientProvider client={client}><QuickCaptureSheet onClose={()=>{}}/></QueryClientProvider>));
}
const loading=()=>host.querySelector('[role="status"][aria-label="Loading waiting captures"]');
const ready=()=>host.querySelector('[aria-label="Waiting to be sorted"]');
describe.each([false,true])('OS-F11 waiting captures with v12=%s',v12=>{
 it('keeps the whole list loading until the final outcome settles and binds counts by capture',async()=>{
  let finish!:(counts:{total:number;applied:number})=>void;
  listOpen.mockResolvedValue({items:[waiting,{...waiting,id:'q2',body:'Plan seminar'}],total:2});
  vi.spyOn(ai,'readCaptureCounts').mockImplementation(async(_db,id)=>id==='q1'?{total:0,applied:0}:new Promise(resolve=>{finish=resolve;}));
  await draw(v12);
  expect(loading()).not.toBeNull();
  expect(ready()).toBeNull();
  expect(host.textContent).not.toContain(waiting.body);
  await act(async()=>finish({total:3,applied:2}));
  expect(loading()).toBeNull();
  const rows=ready()!.querySelectorAll('li');
  expect(rows).toHaveLength(2);
  expect(rows[0].textContent).toBe(waiting.body);
  expect(rows[1].textContent).toBe('Plan seminar · 3 requests · 2 applied');
 });
 it('surfaces list and outcome errors at the same parent and reloads on retry',async()=>{
  listOpen.mockRejectedValueOnce(Error('List offline'));
  vi.spyOn(ai,'readCaptureCounts').mockRejectedValueOnce(Error('Outcomes offline')).mockResolvedValue({total:1,applied:0});
  await draw(v12);
  for(let attempt=0;attempt<2;attempt++){
   expect(ready()).toBeNull();
   expect(loading()).toBeNull();
   expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
   await act(async()=>host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  }
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(ready()?.textContent).toContain('1 request · 0 applied');
  expect(listOpen).toHaveBeenCalledTimes(3);
 });
 it('treats only a successful empty list as empty and never fetches its counts',async()=>{
  let finish!:(input:{items:captures.QuickCapture[];total:number})=>void;
  listOpen.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  const counts=vi.spyOn(ai,'readCaptureCounts');
  await draw(v12);
  expect(loading()).not.toBeNull();
  await act(async()=>finish({items:[],total:0}));
  expect(loading()).toBeNull();
  expect(ready()).toBeNull();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(counts).not.toHaveBeenCalled();
 });
 it('immediately hides the previous rows when AI is toggled during a delayed refresh',async()=>{
  const counts=vi.spyOn(ai,'readCaptureCounts').mockResolvedValue({total:2,applied:1});
  await draw(v12,false);
  expect(ready()?.textContent).toContain(waiting.body);
  for(const enabled of [true,false]){
   let finish!:(input:{items:captures.QuickCapture[];total:number})=>void;
   listOpen.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
   await draw(v12,enabled);
   expect(loading()).not.toBeNull();
   expect(ready()).toBeNull();
   expect(host.textContent).not.toContain('2 requests');
   await act(async()=>finish({items:[waiting],total:1}));
   expect(ready()?.textContent?.includes('2 requests · 1 applied')).toBe(enabled);
  }
  expect(counts).toHaveBeenCalledTimes(1);
 });
 it('keeps the original list with AI off',async()=>{
  const counts=vi.spyOn(ai,'readCaptureCounts');
  await draw(v12,false);
  expect(ready()?.textContent).toContain(waiting.body);
  expect(counts).not.toHaveBeenCalled();
 });
});
