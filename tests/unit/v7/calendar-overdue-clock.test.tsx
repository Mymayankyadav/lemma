import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import V7CalendarDay from '../../../src/features/calendar/v7/V7CalendarDay';
import {createDemoTaskApi} from '../../../src/data/tasks/demo';
import type {TaskRecord} from '../../../src/data/tasks/contract';
import {createDemoDeadlineApi} from '../../../src/data/deadlines/demo';
import type {DeadlineRecord} from '../../../src/data/deadlines/contract';
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>({mode:'demo',listStudyEntries:async()=>[],listCalendarBlocks:async()=>[]})}));
vi.mock('../../../src/data/hooks',()=>({useHome:()=>({data:{projects:[]}}),useSettings:()=>({data:{timeZone:'America/Los_Angeles'}})}));
vi.mock('../../../src/data/adaptive/atlas-api',()=>({useAtlasModel:()=>({data:null})}));
vi.mock('../../../src/app/v7/PageHeaders',()=>({HubHeader:()=>null}));
vi.mock('../../../src/features/calendar/deadlines/load',()=>({loadCalendarDues:async()=>({deadlines:[deadline],topics:[]})}));
vi.mock('../../../src/features/planner/readTasks',()=>({readTasks:async()=>[task]}));
vi.mock('../../../src/features/calendar/block-sheet/BlockSheetActions',()=>({default:()=>null}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>vi.fn()}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused-worker.js'}));
let root:Root,host:HTMLElement,queries:QueryClient,deadline:DeadlineRecord,task:TaskRecord;
beforeEach(async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.useFakeTimers({toFake:['Date','setInterval','clearInterval'],now:new Date('2026-12-10T07:30:00Z')});
 localStorage.clear();sessionStorage.clear();sessionStorage.setItem('lemma.demo','first-use');
 deadline=(await createDemoDeadlineApi().createDeadline({kind:'seminar',title:'Topology seminar',due:{kind:'date',date:'2026-12-09'}})).record;
 task=(await createDemoTaskApi().createTask({title:'Hand in proofs',due:{kind:'instant',at:'2026-12-10T07:30:40Z'}})).record;
 host=document.body.appendChild(document.createElement('div'));root=createRoot(host);
 queries=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
 Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true;}});
 Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false;}});
});
afterEach(async()=>{await act(async()=>root.unmount());queries.clear();host.remove();vi.useRealTimers();vi.unstubAllGlobals();});
const badge=()=>Array.from(document.querySelectorAll('button[aria-label]')).map(b=>b.getAttribute('aria-label')).find(label=>label?.includes('overdue. Triage'))??null;
async function render(key:string,triage=false){
 await act(async()=>root.render(<QueryClientProvider client={queries}><MemoryRouter key={key} initialEntries={['/calendar?view=day&date=2026-12-09'+(triage?'&overdue=1':'')]}><V7CalendarDay/></MemoryRouter></QueryClientProvider>));
 await vi.waitFor(()=>expect(document.querySelector('.v7-cal-grid-actions')).toBeTruthy());
}
it.each([false,true])('Calendar counts the newly overdue work while running, remount %s',async remount=>{
 await render('before');
 expect(badge()).toBeNull();
 // 23:31 in Los Angeles, after a real timed task became overdue.
 await act(async()=>{await vi.advanceTimersByTimeAsync(60_000);});
 if(remount)await render('after-task');
 console.log('after one minute',remount,badge());expect.soft(badge()).toBe('1 overdue. Triage');
 // 00:01 next owner day; the open all-day deadline is now overdue too.
 vi.setSystemTime(new Date('2026-12-10T08:00:30Z'));
 await act(async()=>{await vi.advanceTimersByTimeAsync(30_000);});
 if(remount)await render('after-midnight');
 console.log('after midnight',remount,badge());expect(badge()).toBe('2 overdue. Triage');
});

it('an open triage sheet lists a timed task once it becomes overdue',async()=>{
 await render('sheet',true);
 await vi.waitFor(()=>expect(document.querySelector('dialog[open]')).toBeTruthy());
 const containsTask=()=>Array.from(document.querySelectorAll('dialog[open] button')).some(b=>b.getAttribute('aria-label')==='Mark Hand in proofs done');
 expect(containsTask()).toBe(false);
 await act(async()=>{await vi.advanceTimersByTimeAsync(60_000);});
 expect(containsTask()).toBe(true);
});
