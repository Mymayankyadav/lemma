import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter,Route,Routes} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import ReviewRoundV7 from '../../../src/features/review-run/v7/ReviewRoundV7';
import ReviewPage from '../../../src/features/review-run/Page';
import {useReviewSession} from '../../../src/features/review-run/store';
import ReviewRunV6 from '../../../src/features/review-run/v6/ReviewRunV6';
import {DemoAdapter,demoSeedFixture} from '../../../src/data/demo/adapter';
import type {RecordReviewInput,ReviewItem,Settings} from '../../../src/data/types';
import {preview,scheduleConfig} from '../../../src/lib/fsrs';
const f=vi.hoisted(()=>({
 id:'00000000-0000-4000-8000-000000000020',owner:'00000000-0000-4000-8000-000000000012',
 api:null as DemoAdapter|null,card:null as ReviewItem|null,settings:null as Settings|null,
 failOnce:false,inputs:[] as RecordReviewInput[],mode:'demo',queries:{invalidateQueries:()=>Promise.resolve()},
}));
vi.mock('../../../src/ui/useCalm',()=>({useCalm:()=>true,isCalm:()=>true}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused.js'}));
vi.mock('../../../src/data',()=>({getApi:()=>f.api}));
vi.mock('../../../src/data/StudyUiRelease',()=>({useStudyUi:()=>true}));
vi.mock('../../../src/data/authBoundary',()=>({authOwner:()=>f.owner,authGeneration:()=>1,onAccountChange:()=>()=>{}}));
vi.mock('../../../src/data/mode',()=>({getMode:()=>f.mode}));
async function submit(input:RecordReviewInput){
 f.inputs.push(structuredClone(input));
 if(f.failOnce){f.failOnce=false;throw Error('Synthetic receipt unavailable');}
 return f.api!.recordReview(input);
}
function run(done=false){return {id:f.id,status:done?'exhausted':'running',position:done?1:0,version:done?2:1,startedAt:'2026-12-01T10:00:00Z',endedAt:null,scopeLabel:'Answer timing',
 items:[{id:'00000000-0000-4000-8000-000000000022',cardId:f.card!.cardId,position:0,expectedCardVersion:1,state:done?'graded':'pending',reviewId:done?10:null}],progress:{position:done?1:0,total:1,graded:done?1:0,skipped:0,remaining:done?0:1,done}};}
vi.mock('../../../src/features/review-run/v6/adapter',()=>({getRun:async()=>run(),lastGraded:()=>null,cardVersion:async()=>1,advanceGrade:async()=>run(true)}));
vi.mock('../../../src/features/review-run/v7/gradeIntent',async load=>({...await load<typeof import('../../../src/features/review-run/v7/gradeIntent')>(),
 confirmGrade:async(input:RecordReviewInput)=>{await submit(input);return {run:run(true),applied:true};}}));
vi.mock('@tanstack/react-query',async load=>({...await load<typeof import('@tanstack/react-query')>(),useQuery:()=>({data:f.card}),useQueryClient:()=>f.queries}));
vi.mock('../../../src/data/hooks',()=>({useSessions:()=>({data:[]}),useUndoReview:()=>({}),useAddComment:()=>({}),useSetNoteStatus:()=>({}),useHome:()=>({data:{projects:[]}}),useSettings:()=>({data:f.settings}),
 useReviewItems:()=>({data:[f.card]}),useRecordReview:()=>({mutateAsync:submit})}));
const shown=Date.parse('2026-12-08T12:00:00Z');
let host:HTMLElement,root:Root;
beforeEach(async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('fetch',()=>{throw Error('External network disabled in clock fixture');});
 vi.useFakeTimers({toFake:['Date'],now:shown}); localStorage.clear();sessionStorage.clear();
 f.inputs=[];f.failOnce=false;f.api=new DemoAdapter({now:()=>Date.now(),timeZone:'UTC'});f.settings=await f.api.getSettings();f.mode='demo';
 const created=await f.api.createNote({projectSlug:demoSeedFixture.projects[0].slug,type:'basic',kind:'definition',front:'What is a module?',back:'An abelian group with compatible scalar multiplication.'});
 const first=(await f.api.getCard(created.noteNo)).cards[0];
 f.card=await f.api.getExactReviewCard(first.cardId);expect(f.card?.state.state).toBe(0);
 host=document.body.appendChild(document.createElement('div'));root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();useReviewSession.getState().close();vi.useRealTimers();vi.unstubAllGlobals();});
it.each([['current',0],['current',7],['atomic',7],['rollback',7],['restored',7],['atomic retry',7],['ordinary retry',7]] as const)('%s computes a new-card Again step from answer time with %i minutes thinking',async(layout,minutes)=>{
 if(layout==='restored')useReviewSession.getState().initialize([f.card!],f.settings!,{decks:[],sessionId:null,conceptSlug:null,includeNew:true,newOnly:true});
 if(layout.startsWith('atomic'))f.mode='live';
 await act(async()=>root.render(<MemoryRouter initialEntries={[layout==='restored'?'/review/run':'/review/run?run='+f.id]}><Routes>
  <Route path="/review/run" element={layout==='restored'?<ReviewPage/>:layout==='rollback'?<ReviewRunV6/>:<ReviewRoundV7/>}/><Route path="/review/done" element={<p>Results</p>}/></Routes></MemoryRouter>));
 const reveal=layout==='rollback'||layout==='restored'?[...host.querySelectorAll('button')].find(b=>b.textContent?.trim()==='Show answer'):host.querySelector<HTMLButtonElement>('.v7-review-dock button');
 expect(reveal,'reveal: '+host.textContent).toBeTruthy();
 await act(async()=>reveal!.click());
 const rated=shown+minutes*60_000;vi.setSystemTime(rated);
 const again=layout==='rollback'||layout==='restored'?host.querySelector<HTMLButtonElement>('[aria-label="Grade answer"] button'):host.querySelector<HTMLButtonElement>('button[data-grade="again"]');
 f.failOnce=layout.endsWith('retry');
 expect(again,'grade: '+host.textContent).toBeTruthy();await act(async()=>again!.click());
 if(layout.endsWith('retry')){
  vi.setSystemTime(rated+5*60_000);
  const retry=[...host.querySelectorAll('button')].find(b=>/^Retry (grade confirmation|saving answer)/i.test(b.textContent??''));
  expect(retry,'retry controls: '+host.textContent).toBeTruthy();
  await act(async()=>retry!.click());
  expect(f.inputs).toHaveLength(2);
  expect(f.inputs[1].next).toEqual(f.inputs[0].next);
 }
 const saved=await f.api!.getCard(f.card!.noteNo);const state=saved.cards.find(c=>c.cardId===f.card!.cardId)!.state;
 const expected=preview(f.card!.state,rated,scheduleConfig(f.settings!))[1].card;
 console.log(layout,'elapsed minutes',minutes,'saved',state.lastReview,state.due,'expected',expected.lastReview,expected.due,'receipt time',saved.history[0]?.reviewedAt);
 expect(saved.history[0]?.reviewedAt).toBe(new Date(Date.now()).toISOString());
 expect(state.lastReview).toBe(expected.lastReview);expect(state.due).toBe(expected.due);
});
