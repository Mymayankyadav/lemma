import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {setStudyApiForTests} from '../../../src/data/study';
import {setSurfaceBeta} from '../../../src/app/surfaceBeta';
import {EntrySheetV7,normaliseClock} from '../../../src/features/time-log/v7/EntrySheetV7';
import {SnackbarProvider} from '../../../src/ui/v8/Snackbar';

vi.mock('../../../src/data/hooks',()=>({useProjects:()=>({data:[]}),useSettings:()=>({data:{timeZone:'America/New_York'}})}));
vi.mock('../../../src/data/mode',()=>({getMode:()=>'demo',getDemoProfile:()=>'first-use'}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>()=>{}}));
let host:HTMLDivElement,root:Root;
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 vi.stubGlobal('fetch',()=>{throw Error('Fixture forbids external fetch');});
 Object.defineProperties(HTMLDialogElement.prototype,{
  showModal:{configurable:true,value:function(this:HTMLDialogElement){this.open=true;}},
  close:{configurable:true,value:function(this:HTMLDialogElement){this.open=false;}},
 });
 sessionStorage.clear();setSurfaceBeta(true);
 host=document.body.appendChild(document.createElement('div'));root=createRoot(host);
});
afterEach(async()=>{
 await act(async()=>root.unmount());host.remove();setStudyApiForTests(null);setSurfaceBeta(false);vi.unstubAllGlobals();
});
async function change(input:HTMLInputElement|HTMLTextAreaElement,value:string){
 const type=input instanceof HTMLTextAreaElement?HTMLTextAreaElement:HTMLInputElement;
 await act(async()=>{
  Object.getOwnPropertyDescriptor(type.prototype,'value')!.set!.call(input,value);
  input.dispatchEvent(new Event('input',{bubbles:true}));
 });
}
async function click(text:string){
 const button=[...document.querySelectorAll('button')].find(node=>node.textContent?.trim()===text);
 if(!button)throw Error('Missing button '+text);
 await act(async()=>button.click());
}
it('typing help leaves a precise saved clock intact',()=>{
 expect(normaliseClock('01:10:12.345')).toBe('01:10:12.345');
 expect(normaliseClock('930')).toBe('09:30');
});
it.each([
 ['reflection and blur','America/New_York','2026-11-01T06:10:12.345Z','2026-11-01T07:10:18.901Z',null,null,'2026-11-01T06:10:12.345Z','2026-11-01T07:10:18.901Z'],
 ['rewind start only','America/New_York','2026-11-01T05:50:00.000Z','2026-11-01T06:10:00.000Z','01:40',null,'2026-11-01T05:40:00.000Z','2026-11-01T06:10:00.000Z'],
 ['rewind end only','America/New_York','2026-11-01T05:50:00.000Z','2026-11-01T06:10:00.000Z',null,'01:15','2026-11-01T05:50:00.000Z','2026-11-01T06:15:00.000Z'],
 ['rewind end cleared and restored','America/New_York','2026-11-01T05:50:00.000Z','2026-11-01T06:10:00.000Z',null,'01:10','2026-11-01T05:50:00.000Z','2026-11-01T06:10:00.000Z'],
 ['ordinary overnight end','America/New_York','2026-11-02T04:30:00.000Z','2026-11-02T05:30:00.000Z',null,'00:45','2026-11-02T04:30:00.000Z','2026-11-02T05:45:00.000Z'],
 ['shortened overnight end','UTC','2026-11-02T23:30:00.000Z','2026-11-03T00:30:00.000Z',null,'23:45','2026-11-02T23:30:00.000Z','2026-11-02T23:45:00.000Z'],
] as const)('%s preserves the intended interval after correction',async(_,zone,start,end,newStart,newEnd,expectedStart,expectedEnd)=>{
 const api=createDemoStudyApi(true);setStudyApiForTests(api);
 const saved=(await api.createManualStudyEntry({intent:'Fold fixture',intervals:[{kind:'focus',start,end}]})).record;
 await act(async()=>root.render(<MemoryRouter><SnackbarProvider>
  <EntrySheetV7 entry={saved} zone={zone} busy={false} onClose={()=>{}} onChange={async()=>{}}/>
 </SnackbarProvider></MemoryRouter>));
 const startField=document.querySelector<HTMLInputElement>('input[placeholder="09:00"]')!;
 const endField=document.querySelector<HTMLInputElement>('input[placeholder="09:50"]')!;
 if(newStart)await change(startField,newStart);
 if(newEnd){
  await change(endField,'');
  await change(endField,newEnd);
 }
 await act(async()=>{
  startField.dispatchEvent(new FocusEvent('focusout',{bubbles:true}));
  endField.dispatchEvent(new FocusEvent('focusout',{bubbles:true}));
 });
 await change(document.querySelector<HTMLTextAreaElement>('textarea')!,'Saved correction');
 await click('Save changes');
 const records=await api.listStudyEntries({start:'2026-10-30T00:00:00Z',end:'2026-11-05T00:00:00Z'});
 const result=records.find(row=>row.id===saved.id)!;
 expect(result.reflection).toBe('Saved correction');
 expect([result.intervals[0].start,result.intervals[0].end]).toEqual([expectedStart,expectedEnd]);
});
// Both fields are typed one character at a time, in the order the owner uses.
it.each([
 ['a daytime entry','UTC','2026-11-02T09:00:00.000Z','2026-11-02T09:50:00.000Z','07:30','08:20','2026-11-02T07:30:00.000Z','2026-11-02T08:20:00.000Z'],
 ['a later daytime entry','UTC','2026-11-02T09:00:00.000Z','2026-11-02T09:50:00.000Z','11:00','12:10','2026-11-02T11:00:00.000Z','2026-11-02T12:10:00.000Z'],
 ['a daytime entry that was overnight','UTC','2026-11-02T23:30:00.000Z','2026-11-03T00:30:00.000Z','22:00','23:10','2026-11-02T22:00:00.000Z','2026-11-02T23:10:00.000Z'],
 ['an overnight entry','UTC','2026-11-02T23:30:00.000Z','2026-11-03T00:30:00.000Z','22:45','00:15','2026-11-02T22:45:00.000Z','2026-11-03T00:15:00.000Z'],
 ['an overnight entry that was daytime','UTC','2026-11-02T09:00:00.000Z','2026-11-02T09:50:00.000Z','23:00','00:40','2026-11-02T23:00:00.000Z','2026-11-03T00:40:00.000Z'],
 ['the day before clocks go forward','America/New_York','2026-03-07T14:00:00.000Z','2026-03-07T14:50:00.000Z','07:30','08:20','2026-03-07T12:30:00.000Z','2026-03-07T13:20:00.000Z'],
 ['the day before clocks go back','America/New_York','2026-10-31T13:00:00.000Z','2026-10-31T13:50:00.000Z','07:30','08:20','2026-10-31T11:30:00.000Z','2026-10-31T12:20:00.000Z'],
 ['a repeated hour','America/New_York','2026-11-01T05:50:00.000Z','2026-11-01T06:10:00.000Z','01:40','01:15','2026-11-01T05:40:00.000Z','2026-11-01T06:15:00.000Z'],
] as const)('%s keeps the typed length whichever time is typed first',async(_,zone,start,end,newStart,newEnd,expectedStart,expectedEnd)=>{
 for(const order of ['end','start'] as const){
  const api=createDemoStudyApi(true);setStudyApiForTests(api);
  const saved=(await api.createManualStudyEntry({intent:'Correction '+order,intervals:[{kind:'focus',start,end}]})).record;
  await act(async()=>root.render(<MemoryRouter><SnackbarProvider>
   <EntrySheetV7 key={order} entry={saved} zone={zone} busy={false} onClose={()=>{}} onChange={async()=>{}}/>
  </SnackbarProvider></MemoryRouter>));
  const type=async(field:string,value:string)=>{
   const input=document.querySelector<HTMLInputElement>('input[placeholder="'+field+'"]')!;
   for(let i=0;i<=value.length;i++)await change(input,value.slice(0,i));
   await act(async()=>input.dispatchEvent(new FocusEvent('focusout',{bubbles:true})));
  };
  if(order==='end')await type('09:50',newEnd);
  await type('09:00',newStart);
  if(order==='start')await type('09:50',newEnd);
  await click('Save changes');
  const [record]=(await api.listStudyEntries({start:'2026-03-01T00:00:00Z',end:'2026-11-05T00:00:00Z'})).filter(row=>row.id===saved.id);
  expect([order,record.intervals[0].start,record.intervals[0].end]).toEqual([order,expectedStart,expectedEnd]);
 }
});
it.each([
 // A saved end stays where it is while only the start moves.
 ['overnight','2026-11-02T23:30:00.000Z','2026-11-03T00:30:00.000Z','23:05','2026-11-02T23:05:00.000Z','2026-11-03T00:30:00.000Z'],
 ['longer than a day','2026-11-01T09:00:00.000Z','2026-11-02T10:00:00.000Z','08:30','2026-11-01T08:30:00.000Z','2026-11-02T10:00:00.000Z'],
 ['several days','2026-11-01T09:00:00.000Z','2026-11-03T08:00:00.000Z','10:00','2026-11-01T10:00:00.000Z','2026-11-03T08:00:00.000Z'],
 // The kept day would add a whole day here, or end before the start.
 ['overnight moved past midnight','2026-11-02T23:30:00.000Z','2026-11-03T00:30:00.000Z','00:10','2026-11-02T00:10:00.000Z','2026-11-02T00:30:00.000Z'],
 ['daytime moved to the evening','2026-11-02T09:00:00.000Z','2026-11-02T09:50:00.000Z','23:00','2026-11-02T23:00:00.000Z','2026-11-03T09:50:00.000Z'],
] as const)('a changed start on an entry saved as %s resolves the end day',async(_,start,end,newStart,expectedStart,expectedEnd)=>{
 const api=createDemoStudyApi(true);setStudyApiForTests(api);
 const saved=(await api.createManualStudyEntry({intent:'Start only',intervals:[{kind:'focus',start,end}]})).record;
 await act(async()=>root.render(<MemoryRouter><SnackbarProvider>
  <EntrySheetV7 entry={saved} zone="UTC" busy={false} onClose={()=>{}} onChange={async()=>{}}/>
 </SnackbarProvider></MemoryRouter>));
 const input=document.querySelector<HTMLInputElement>('input[placeholder="09:00"]')!;
 // A first attempt with another valid time must not decide the final day.
 for(const value of ['12:00','',newStart])await change(input,value);
 await click('Save changes');
 const [record]=(await api.listStudyEntries({start:'2026-10-30T00:00:00Z',end:'2026-11-05T00:00:00Z'})).filter(row=>row.id===saved.id);
 expect([record.intervals[0].start,record.intervals[0].end]).toEqual([expectedStart,expectedEnd]);
});
it('infers the next day when a new interval receives its end before its start',async()=>{
 const api=createDemoStudyApi(true);setStudyApiForTests(api);
 const saved=(await api.createManualStudyEntry({intent:'Overnight fixture',intervals:[{kind:'focus',start:'2026-11-02T12:00:00.000Z',end:'2026-11-02T13:00:00.000Z'}]})).record;
 await act(async()=>root.render(<MemoryRouter><SnackbarProvider>
  <EntrySheetV7 entry={saved} zone="UTC" busy={false} onClose={()=>{}} onChange={async()=>{}}/>
 </SnackbarProvider></MemoryRouter>));
 await click('Add interval');
 const interval=document.querySelector('[aria-label="Interval 2"]')!;
 await change(interval.querySelector<HTMLInputElement>('input[placeholder="09:50"]')!,'00:30');
 await change(interval.querySelector<HTMLInputElement>('input[placeholder="09:00"]')!,'23:30');
 await click('Save changes');
 const records=await api.listStudyEntries({start:'2026-11-02T00:00:00Z',end:'2026-11-04T00:00:00Z'});
 const result=records.find(row=>row.id===saved.id)!;
 expect(result.intervals.map(({kind,start,end})=>({kind,start,end}))).toEqual([
  {kind:'focus',start:'2026-11-02T12:00:00.000Z',end:'2026-11-02T13:00:00.000Z'},
  {kind:'focus',start:'2026-11-02T23:30:00.000Z',end:'2026-11-03T00:30:00.000Z'},
 ]);
});
