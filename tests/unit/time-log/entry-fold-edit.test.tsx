import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import {setStudyApiForTests} from '../../../src/data/study';
import {setSurfaceBeta} from '../../../src/app/surfaceBeta';
import {EntrySheetV7,normaliseClock} from '../../../src/features/time-log/v7/EntrySheetV7';
import {SnackbarProvider} from '../../../src/ui/v8/Snackbar';

vi.mock('../../../src/data/hooks',()=>({useProjects:()=>({data:[]})}));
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
 ['reflection and blur','2026-11-01T06:10:12.345Z','2026-11-01T07:10:18.901Z',null,'2026-11-01T06:10:12.345Z'],
 ['rewind start only','2026-11-01T05:50:00.000Z','2026-11-01T06:10:00.000Z','01:40','2026-11-01T05:40:00.000Z'],
])('%s preserves every untouched endpoint in the saved entry',async(_,start,end,newStart,expectedStart)=>{
 const api=createDemoStudyApi(true);setStudyApiForTests(api);
 const saved=(await api.createManualStudyEntry({intent:'Fold fixture',intervals:[{kind:'focus',start,end}]})).record;
 await act(async()=>root.render(<MemoryRouter><SnackbarProvider>
  <EntrySheetV7 entry={saved} zone="America/New_York" busy={false} onClose={()=>{}} onChange={async()=>{}}/>
 </SnackbarProvider></MemoryRouter>));
 const startField=document.querySelector<HTMLInputElement>('input[placeholder="09:00"]')!;
 const endField=document.querySelector<HTMLInputElement>('input[placeholder="09:50"]')!;
 if(newStart)await change(startField,newStart);
 await act(async()=>{
  startField.dispatchEvent(new FocusEvent('focusout',{bubbles:true}));
  endField.dispatchEvent(new FocusEvent('focusout',{bubbles:true}));
 });
 await change(document.querySelector<HTMLTextAreaElement>('textarea')!,'Reflection only');
 await click('Save changes');
 const records=await api.listStudyEntries({start:'2026-11-01T00:00:00Z',end:'2026-11-02T00:00:00Z'});
 const result=records.find(row=>row.id===saved.id)!;
 expect(result.reflection).toBe('Reflection only');
 expect([result.intervals[0].start,result.intervals[0].end]).toEqual([expectedStart,end]);
});
