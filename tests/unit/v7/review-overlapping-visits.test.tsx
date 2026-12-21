import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {Link,MemoryRouter,Route,Routes} from 'react-router';
import {expect,it,vi} from 'vitest';
import ReviewRoundV7 from '../../../src/features/review-run/v7/ReviewRoundV7';
import type {DurableRun} from '../../../src/features/review-run/v6/adapter';

const f=vi.hoisted(()=>({save:vi.fn(),queries:{invalidateQueries:vi.fn()}}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>false}));
vi.mock('../../../src/data/mode',()=>({getMode:()=>'demo'}));
vi.mock('../../../src/data/hooks',()=>({
 useHome:()=>({data:{projects:[]}}),useSettings:()=>({data:{ui:{}}}),useRecordReview:()=>({mutateAsync:f.save}),
}));
vi.mock('../../../src/lib/fsrs',()=>({
 scheduleConfig:()=>({}),preview:()=>Object.fromEntries([1,2,3,4].map(rating=>[rating,{delay:60000,card:{}}])),
}));
vi.mock('@tanstack/react-query',()=>({
 useQueryClient:()=>f.queries,
 useQuery:({queryKey}:{queryKey:unknown[]})=>({data:{cardId:queryKey[6],front:'Question',back:'Answer',type:'basic',kind:'definition'}}),
}));
vi.mock('../../../src/features/review-run/v6/adapter',()=>({
 getRun:async(id:string)=>round(id),cardVersion:async()=>null,lastGraded:()=>null,
 advanceGrade:async(run:DurableRun)=>round(run.id,true),
}));

function round(id:string,done=false):DurableRun{
 return {id,scopeLabel:'Round '+id,status:done?'exhausted':'running',position:done?1:0,version:done?2:1,
  startedAt:'2026-12-01T10:00:00Z',endedAt:null,
  items:[{id:'item-'+id,cardId:'card-'+id,position:0,expectedCardVersion:1,state:done?'graded':'pending',reviewId:done?1:null}],
  progress:{total:1,position:done?1:0,graded:done?1:0,skipped:0,remaining:done?0:1,done}};
}

it('keeps the new round usable and its own save locked while an earlier grade settles',async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 const host=document.body.appendChild(document.createElement('div')),root=createRoot(host);
 let finishA!:()=>void,finishB!:()=>void;
 f.save.mockImplementationOnce(()=>new Promise(resolve=>{finishA=()=>resolve({reviewId:1});}))
  .mockImplementationOnce(()=>new Promise(resolve=>{finishB=()=>resolve({reviewId:2});}));
 const press=async(selector:string)=>{
  const element=host.querySelector<HTMLElement>(selector);
  expect(element).toBeTruthy();
  await act(async()=>element!.click());
 };
 const good='button[data-grade="good"]';
 try{
  await act(async()=>root.render(<MemoryRouter initialEntries={['/review/run?run=A']}>
   <Link to="/review/run?run=B">Open B</Link>
   <Routes><Route path="/review/run" element={<ReviewRoundV7/>}/><Route path="/review/done" element={<p>Results</p>}/></Routes>
  </MemoryRouter>));
  await press('.v7-review-dock button');await press(good);
  expect(f.save).toHaveBeenCalledTimes(1);
  await press('a');await press('.v7-review-dock button');await press(good);
  expect(f.save).toHaveBeenCalledTimes(2);
  await act(async()=>finishA());
  expect(host.querySelector('h1')?.textContent).toBe('Round B');
  expect(host.querySelector<HTMLButtonElement>(good)?.disabled).toBe(true);
  await act(async()=>finishB());
  expect(host.textContent).toContain('Results');
 }finally{
  await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();
 }
});
