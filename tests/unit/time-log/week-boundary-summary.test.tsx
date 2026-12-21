import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {setStudyApiForTests} from '../../../src/data/study';
import {setSurfaceBeta} from '../../../src/app/surfaceBeta';
import TimeLogV7 from '../../../src/features/time-log/v7/TimeLogV7';
import {SnackbarProvider} from '../../../src/ui/v8/Snackbar';
import {loggedMinutes} from '../../../src/lib/effort';
import {visibleLogRange} from '../../../src/features/time-log/Page';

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
it.each([
 ['straddles week','2026-10-04T23:40:00.000Z','2026-10-05T00:20:00.000Z','2026-10-05',20],
 ['within week','2026-10-12T00:10:00.000Z','2026-10-12T00:50:00.000Z','2026-10-12',40],
])('%s weekly and day totals agree with stored overlap',async(_,start,end,day,expected)=>{
 owner.timeZone='UTC';const api=createDemoStudyApi(true);setStudyApiForTests(api);
 await api.createManualStudyEntry({intent:'Boundary fixture',intervals:[{kind:'focus',start:String(start),end:String(end)}]});
 const bounds=visibleLogRange(String(day),'UTC'),rows=await api.listStudyEntries(bounds);
 expect(rows.length).toBe(1);
 const total=loggedMinutes(rows as any,bounds,'UTC',String(end)).minutes;
 expect(total).toBe(expected);
 await mount(String(day));
 const summary=host.querySelector('.v7-log-summary span')?.textContent;
 const monday=host.querySelector('.v7-log-strip a')?.getAttribute('aria-label');
 const detail=host.querySelector('.v7-log-row strong')?.textContent;
 expect.soft(summary).toBe(expected+' min this week');
 expect.soft(monday).toContain(expected+' min');
 expect(detail).toBe('Boundary fixture');
});
it('does not count overlapping saved entries twice in the weekly and daily summary',async()=>{
 owner.timeZone='UTC';const api=createDemoStudyApi(true);setStudyApiForTests(api);
 const day='2026-10-19',at=(s:string)=>day+'T'+s+':00.000Z';
 await api.createManualStudyEntry({intent:'Class notes',intervals:[{kind:'focus',start:at('09:00'),end:at('10:00')}]});
 await api.createManualStudyEntry({intent:'Session notes',intervals:[{kind:'focus',start:at('09:30'),end:at('10:30')}]});
 const bounds=visibleLogRange(day,'UTC'),rows=await api.listStudyEntries(bounds);
 expect(rows.length).toBe(2);
 const union=loggedMinutes(rows as any,bounds,'UTC',at('23:59')).minutes;
 expect(union).toBe(90);
 await mount(day);
 const summary=host.querySelector('.v7-log-summary span')?.textContent;
 const monday=host.querySelector('.v7-log-strip a')?.getAttribute('aria-label');
 expect.soft(summary).toBe('1 h 30 min this week');
 expect(monday).toContain('1 h 30 min');
});
