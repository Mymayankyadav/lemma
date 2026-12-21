import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import OverdueBanner from '../../../src/features/calendar/deadlines/OverdueBanner';
import OverdueSheetV7 from '../../../src/features/calendar/v7/OverdueSheetV7';
import {createDemoDeadlineApi} from '../../../src/data/deadlines/demo';
import type {DeadlineApi,DeadlineDue} from '../../../src/data/deadlines/contract';
vi.mock('../../../src/data/deadlines',()=>({getDeadlineApi:()=>api}));
vi.mock('../../../src/features/planner/readTasks',()=>({readTasks:async()=>[]}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>notify}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused-worker.js'}));
const notify=vi.fn(),zone='America/New_York';
let root:Root,host:HTMLElement,api:DeadlineApi;
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.useFakeTimers({toFake:['Date'],now:new Date('2026-03-07T17:00:00Z')});
 localStorage.clear();sessionStorage.clear();api=createDemoDeadlineApi();notify.mockReset();
 host=document.body.appendChild(document.createElement('div'));root=createRoot(host);
 Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true;}});
 Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false;}});
});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.useRealTimers();vi.unstubAllGlobals();});
async function press(label:string){
 const b=[...document.querySelectorAll('button')].find(b=>b.textContent?.trim()===label);
 expect(b,label).toBeTruthy();await act(async()=>b!.click());
}
it.each([['current','instant'],['legacy','instant'],['current','date'],['legacy','date']])('%s: changing only a %s deadline’s date preserves its due kind and local time',async(layout,kind)=>{
 const due:DeadlineDue=kind==='instant'?{kind:'instant',at:'2026-03-06T21:30:00.000Z'}:{kind:'date',date:'2026-03-06'};
 const row=(await api.createDeadline({kind:'seminar',title:'Topology seminar',due})).record;
 const props={dues:{deadlines:[row],topics:[]},zone,onRefresh:()=>{}};
 await act(async()=>root.render(<MemoryRouter>{layout==='current'?<OverdueSheetV7 {...props} open onClose={()=>{}}/>:<OverdueBanner {...props}/>}</MemoryRouter>));
 await press('Reschedule');await press('Save date');
 const got=(await api.getDeadline(row.id))?.due;
 console.log(layout,kind,'saved deadline due',got);
 expect.soft(got).toEqual(kind==='instant'?{kind:'instant',at:'2026-03-08T20:30:00.000Z'}:{kind:'date',date:'2026-03-08'});
 const undo=notify.mock.calls.find(([,options])=>options?.action?.label==='Undo')?.[1].action;
 expect(undo).toBeTruthy();await act(async()=>undo.onClick());
 expect((await api.getDeadline(row.id))?.due).toEqual(due);
});
