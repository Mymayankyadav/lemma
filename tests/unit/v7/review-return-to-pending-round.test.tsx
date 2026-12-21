import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {Link,MemoryRouter,Route,Routes,useLocation} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {expect,it,vi} from 'vitest';
import {DemoAdapter,demoSeedFixture} from '../../../src/data/demo/adapter';
import type {RecordReviewInput,Settings} from '../../../src/data/types';
import {startRun,getRun} from '../../../src/features/review-run/v6/adapter';
import ReviewRoundV7 from '../../../src/features/review-run/v7/ReviewRoundV7';

const f=vi.hoisted(()=>({api:null as DemoAdapter|null,settings:null as Settings|null,
 save:vi.fn<(input:RecordReviewInput)=>Promise<{reviewId:number}>>()}));
vi.mock('../../../src/data',()=>({getApi:()=>f.api}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>false}));
vi.mock('../../../src/data/hooks',()=>({
 useHome:()=>({data:{projects:[]}}),useSettings:()=>({data:f.settings}),useRecordReview:()=>({mutateAsync:f.save}),
}));
vi.mock('../../../src/ui/useCalm',()=>({useCalm:()=>true,isCalm:()=>true}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused.js'}));
const input={selectedDeckIds:[],filters:{},cardBudget:1,minuteBudget:1,schedulerVersion:'fsrs-v6',settingsVersion:1};
function Location(){return <output aria-label="Current route">{useLocation().search}</output>;}

it('waits for the original saved answer when A is reopened through B before acknowledgement',async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 localStorage.clear();sessionStorage.clear();sessionStorage.setItem('lemma.demo','1');
 f.api=new DemoAdapter({now:()=>Date.now(),timeZone:'UTC'});f.settings=await f.api.getSettings();
 const cards=[];
 for(const front of ['Question A','Question B']){
  const note=await f.api.createNote({projectSlug:demoSeedFixture.projects[0].slug,type:'basic',kind:'definition',front,back:'Answer'});
  const detail=await f.api.getCard(note.noteNo);
  cards.push((await f.api.getExactReviewCard(detail.cards[0].cardId))!);
 }
 const a=await startRun(input,[cards[0]]),b=await startRun(input,[cards[1]]);
 let acknowledge!:()=>void;
 const held=new Promise<void>(resolve=>{acknowledge=resolve;});
 f.save.mockReset().mockImplementation(async value=>{
  const result=await f.api!.recordReview(value);
  if(f.save.mock.calls.length===1)await held;
  return result;
 });
 const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
 const host=document.body.appendChild(document.createElement('div')),root=createRoot(host);
 const settle=async()=>{await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});};
 const link=async(label:string)=>act(async()=>{[...host.querySelectorAll('a')].find(node=>node.textContent===label)!.click();});
 try{
  await act(async()=>root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/review/run?run='+a.id]}>
   <Link to={'/review/run?run='+b.id}>Open B</Link><Link to={'/review/run?run='+a.id}>Return A</Link><Location/>
   <Routes><Route path="/review/run" element={<ReviewRoundV7/>}/><Route path="/review/done" element={<p>Results</p>}/></Routes>
  </MemoryRouter></QueryClientProvider>));
  await vi.waitFor(async()=>{await settle();expect(host.querySelector('.v7-review-dock button')).toBeTruthy();});
  await act(async()=>{host.querySelector<HTMLButtonElement>('.v7-review-dock button')!.click();});
  await act(async()=>{host.querySelector<HTMLButtonElement>('button[data-grade="good"]')!.click();});
  await vi.waitFor(async()=>expect((await f.api!.getCard(cards[0].noteNo)).history).toHaveLength(1));
  await link('Open B');
  await vi.waitFor(async()=>{await settle();expect(host.textContent).toContain('Question B');});
  await link('Return A');await settle();
  expect(host.querySelector('[aria-label="Current route"]')?.textContent).toBe('?run='+a.id);
  // Attempt the same clicks if a remount incorrectly exposes A's pending item.
  await act(async()=>{host.querySelector<HTMLButtonElement>('.v7-review-dock button')?.click();});
  await act(async()=>{host.querySelector<HTMLButtonElement>('button[data-grade="good"]')?.click();});
  expect(f.save).toHaveBeenCalledTimes(1);
  expect((await f.api.getCard(cards[0].noteNo)).history).toHaveLength(1);
  await act(async()=>acknowledge());
  await vi.waitFor(async()=>{await settle();expect(host.textContent).toContain('Round saved. 1 graded; 0 skipped.');});
  const saved=await getRun(a.id);
  expect(saved?.progress).toMatchObject({graded:1,position:1,done:true});
  expect((await f.api.getCard(cards[0].noteNo)).history).toHaveLength(1);
 }finally{
  acknowledge();await act(async()=>root.unmount());host.remove();client.clear();
  f.api=null;f.settings=null;localStorage.clear();sessionStorage.clear();vi.unstubAllGlobals();
 }
});
