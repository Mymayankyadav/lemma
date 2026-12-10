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
it.each([
 ['plain same-day entry','2026-11-07T11:00:00Z','2026-11-07T12:00:00Z',[],60],
 ['crossing owner midnight','2026-11-07T09:30:00Z','2026-11-07T10:30:00Z',[],30],
 ['timer excludes 20 minutes','2026-11-07T11:00:00Z','2026-11-07T12:00:00Z',[{from:'2026-11-07T11:10:00Z',to:'2026-11-07T11:30:00Z'}],40]
])('shows effective owner-date focus in the rollback closing ritual for %s',async(_,start,end,excluded,minutes)=>{
 mocks.listStudyEntries.mockResolvedValue([{id:'entry',intent:'Algebra',status:'saved',rating:null,
  intervals:[{id:'i',kind:'focus',start,end}],excludedIntervals:excluded}]);
 await render(base.planDate);
 const saved=host.querySelector('section[aria-label="Saved study today"]')!;
 const expected=minutes===60?'1 h':minutes+' min';
 expect.soft(saved.querySelector('li')?.textContent).toContain('Algebra · '+expected);
 expect(saved.querySelector('p')?.textContent).toBe(expected+' of focus');
});
