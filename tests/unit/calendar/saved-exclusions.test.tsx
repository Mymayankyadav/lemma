import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,expect,it,vi} from 'vitest';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {dayCapacity} from '../../../src/features/calendar/model';
import {LoggedSessionSheet} from '../../../src/features/calendar/v7/LoggedSessionSheet';
import {loggedMinutes} from '../../../src/lib/effort';

vi.mock('../../../src/ui/Toast',()=>({useToast:()=>vi.fn()}));
afterEach(()=>{sessionStorage.clear();vi.useRealTimers();vi.unstubAllGlobals()});
const day='2026-11-10',at=(time:string)=>day+'T'+time+':00.000Z';
it.each([0,20])('one saved timer minus %i excluded minutes agrees in Calendar and Progress',async(omit)=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 Object.defineProperties(HTMLDialogElement.prototype,{
  showModal:{configurable:true,value:function(this:HTMLDialogElement){this.open=true}},
  close:{configurable:true,value:function(this:HTMLDialogElement){this.open=false}},
 });
 vi.useFakeTimers({toFake:['Date']});
 vi.setSystemTime(new Date(at('09:00')));
 const api=createDemoStudyApi(),timer=(await api.startStudyEntry({intent:'Fixture',source:'timer'})).record;
 vi.setSystemTime(new Date(at('09:45')));
 let next=timer;
 if(omit)next=(await api.excludeMinutes(timer.id,timer.version,omit,'Away for a call')).record;
 vi.setSystemTime(new Date(at('10:00')));
 const expectedMinutes=60-omit;
 await api.saveStudyEntry(next.id,next.version,{minutes:expectedMinutes,reflection:'Reviewed'});
 const bounds={start:at('00:00'),end:'2026-11-11T00:00:00.000Z'};
 const entry=(await api.listStudyEntries(bounds)).find(row=>row.id===timer.id)!;
 const progress=loggedMinutes([entry as any],bounds,'UTC',at('10:00')).minutes;
 const capacity=dayCapacity(day,'UTC',[entry],[]).logged;
 const host=document.body.appendChild(document.createElement('div')),root=createRoot(host);
 const clock=(iso:string)=>iso.slice(11,16);
 try{
  await act(async()=>root.render(<LoggedSessionSheet entry={entry} look={{subjectClass:'',path:'Fixture'}} zone="UTC" clock={clock} onClose={()=>{}} onEdit={()=>{}} onChanged={()=>{}}/>));
  const focus=[...document.querySelectorAll('dt')].find(el=>el.textContent==='Focus')!.nextElementSibling!.textContent;
  if(omit)expect(host.textContent).toContain('Excluded');
  expect(progress).toBe(expectedMinutes);
  expect.soft(capacity).toBe(expectedMinutes);
  expect(focus).toBe(omit?'40 min':'1 h');
 }finally{await act(async()=>root.unmount());host.remove()}
});
