import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {beforeEach,afterEach,expect,it,vi} from 'vitest';
import TasksV7 from '../../../src/features/tasks/v7/TasksV7';
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>api,onTaskChange:()=>()=>{}}));
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import type {TaskApi,TaskRecord} from '../../../src/data/tasks/contract';
vi.mock('../../../src/data/hooks',()=>({useSettings:()=>({data:{timeZone:'UTC'}}),useHome:()=>({data:{projects:[],pendingProposals:0}}),useProjects:()=>({data:[]}),useSubjects:()=>({data:[]})}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>vi.fn()}));
vi.mock('../../../src/features/calendar/deadlines/load',()=>({loadCalendarDues:async()=>({deadlines:[],topics:[]})}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>false}));
vi.mock('../../../src/flags',()=>({isFlagOn:(name:string)=>name==='v6Shell'}));
vi.mock('../../../src/app/v7/PageHeaders',()=>({HubHeader:()=>null}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused-worker.js'}));
let host:HTMLElement,root:Root,api:TaskApi,record:TaskRecord;
beforeEach(async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.useFakeTimers({toFake:['Date','setInterval','clearInterval'],now:new Date('2026-12-10T10:00:00Z')});
 Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true;}});
 Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false;}});
 localStorage.clear();sessionStorage.clear();api=createDemoTaskApi();
 const seeded=await api.listTasks({status:['backlog','in_progress'],limit:50});
 for(const item of seeded.items)await api.updateTask(item.id,item.version,{status:'completed'});
 record=(await api.createTask({title:'Verify induction',due:{kind:'instant',at:'2026-12-10T10:00:40Z'}})).record;
 host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.useRealTimers();vi.unstubAllGlobals();});
const triage=()=>host.querySelector('[aria-label="1 overdue. Triage"]');
async function render(key:string){
 await act(async()=>root.render(<MemoryRouter key={key} initialEntries={['/tasks']}><TasksV7/></MemoryRouter>));
 await vi.waitFor(()=>expect(host.textContent).toContain(record.title));
}
it.each([false,true])('Tasks triage count follows its own overdue filter, remount %s',async remount=>{
 await render('start');
 expect(triage()).toBeNull();
 await act(async()=>{await vi.advanceTimersByTimeAsync(60_000);});
 if(remount)await render('later');
 const filter=Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='Filter')!;
 await act(async()=>filter.click());
 const own=Array.from(document.querySelectorAll('button')).find(button=>button.textContent?.includes('Overdue 1'));
 console.log('task',remount,'filter=1',!!own,'triage=1',!!triage());
 expect(own).toBeTruthy();
 expect(triage()).toBeTruthy();
});
