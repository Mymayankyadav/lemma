import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach,expect,it,vi} from 'vitest';
import {setStudyApiForTests} from '../../../src/data/study';
import {createDemoStudyApi} from '../../../src/data/study/demo';
import BlockSheet from '../../../src/features/calendar/block-sheet/BlockSheet';
import BlockSheetActions from '../../../src/features/calendar/block-sheet/BlockSheetActions';

const fx=vi.hoisted(()=>({
 projects:['p1','p2'].map((id,i)=>({id,slug:'path-'+i,title:'Foundations',status:'active',subject:{id:'math',name:'Maths'}})),
 tasks:['t1','t2'].map(id=>({id,title:'Read chapter',status:'backlog',version:1})),
 cps:['c1','c2'].map((id,i)=>({id,code:'C'+(i+1),title:'Exam preparation',ui:'active'})),
}));
vi.mock('../../../src/data/mode',()=>({getMode:()=>'demo'}));
vi.mock('../../../src/data',()=>({getApi:()=>({listProjects:async()=>fx.projects,getProject:async()=>({checkpoints:fx.cps})})}));
vi.mock('../../../src/data/tasks',()=>({getTaskApi:()=>({listTasks:async()=>({items:fx.tasks,nextCursor:null})})}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>vi.fn()}));

afterEach(()=>{setStudyApiForTests(null);vi.unstubAllGlobals();localStorage.clear();sessionStorage.clear();});
async function choose(label:string,name:string,index:number){
 const picker=document.querySelector<HTMLButtonElement>('button[aria-label^="'+label+': "]');
 expect(picker,label).toBeTruthy();await act(async()=>picker!.click());
 const rows=[...document.querySelectorAll<HTMLElement>('label.v7-radio-row,[role="option"]')].filter(row=>row.textContent?.startsWith(name));
 expect(rows.length).toBeGreaterThan(index);await act(async()=>(rows[index].querySelector('input')??rows[index]).click());
}
it.each([
 ['Path','Foundations','projectId','p2'],
 ['Task','Read chapter','taskId','t2'],
 ['Checkpoint','Exam preparation','checkpointId','c2'],
])('persists the selected second %s when two records have the same visible name',async(label,name,field,expected)=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 vi.stubGlobal('fetch',()=>{throw Error('Fixture forbids external fetch')});
 Object.defineProperties(HTMLDialogElement.prototype,{
  showModal:{configurable:true,value:function(this:HTMLDialogElement){this.open=true}},
  close:{configurable:true,value:function(this:HTMLDialogElement){this.open=false}},
 });
 const api=createDemoStudyApi(true);setStudyApiForTests(api);
 const {record}=await api.createCalendarBlock({kind:'study',title:'Session',startsAt:'2026-10-10T12:00:00.000Z',endsAt:'2026-10-10T13:00:00.000Z',timeZone:'UTC',projectId:'p1'});
 const host=document.body.appendChild(document.createElement('div')),root=createRoot(host);
 try{
  await act(async()=>root.render(<MemoryRouter initialEntries={['/calendar?date=2026-10-10&edit='+record.id]}>
   <BlockSheetActions editor={BlockSheet} v7 blocks={[record]} date="2026-10-10" zone="UTC" ready onRefresh={()=>{}}/>
  </MemoryRouter>));
  await choose(label,name,1);
  const save=[...document.querySelectorAll('button')].find(button=>button.textContent?.trim()==='Save changes');
  await act(async()=>save!.click());
  const result=(await api.listCalendarBlocks({start:'2026-10-10T00:00:00Z',end:'2026-10-11T00:00:00Z'})).find(block=>block.id===record.id);
  expect(result?.[field as 'projectId'|'taskId'|'checkpointId']).toBe(expected);
 }finally{await act(async()=>root.unmount());host.remove();}
});
