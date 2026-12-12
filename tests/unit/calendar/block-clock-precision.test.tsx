import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,expect,it,vi} from 'vitest';
import {setStudyApiForTests} from '../../../src/data/study';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import BlockSheet from '../../../src/features/calendar/block-sheet/BlockSheet';
import {SnackbarProvider} from '../../../src/ui/v8/Snackbar';

vi.mock('../../../src/data/mode',()=>({getMode:()=>'demo'}));
vi.mock('../../../src/data',()=>({getApi:()=>({listProjects:async()=>[]})}));
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>({listTasks:async()=>({items:[],nextCursor:null})})}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>vi.fn()}));
afterEach(()=>{setStudyApiForTests(null);vi.unstubAllGlobals();sessionStorage.clear();localStorage.clear();});
async function type(input:HTMLInputElement,value:string){
 await act(async()=>{
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);
  input.dispatchEvent(new Event('input',{bubbles:true}));
 });
}
it.each([
 ['same displayed start',['0900'],'2026-11-02T09:00:07.123Z','2026-11-02T09:50:20.456Z'],
 ['move then restore start',['0910','0900'],'2026-11-02T09:00:07.123Z','2026-11-02T09:50:20.456Z'],
 ['move start with exact elapsed duration',['0910'],'2026-11-02T09:10:00.000Z','2026-11-02T10:00:13.333Z'],
] as const)('%s preserves precise persisted block times',async(_,values,expectedStart,expectedEnd)=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 vi.stubGlobal('fetch',()=>{throw Error('Fixture forbids external fetch');});
 sessionStorage.clear();localStorage.clear();
 Object.defineProperties(HTMLDialogElement.prototype,{
  showModal:{configurable:true,value:function(this:HTMLDialogElement){this.open=true;}},
  close:{configurable:true,value:function(this:HTMLDialogElement){this.open=false;}},
 });
 const api=createDemoStudyApi(true);setStudyApiForTests(api);
 const saved=(await api.createCalendarBlock({kind:'study',title:'Precise block',timeZone:'UTC',
  startsAt:'2026-11-02T09:00:07.123Z',endsAt:'2026-11-02T09:50:20.456Z'})).record;
 const host=document.body.appendChild(document.createElement('div')),root=createRoot(host);
 try{
  await act(async()=>root.render(<MemoryRouter><SnackbarProvider>
   <BlockSheet v7 block={saved} date="2026-11-02" zone="UTC" onClose={()=>{}} onRefresh={()=>{}}/>
  </SnackbarProvider></MemoryRouter>));
  const start=document.querySelector<HTMLInputElement>('.v7-time-field input')!;
  expect(start.value).toBe('09:00');
  for(const value of values)await type(start,value);
  await type(document.querySelector<HTMLInputElement>('[aria-label="Calendar block title"]')!,'Precise title edit');
  const save=[...document.querySelectorAll('button')].find(button=>button.textContent?.trim()==='Save changes')!;
  await act(async()=>save.click());
  const persisted=(await api.listCalendarBlocks({start:'2026-11-02T00:00:00Z',end:'2026-11-03T00:00:00Z'})).find(block=>block.id===saved.id)!;
  expect(persisted.title).toBe('Precise title edit');
  expect([persisted.startsAt,persisted.endsAt]).toEqual([expectedStart,expectedEnd]);
 }finally{await act(async()=>root.unmount());host.remove();}
});
