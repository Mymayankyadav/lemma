import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {setStudyApiForTests} from '../../../src/data/study';
import {setSurfaceBeta} from '../../../src/app/surfaceBeta';
import TimeLogV7 from '../../../src/features/time-log/v7/TimeLogV7';
import {SnackbarProvider} from '../../../src/ui/v8/Snackbar';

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
async function set(input:HTMLInputElement,v:string){
 await act(async()=>{
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,v);
  input.dispatchEvent(new Event('input',{bubbles:true}));
 });
}
it.each([
 ['America/New_York','2026-11-11','09:00','09:10','09:45','14:10','14:45'],
 ['UTC','2026-11-18','14:00','14:10','14:45','14:10','14:45'],
])('%s correction stores the times in the zone displayed by Log',async(zone,date,label,newStart,newEnd,startUTC,endUTC)=>{

 owner.timeZone=zone;const api=createDemoStudyApi(true);setStudyApiForTests(api);
 const at=(s:string)=>date+'T'+s+':00.000Z';
 const e=(await api.createManualStudyEntry({intent:'Fixture',intervals:[{kind:'focus',start:at('14:00'),end:at('15:00')}]})).record;
 await mount(date);
 expect(host.querySelector('.v7-log-row')?.textContent).toContain(label);
 await click('Actions for Fixture');await click('Edit');
 const start=host.querySelector<HTMLInputElement>('input[placeholder="09:00"]')!;
 const end=host.querySelector<HTMLInputElement>('input[placeholder="09:50"]')!;
 const shown=[start.value,end.value];
 await set(start,newStart);await set(end,newEnd);await click('Save changes');
 const record=(await api.listStudyEntries({start:at('00:00'),end:at('23:59')})).find(x=>x.id===e.id)!;
 expect.soft(shown[0]).toBe(label);
 expect([record.intervals[0].start,record.intervals[0].end]).toEqual([at(startUTC),at(endUTC)]);
});
