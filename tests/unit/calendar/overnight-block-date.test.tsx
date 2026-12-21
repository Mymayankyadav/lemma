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
 ['forward overnight',true, '2026-10-11T00:30:00.000Z','13','14'],
 ['backward overnight',true,'2026-10-11T00:30:00.000Z','07','08'],
 ['forward daytime',false,'2026-10-10T22:00:00.000Z','13','13'],
])('moving a saved %s block shifts both civil dates',async(_,overnight,end,chosen,expectedEndDay)=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 vi.stubGlobal('fetch',()=>{throw Error('Fixture forbids external fetch')});
 Object.defineProperties(HTMLDialogElement.prototype,{
  showModal:{configurable:true,value:function(this:HTMLDialogElement){this.open=true}},
  close:{configurable:true,value:function(this:HTMLDialogElement){this.open=false}},
 });
 const api=createDemoStudyApi(true);setStudyApiForTests(api);
 const {record}=await api.createCalendarBlock({kind:'study',title:'Late seminar',startsAt:'2026-10-10T'+(overnight?'23:30':'21:00')+':00.000Z',endsAt:String(end),timeZone:'UTC'});
 const host=document.body.appendChild(document.createElement('div')),root=createRoot(host);
 try{
  await act(async()=>root.render(<MemoryRouter initialEntries={['/calendar?date=2026-10-10&edit='+record.id]}>
   <BlockSheetActions editor={BlockSheet} v7 blocks={[record]} date="2026-10-10" zone="UTC" ready onRefresh={()=>{}}/>
  </MemoryRouter>));
  const date=document.querySelector<HTMLButtonElement>('button[aria-label^="Date: "]')!;
  await act(async()=>date.click());
  const chosenButton=[...document.querySelectorAll<HTMLButtonElement>('[aria-label="Days of month"] button')].find(button=>button.textContent===String(Number(chosen)));
  expect(chosenButton).toBeDefined();await act(async()=>chosenButton!.click());
  const save=[...document.querySelectorAll('button')].find(button=>button.textContent?.trim()==='Save changes');
  expect(save).toBeDefined();await act(async()=>save!.click());
  const saved=(await api.listCalendarBlocks({start:'2026-10-01T00:00:00Z',end:'2026-11-01T00:00:00Z'})).find(block=>block.id===record.id);
  expect.soft(saved?.startsAt).toBe('2026-10-'+chosen+'T'+(overnight?'23:30':'21:00')+':00.000Z');
  expect(saved?.endsAt).toBe('2026-10-'+expectedEndDay+'T'+(overnight?'00:30':'22:00')+':00.000Z');
 }finally{await act(async()=>root.unmount());host.remove();}
});
