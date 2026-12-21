import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {setStudyApiForTests} from '../../../src/data/study';
import {setSurfaceBeta} from '../../../src/app/surfaceBeta';
import TimeLogV7 from '../../../src/features/time-log/v7/TimeLogV7';
import {SnackbarProvider} from '../../../src/ui/v8/Snackbar';
import TimeLog from '../../../src/features/time-log/Page';
vi.mock('../../../src/app/v7Kit',()=>({v7Screen:()=>null}));
vi.mock('../../../src/flags',async load=>{const original=await load<typeof import('../../../src/flags')>();return {...original,isFlagOn:(name:string)=>name==='v6Shell'||name==='v8Look'};});

const owner=vi.hoisted(()=>({timeZone:'UTC'}));
vi.mock('../../../src/data/hooks',()=>({useSettings:()=>({data:owner}),useProjects:()=>({data:[]})}));
vi.mock('../../../src/data/mode',()=>({getMode:()=>'demo',getDemoProfile:()=>'first-use'}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>()=>{}}));
vi.mock('../../../src/app/v7/PageHeaders',()=>({HubHeader:({children}:any)=><header>{children}</header>}));
let host:HTMLDivElement,root:Root;
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 vi.stubGlobal('fetch',()=>{throw Error('Fixture forbids external fetch')});
 Object.defineProperties(HTMLDialogElement.prototype,{
  showModal:{configurable:true,value:function(this:HTMLDialogElement){this.open=true}},
  close:{configurable:true,value:function(this:HTMLDialogElement){this.open=false}},
 });
 sessionStorage.clear();setSurfaceBeta(true);
 host=document.body.appendChild(document.createElement('div'));root=createRoot(host);
});
afterEach(async()=>{
 await act(async()=>root.unmount());host.remove();setStudyApiForTests(null);setSurfaceBeta(false);vi.unstubAllGlobals();
});
async function mount(day:string){
 await act(async()=>root.render(<MemoryRouter initialEntries={['/log?day='+day]}>
   <SnackbarProvider><TimeLogV7/></SnackbarProvider>
 </MemoryRouter>));
}
async function click(name:string){
 const el=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===name||b.textContent?.trim()===name);
 if(!el)throw Error('Missing button '+name);
 await act(async()=>el.click());
}
it.each(['v7','v6'].flatMap(layout=>['loading','failed','complete'].map(condition=>[layout,condition])))('CSV never records the previous week in the new week file for %s while %s',async (layout,condition)=>{
 vi.useFakeTimers({toFake:['Date'],now:new Date('2026-10-20T12:00:00Z')});
 owner.timeZone='UTC';
 const api=createDemoStudyApi(true);setStudyApiForTests(api);
 await api.createManualStudyEntry({intent:'Week alpha item',intervals:[{kind:'focus',start:'2026-10-06T10:00:00Z',end:'2026-10-06T10:15:00Z'}]});
 await api.createManualStudyEntry({intent:'Week beta item',intervals:[{kind:'focus',start:'2026-10-13T10:00:00Z',end:'2026-10-13T10:20:00Z'}]});
 vi.setSystemTime(new Date('2026-10-06T12:00:00Z'));
 const real=api.listStudyEntries.bind(api);
 let release!:()=>void, start!:()=>void;
 const called=new Promise<void>(resolve=>{start=resolve;});
 const delayed=new Promise<void>(resolve=>{release=resolve;});
 let defer=false;
 const read=vi.spyOn(api,'listStudyEntries');
 read.mockImplementation(async range=>{const data=await real(range);if(defer){start();await delayed;if(condition==='failed')throw Error('Synthetic unavailable');}return data;});
 const blobs:Blob[]=[],files:string[]=[];
 Object.defineProperty(URL,'createObjectURL',{configurable:true,value:(b:Blob)=>{blobs.push(b);return 'blob:local-preview';}});
 Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:()=>{}});
 const spy=vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(this:HTMLAnchorElement){files.push(this.download);});
 const exportable=async()=>{
  if(layout==='v6'){const ex=[...document.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()==='Export CSV');if(ex&&!ex.disabled)await act(async()=>ex.click());return;}
  const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='More time log actions');
  if(!b||b.disabled)return;
  await act(async()=>b.click());
  const x=[...document.querySelectorAll<HTMLButtonElement>('button')].find(b=>b.textContent?.trim()==='Export CSV');
  if(x&&!x.disabled)await act(async()=>x.click());
 };
 try{
  if(layout==='v7')await mount('2026-10-06');else await act(async()=>root.render(<MemoryRouter><TimeLog/></MemoryRouter>));
  expect(host.textContent).toContain('Week alpha item');
  defer=true;await click('Next week');await called;
  if(condition!=='loading')await act(async()=>{release();await delayed;});
  await exportable();
  const text=blobs.length?await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;reader.readAsText(blobs[0]);}):null;
  console.log('normal export',JSON.stringify({layout,condition,filename:files[0],csv:text?.split('\n').slice(0,3),ui:host.querySelector('.v7-log-summary')?.textContent}));
  if(condition==='complete'){
    expect(files).toHaveLength(1);expect(files[0]).toContain('2026-10-12');expect(text).toContain('Week beta item');
  }else{expect(text??'').not.toContain('Week alpha item');}
 }finally{release?.();await act(async()=>{});spy.mockRestore();vi.useRealTimers();}
});
