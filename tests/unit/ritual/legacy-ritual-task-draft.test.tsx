import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {MemoryRouter,Route,Routes} from 'react-router';
import Page from '../../../src/features/ritual/Page';
vi.mock('../../../src/app/v7Kit',()=>({v7Screen:()=>null}));

const mocks=vi.hoisted(()=>({
 listPlans:vi.fn(),closePlan:vi.fn(),
 listTasks:vi.fn(),listThoughts:vi.fn(),dismissThought:vi.fn(),listStudyEntries:vi.fn(),
 zone:'Pacific/Kiritimati',
}));
vi.mock('../../../src/data/hooks',()=>({
 useSettings:()=>({data:{timeZone:mocks.zone},isPending:false}),
}));
vi.mock('../../../src/data/day-plans',()=>({
 getDayPlanApi:()=>({listPlans:mocks.listPlans,closePlan:mocks.closePlan}),
}));
vi.mock('../../../src/data/tasks',()=>({
 getTaskApi:()=>({listTasks:mocks.listTasks}),
}));
vi.mock('../../../src/data/parked-thoughts',()=>({
 getThoughtApi:()=>({listThoughts:mocks.listThoughts,dismissThought:mocks.dismissThought}),
}));
vi.mock('../../../src/data/study',()=>({
 getStudyApi:()=>({listStudyEntries:mocks.listStudyEntries}),
}));
const base={
 id:'11111111-1111-4111-8111-111111111111',
 planDate:'2026-11-08',timeZone:'Pacific/Kiritimati',
 intention:'Prove the theorem',capacityMinutes:45,
 availability:{sources:[]},status:'committed',closedAt:null,
 tomorrowFirstTaskId:null,ritual:{},version:3,
 createdAt:'2026-11-07T10:00:00Z',updatedAt:'2026-11-07T10:00:00Z',
};
let root:Root,host:HTMLDivElement;
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 vi.useFakeTimers({toFake:['Date']});
 vi.setSystemTime(new Date('2026-11-07T12:30:00Z'));
 mocks.zone='Pacific/Kiritimati';
 mocks.listPlans.mockReset().mockResolvedValue({
  items:[base],total:1,nextCursor:null});
 mocks.closePlan.mockReset().mockResolvedValue({record:{...base,status:'closed'},actionNo:9});
 mocks.listTasks.mockReset().mockResolvedValue({items:[],total:0,nextCursor:null});
 mocks.listThoughts.mockReset().mockResolvedValue({items:[],total:0,nextCursor:null});
 mocks.dismissThought.mockReset().mockResolvedValue({record:{},actionNo:4});
 mocks.listStudyEntries.mockReset().mockResolvedValue([]);
 host=document.createElement('div');document.body.append(host);
 root=createRoot(host);
});
afterEach(async()=>{
 await act(async()=>root.unmount());host.remove();vi.useRealTimers();vi.unstubAllGlobals();
});
async function render(date:string){
 await act(async()=>root.render(<MemoryRouter initialEntries={[
  '/today/close?date='+date,
 ]}><Routes><Route path="/today/close" element={<Page/>}/></Routes></MemoryRouter>));
 await vi.waitFor(()=>expect(host.textContent).toContain('What you saved today'));
}
it.each([true,false])('preserves unfinished-task choices when dismissing a thought after selecting them (%s)',async(refresh)=>{
 const task={id:'22222222-2222-4222-8222-222222222222',title:'Keep my draft',status:'backlog',version:1};
 const thought={id:'33333333-3333-4333-8333-333333333333',text:'Settle this',status:'open',version:1};
 mocks.listTasks.mockResolvedValue({items:[task],total:1,nextCursor:null});
 if(refresh)mocks.listThoughts.mockResolvedValueOnce({items:[thought],total:1,nextCursor:null});
 await render(base.planDate);
 await act(async()=>host.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
 await act(async()=>{
  const select=host.querySelector('select')!;select.value=task.id;
  select.dispatchEvent(new Event('change',{bubbles:true}));
 });
 if(refresh)await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Dismiss')!.click());
 const close=[...host.querySelectorAll('button')].find(button=>button.textContent?.startsWith('Close '))!;
 expect(close.disabled).toBe(false);
 await act(async()=>close.click());
 expect(mocks.closePlan).toHaveBeenCalledWith(base.id,base.version,{
  carryOverTaskIds:[task.id],tomorrowFirstTaskId:task.id
 });
});
