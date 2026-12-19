import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {beforeEach,afterEach,expect,it,vi} from 'vitest';
import TasksV7 from '../../../src/features/tasks/v7/TasksV7';
import TasksPage from '../../../src/features/tasks/Page';
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>api,onTaskChange:()=>()=>{}}));
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import type {TaskApi,TaskRecord} from '../../../src/data/tasks/contract';
vi.mock('../../../src/data/hooks',()=>({useSettings:()=>({data:{timeZone:'UTC'}}),useHome:()=>({data:{projects:[],pendingProposals:0}}),useProjects:()=>({data:[]}),useSubjects:()=>({data:[]})}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>vi.fn()}));
vi.mock('../../../src/features/calendar/v7/overdue',()=>({useOverdueSummary:()=>({total:0})}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>false}));
vi.mock('../../../src/flags',()=>({isFlagOn:(name:string)=>name==='v6Shell'}));
vi.mock('../../../src/app/v7/PageHeaders',()=>({HubHeader:()=>null}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused-worker.js'}));
let host:HTMLElement,root:Root,api:TaskApi,record:TaskRecord;
beforeEach(async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true;}});
 Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false;}});
 localStorage.clear();sessionStorage.clear();api=createDemoTaskApi();
 record=(await api.createTask({title:'Verify induction',priority:'normal'})).record;
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.unstubAllGlobals();});
async function click(label:string){
 const b=[...document.querySelectorAll<HTMLElement>('button,[role="menuitem"]')].find(b=>b.getAttribute('aria-label')===label||b.textContent?.trim()===label);
 expect(b,label+'; visible '+document.body.textContent).toBeTruthy();
 await act(async()=>b!.click());
}
function title(){
 return document.querySelector<HTMLInputElement>('dialog input[maxlength="200"],dialog textarea[aria-label="Task title"]');
}
async function edit(text:string){
 const input=title()!,proto=input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
 await act(async()=>{
  Object.getOwnPropertyDescriptor(proto,'value')!.set!.call(input,text);
  input.dispatchEvent(new Event('input',{bubbles:true}));
 });
}
async function openEdit(layout:string){
 await act(async()=>root.render(<MemoryRouter initialEntries={['/tasks']}>{layout==='current'?<TasksV7/>:<TasksPage/>}</MemoryRouter>));
 if(layout==='current'){await click('More actions for Verify induction');await click('Edit');}
 else await click('Edit Verify induction');
 expect(title()?.value).toBe('Verify induction');
}
const draft='Verify induction, including the zero-dimensional base case';

it.each(['current','legacy'])('%s editor never discards a newer edit accepted during a pending save',async layout=>{
 await openEdit(layout);const submitted='Sent title',newer='New details typed while saving';
 await edit(submitted);
 const update=api.updateTask.bind(api);let release!:()=>void;
 vi.spyOn(api,'updateTask').mockImplementationOnce(async(...args)=>{
  const receipt=await update(...args);await new Promise<void>(resolve=>{release=resolve;});return receipt;
 });
 await click('Save changes');
 expect((await api.getTask(record.id))?.title).toBe(submitted);
 const available=!!title()&&!title()!.matches(':disabled')&&!title()!.closest('[inert]')&&!title()!.readOnly;
 if(available){await edit(newer);expect(title()?.value).toBe(newer);}
 await act(async()=>release());
 const persisted=(await api.getTask(record.id))?.title;
 console.log(layout,'edit accepted',available,'next local',title()?.value,'persisted',persisted);
 if(available)expect(title()?.value===newer||persisted===newer).toBe(true);
});
