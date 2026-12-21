import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,expect,it,vi} from 'vitest';
import {setStudyApiForTests} from '../../../src/data/study';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import BlockSheet from '../../../src/features/calendar/block-sheet/BlockSheet';
import BlockSheetActions from '../../../src/features/calendar/block-sheet/BlockSheetActions';

vi.mock('../../../src/data/mode',()=>({getMode:()=>'demo'}));
vi.mock('../../../src/data',()=>({getApi:()=>({listProjects:async()=>[]})}));
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>({listTasks:async()=>({items:[],nextCursor:null})})}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>vi.fn()}));

afterEach(()=>{setStudyApiForTests(null);vi.unstubAllGlobals();sessionStorage.clear();localStorage.clear();});


it.each([
 ['unchanged', '2027-01-31', '2027-01-31T17:45:00.000Z','2027-01-31T19:15:00.000Z'],
 ['one day later', '2027-02-01','2027-02-01T17:45:00.000Z','2027-02-01T19:15:00.000Z'],
 ['one day earlier', '2027-01-30','2027-01-30T17:45:00.000Z','2027-01-30T19:15:00.000Z'],
])('the native calendar form keeps an overnight midnight relative to new date — %s',async(mode,pick,expectStart,expectEnd)=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 vi.stubGlobal('fetch',()=>{throw Error('no external fetch');});
 Object.defineProperties(HTMLDialogElement.prototype,{
  showModal:{configurable:true,value:function(this:HTMLDialogElement){this.open=true;}},
  close:{configurable:true,value:function(this:HTMLDialogElement){this.open=false;}},
 });
 const api=createDemoStudyApi(true);
 setStudyApiForTests(api);
 const zone='Asia/Kathmandu',initialDate='2027-01-31';
 // Both instants are Jan31 UTC. Locally this is Jan31 23:30 -> Feb1 01:00.
 const original=(await api.createCalendarBlock({kind:'busy',title:'Night shift',
  startsAt:'2027-01-31T17:45:00.000Z',endsAt:'2027-01-31T19:15:00.000Z',timeZone:zone})).record;
 const host=document.body.appendChild(document.createElement('div')),root=createRoot(host);
 try{
  await act(async()=>root.render(<MemoryRouter initialEntries={['/calendar?date='+initialDate+'&edit='+original.id]}>
   <BlockSheetActions v7={false} editor={BlockSheet} blocks={[original]} date={initialDate} zone={zone} ready onRefresh={()=>{}}/>
  </MemoryRouter>));
  const input=document.querySelector<HTMLInputElement>('input[aria-label="Calendar block date"]')!;
  expect(input?.value).toBe(initialDate);
  const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!;
  await act(async()=>{setter.call(input,pick);input.dispatchEvent(new Event('input',{bubbles:true}));});
  expect(input.value).toBe(pick);
  const save=[...document.querySelectorAll('button')].find(b=>b.textContent==='Save changes')!;
  await act(async()=>save.click());
  const row=(await api.listCalendarBlocks({start:'2027-01-27T00:00:00Z',end:'2027-02-05T00:00:00Z'})).find(b=>b.id===original.id)!;
  console.log('persisted after v6 date edit',JSON.stringify({mode,pick,start:row.startsAt,end:row.endsAt,duration:(Date.parse(row.endsAt)-Date.parse(row.startsAt))/60000,error:document.querySelector('[role=alert]')?.textContent}));
  expect([row.startsAt,row.endsAt]).toEqual([expectStart,expectEnd]);
 }finally{await act(async()=>root.unmount());host.remove();}
});
