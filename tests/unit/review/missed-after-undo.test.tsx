import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter,Route,Routes} from 'react-router';
import {expect,it,vi} from 'vitest';
import {DemoAdapter,demoSeedFixture} from '../../../src/data/demo/adapter';
import type {Settings} from '../../../src/data/types';
import ReviewDone from '../../../src/features/review-done/Page';
import {useReviewSession} from '../../../src/features/review-run/store';
import {preview,scheduleConfig} from '../../../src/lib/fsrs';

const f=vi.hoisted(()=>({settings:null as Settings|null}));
vi.mock('../../../src/app/v7Kit',()=>({v7Screen:()=>null}));
vi.mock('../../../src/flags',()=>({isFlagOn:()=>false}));
vi.mock('../../../src/data/hooks',()=>({useSettings:()=>({data:f.settings})}));
vi.mock('../../../src/data',()=>({getApi:()=>({getReviewForecast:async()=>[]})}));
vi.mock('../../../src/ui/useCalm',()=>({useCalm:()=>true,isCalm:()=>true}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused.js'}));

it('retries a missed card from Results at its undo version after two Again answers',async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 const demo=new DemoAdapter({timeZone:'UTC'}),settings=await demo.getSettings();
 f.settings=settings;
 const note=await demo.createNote({projectSlug:demoSeedFixture.projects[0].slug,type:'basic',kind:'definition',front:'Question',back:'Answer'});
 const detail=await demo.getCard(note.noteNo),first=await demo.getExactReviewCard(detail.cards[0].cardId);
 expect(first).toBeTruthy();
 const session=useReviewSession.getState;
 session().initialize([{...first!,version:4}],settings,{decks:[],sessionId:null,conceptSlug:null,includeNew:true,newOnly:false});
 for(const reviewId of [1,2]){
  const card=session().current!,answeredAt=Date.now();
  const next=preview(card.state,answeredAt,scheduleConfig(settings))[1].card;
  session().committed({card,next,answeredAt,reviewId,rating:1,confidence:null,durationMs:1000});
 }
 session().undoCommitted();
 expect(session().answers).toHaveLength(1);
 const host=document.body.appendChild(document.createElement('div')),root=createRoot(host);
 try{
  await act(async()=>root.render(<MemoryRouter initialEntries={['/review/done']}><Routes>
   <Route path="/review/done" element={<ReviewDone/>}/><Route path="/review/run" element={<p>Retry round</p>}/>
  </Routes></MemoryRouter>));
  const retry=[...host.querySelectorAll('button')].find(button=>button.textContent==='Go over the 1 missed');
  expect(retry).toBeTruthy();
  await act(async()=>retry!.click());
  expect(host.textContent).toContain('Retry round');
  expect(session().current).toMatchObject({cardId:first!.cardId,version:7,state:{reps:1}});
 }finally{
  await act(async()=>root.unmount());host.remove();session().close();vi.unstubAllGlobals();
 }
});
