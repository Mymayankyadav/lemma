import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import TasksPage from '../../../src/features/tasks/Page';
import TasksV7 from '../../../src/features/tasks/v7/TasksV7';
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import type {TaskRecord} from '../../../src/data/tasks/contract';

let api:ReturnType<typeof createDemoTaskApi>;
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>api,onTaskChange:()=>()=>{}}));
vi.mock('../../../src/data/hooks',()=>({
 useSettings:()=>({data:{timeZone:'UTC'}}),useHome:()=>({data:{projects:[],pendingProposals:0}}),
 useProjects:()=>({data:[]}),useSubjects:()=>({data:[]}),
}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>vi.fn()}));
vi.mock('../../../src/features/calendar/v7/overdue',()=>({useOverdueSummary:()=>({total:0})}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>false}));
vi.mock('../../../src/flags',()=>({isFlagOn:(name:string)=>name==='v6Shell'}));
vi.mock('../../../src/app/v7/PageHeaders',()=>({HubHeader:()=>null}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused-worker.js'}));

let host:HTMLDivElement,root:Root,record:TaskRecord;
beforeEach(async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true;}});
 Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false;}});
 localStorage.clear();sessionStorage.clear();api=createDemoTaskApi();
 record=(await api.createTask({title:'Verify induction',priority:'normal'})).record;
 host=document.createElement('div');
 document.body.append(host);
 root=createRoot(host);
});
afterEach(async()=>{
 await act(async()=>root.unmount());
 host.remove();localStorage.clear();sessionStorage.clear();vi.unstubAllGlobals();
});
async function click(label:string){
  const control=[...document.querySelectorAll<HTMLElement>('button,[role="menuitem"]')].find(
   item=>item.getAttribute('aria-label')===label||item.textContent?.trim()===label);
  expect(control,label).toBeDefined();
  await act(async()=>control!.click());
}
async function open(layout:string,title:string){
  if(layout==='v7'){await click('More actions for '+title);await click('Edit');}
  else await click('Edit '+title);
}
const field=()=>document.querySelector<HTMLInputElement|HTMLTextAreaElement>('dialog input[maxlength="200"],dialog textarea[aria-label="Task title"]');
async function rename(value:string){
  await act(async()=>{
   const input=field()!;
   const proto=input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
   Object.getOwnPropertyDescriptor(proto,'value')!.set!.call(input,value);
   input.dispatchEvent(new Event('input',{bubbles:true}));
  });
}
async function render(layout:string){
 await act(async()=>root.render(<MemoryRouter initialEntries={['/tasks']}>{layout==='v7'?<TasksV7/>:<TasksPage/>}</MemoryRouter>));
 await open(layout,record.title);
}

it.each(['v6','v7'])('%s reopens a conflicted task at its remote version and retains remote fields on recovery',async layout=>{
  await render(layout);
  const mine='Check induction at zero';
  await rename(mine);
  const {record:remote}=await api.updateTask(record.id,record.version,{title:'Remote revision',priority:'high'});
  const update=vi.spyOn(api,'updateTask');
  await click('Save changes');
  expect(field()?.value).toBe(mine);
  expect(update).toHaveBeenCalledWith(record.id,record.version,expect.objectContaining({title:mine}));
  await click('Cancel');
  if(layout==='v7')await click('Discard changes');
  await open(layout,remote.title);
  expect(field()?.value).toBe(remote.title);
  await rename(mine);
  await click('Save changes');
  expect(update).toHaveBeenLastCalledWith(record.id,remote.version,expect.objectContaining({title:mine,priority:'high'}));
  expect(await api.getTask(record.id)).toMatchObject({title:mine,priority:'high',version:remote.version+1});
  expect(field()).toBeNull();
});

it('keeps the saving task sheet mounted when its close control is pressed',async()=>{
 await render('v7');
 await rename('Submitted title');
 const update=api.updateTask.bind(api);
 let release!:()=>void;
 const pending=new Promise<void>(resolve=>{release=resolve;});
 vi.spyOn(api,'updateTask').mockImplementationOnce(async(...args)=>{
  const receipt=await update(...args);
  await pending;
  return receipt;
 });
 await click('Save changes');
 const close=field()?.closest('dialog')?.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
 expect(close).toBeTruthy();
 await act(async()=>close!.click());
 expect(document.body.textContent).not.toContain('Discard changes?');
 expect(field()?.value).toBe('Submitted title');
 await act(async()=>release());
 expect(field()).toBeNull();
 expect((await api.getTask(record.id))?.title).toBe('Submitted title');
});
