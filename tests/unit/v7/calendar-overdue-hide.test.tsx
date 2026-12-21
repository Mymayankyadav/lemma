import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import V7CalendarDay from '../../../src/features/calendar/v7/V7CalendarDay';
import OverdueBanner from '../../../src/features/calendar/deadlines/OverdueBanner';
import {createDemoDeadlineApi} from '../../../src/data/deadlines/demo';
import type {DeadlineRecord} from '../../../src/data/deadlines/contract';
vi.mock('../../../src/data/study',()=>({getStudyApi:()=>({mode:'demo',listStudyEntries:async()=>[],listCalendarBlocks:async()=>[]})}));
vi.mock('../../../src/data/hooks',()=>({useHome:()=>({data:{projects:[]}}),useSettings:()=>({data:{timeZone:'America/Los_Angeles'}})}));
vi.mock('../../../src/data/adaptive/atlas-api',()=>({useAtlasModel:()=>({data:null})}));
vi.mock('../../../src/app/v7/PageHeaders',()=>({HubHeader:()=>null}));
vi.mock('../../../src/features/calendar/deadlines/load',()=>({loadCalendarDues:async()=>({deadlines:[deadline],topics:[]})}));
vi.mock('../../../src/features/planner/readTasks',()=>({readTasks:async()=>[]}));
vi.mock('../../../src/features/calendar/block-sheet/BlockSheetActions',()=>({default:()=>null}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>vi.fn()}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused-worker.js'}));
let root:Root,host:HTMLElement,queries:QueryClient,deadline:DeadlineRecord;
beforeEach(async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.useFakeTimers({toFake:['Date'],now:new Date('2026-12-10T07:30:00Z')});
 localStorage.clear();sessionStorage.clear();sessionStorage.setItem('lemma.demo','first-use');
 deadline=(await createDemoDeadlineApi().createDeadline({kind:'seminar',title:'Topology seminar',due:{kind:'date',date:'2026-12-02'}})).record;
 host=document.body.appendChild(document.createElement('div'));root=createRoot(host);
 queries=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
 Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true;}});
 Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false;}});
});
afterEach(async()=>{await act(async()=>root.unmount());queries.clear();host.remove();vi.useRealTimers();vi.unstubAllGlobals();});
const button=(s:string)=>[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===s||b.textContent?.trim()===s);
async function press(s:string){await vi.waitFor(()=>expect(button(s),s).toBeTruthy());await act(async()=>button(s)!.click());}
async function render(current:boolean,key:string){
 await act(async()=>root.render(<QueryClientProvider client={queries}><MemoryRouter key={key} initialEntries={['/calendar?view=day&date=2026-12-02']}>
 {current?<V7CalendarDay/>:<OverdueBanner dues={{deadlines:[deadline],topics:[]}} zone="America/Los_Angeles" onRefresh={()=>{}}/>}</MemoryRouter></QueryClientProvider>));
}
it.each([true,false])('Hide until tomorrow persists for the current owner day, layout current=%s',async current=>{
 const badge=()=>current?button('1 overdue. Triage'):document.querySelector('section[aria-label="Overdue items"]');
 await render(current,'first');await vi.waitFor(()=>expect(badge()).toBeTruthy());
 if(current)await press('1 overdue. Triage');
 await press('Hide until tomorrow');
 expect(localStorage.getItem('lemma.v6.overdue-hidden.2026-12-09')).toBe('1');
 console.log('current layout',current,'banner remains after dismiss',!!badge());
 expect.soft(badge()).toBeFalsy();
 await render(current,'remount');
 // On current Calendar the loaded schedule is ready when the day grid appears.
 if(current)await vi.waitFor(()=>expect(document.querySelector('.v7-cal-grid-actions')).toBeTruthy());
 expect.soft(badge()).toBeFalsy();
 // 00:10 on the ninth's next owner civil date.
 vi.setSystemTime(new Date('2026-12-10T08:10:00Z'));
 await render(current,'tomorrow');await vi.waitFor(()=>expect(badge()).toBeTruthy());
});
