import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,expect,it,vi} from 'vitest';
import {emptyStudyApi} from '../../../src/data/study/contract';
import {setStudyApiForTests} from '../../../src/data/study';
import BlockSheetActions from '../../../src/features/calendar/block-sheet/BlockSheetActions';
import BlockSheet from '../../../src/features/calendar/block-sheet/BlockSheet';
vi.mock('../../../src/data/mode',()=>({getMode:()=>'demo'}));
vi.mock('../../../src/data',()=>({getApi:()=>({listProjects:async()=>[]})}));
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>({listTasks:async()=>({items:[],nextCursor:null})})}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>vi.fn()}));
afterEach(()=>{setStudyApiForTests(null);vi.useRealTimers();vi.unstubAllGlobals();});
it.each([
 ['second 01:05','2026-11-01T06:05:00.000Z','2026-11-01T06:30:00.000Z',50,''],
 ['second 01:05 short length','2026-11-01T06:05:00.000Z','2026-11-01T06:30:00.000Z',25,''],
 ['explicit second 01:30 slot','2026-11-01T04:00:00.000Z','2026-11-01T06:30:00.000Z',25,'2026-11-01T06:30:00.000Z'],
 ['spring 01:45','2026-03-08T06:45:00.000Z','2026-03-08T07:00:00.000Z',50,''],
 ['ordinary 01:05','2026-11-03T06:05:00.000Z','2026-11-03T06:30:00.000Z',50,''],
])('%s creates a new block at the next achievable half hour',async(label,now,expected,length,requested)=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('fetch',()=>{throw Error('Fixture forbids external fetch')});
 vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(now));
 Object.defineProperties(HTMLDialogElement.prototype,{
  showModal:{configurable:true,value:function(this:HTMLDialogElement){this.open=true}},
  close:{configurable:true,value:function(this:HTMLDialogElement){this.open=false}},
 });
 const api=emptyStudyApi('demo'),create=vi.fn(async input=>({record:{id:'new',status:'planned',version:1,...input},actionNo:null}));
 setStudyApiForTests({...api,createCalendarBlock:create});
 const host=document.body.appendChild(document.createElement('div')),root=createRoot(host);
 try{
  const date=now.slice(0,10);
  await act(async()=>root.render(<MemoryRouter initialEntries={['/calendar?new=block&date='+date+(requested?'&start='+requested:'')]}>
    <BlockSheetActions editor={BlockSheet} v7 blocks={[]} date={date} zone="America/New_York" ready startingMinutes={Number(length)} onRefresh={()=>{}}/>
  </MemoryRouter>));
  const title=document.querySelector<HTMLInputElement>('[aria-label="Calendar block title"]')!;
  const button=[...document.querySelectorAll('button')].find(b=>b.textContent?.trim()==='Create block')!;
  await act(async()=>{
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(title,'Fixture');
   title.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await act(async()=>button.click());
  const written=create.mock.calls[0]?.[0];
  expect(written?.startsAt).toBe(expected);
  expect(written?.endsAt).toBe(new Date(Date.parse(String(expected))+Number(length)*60_000).toISOString());
 }finally{await act(async()=>root.unmount());host.remove()}
});
