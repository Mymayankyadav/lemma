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
it.each(['current','legacy'])('%s task editor preserves unsaved text when a concurrent priority change refuses save',async layout=>{
 await openEdit(layout);await edit(draft);
 await api.updateTask(record.id,record.version,{priority:'high'});
 await click('Save changes');
 expect((await api.getTask(record.id))?.priority).toBe('high');
 expect((await api.getTask(record.id))?.title).toBe('Verify induction');
 console.log(layout,'visible after conflict',!!title(),title()?.value);
 expect(title()?.value).toBe(draft);
 expect(title()?.closest('dialog')?.textContent).toMatch(/changed (elsewhere|on another device)/i);
});
it.each(['current','legacy'])('%s transient failure keeps the draft and a successful retry saves it',async layout=>{
 await openEdit(layout);await edit(draft);
 vi.spyOn(api,'updateTask').mockRejectedValueOnce(new Error('Temporary offline test'));
 await click('Save changes');expect(title()?.value).toBe(draft);
 await click('Save changes');
 expect(title()).toBeNull();
 expect((await api.getTask(record.id))?.title).toBe(draft);
});
it.each(['current','legacy'])('%s successful first save closes only after persisting the requested title',async layout=>{
 await openEdit(layout);await edit(draft);await click('Save changes');
 expect(title()).toBeNull();expect((await api.getTask(record.id))?.title).toBe(draft);
});
