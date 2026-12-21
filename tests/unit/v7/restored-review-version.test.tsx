import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter,Route,Routes} from 'react-router';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import ReviewDone from '../../../src/features/review-done/Page';
import ReviewPage from '../../../src/features/review-run/Page';
import {useReviewSession} from '../../../src/features/review-run/store';
import {DemoAdapter,demoSeedFixture} from '../../../src/data/demo/adapter';
import {LiveAdapter} from '../../../src/data/live/adapter';
import type {RecordReviewInput,ReviewItem,Settings} from '../../../src/data/types';
const f=vi.hoisted(()=>({db:null as any,live:null as LiveAdapter|null,item:null as ReviewItem|null,settings:null as Settings|null,notify:vi.fn()}));
vi.mock('../../../src/app/v7Kit',()=>({v7Screen:()=>null}));
vi.mock('../../../src/flags',()=>({isFlagOn:()=>false}));
vi.mock('../../../src/data',()=>({getApi:()=>({getReviewForecast:async()=>[]})}));
vi.mock('../../../src/data/live/client',()=>({liveClient:()=>f.db}));
vi.mock('../../../src/ui/Toast',()=>({useToast:()=>f.notify}));
vi.mock('../../../src/ui/useCalm',()=>({useCalm:()=>true,isCalm:()=>true}));
vi.mock('../../../src/data/hooks',()=>({useSessions:()=>({data:[]}),useUndoReview:()=>({mutateAsync:(id:number)=>f.live!.undoReview(id)}),
 useAddComment:()=>({}),useSetNoteStatus:()=>({}),useSettings:()=>({data:f.settings}),useReviewItems:()=>({data:[f.item]}),
 useRecordReview:()=>({mutateAsync:(input:RecordReviewInput)=>f.live!.recordReview(input)})}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url',()=>({default:'/unused.js'}));
let host:HTMLElement,root:Root,version:number,reps:number,nexts:any[],accepted:number,original:any;
beforeEach(async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('fetch',()=>{throw Error('External network disabled');});
 const demo=new DemoAdapter({timeZone:'UTC'});f.settings=await demo.getSettings();
 const note=await demo.createNote({projectSlug:demoSeedFixture.projects[0].slug,type:'basic',kind:'definition',front:'What is compact?',back:'Every open cover has a finite subcover.'});
 const saved=(await demo.getCard(note.noteNo)).cards[0];f.item=await demo.getExactReviewCard(saved.cardId);f.item!.version=4;
 version=4;reps=f.item!.state.reps;nexts=[];accepted=0;
 const s=f.item!.state;original={state:s.state,due:s.due,stability:s.stability,difficulty:s.difficulty,last_review:s.lastReview,step:s.step,reps:s.reps,lapses:s.lapses};
 f.db={auth:{getUser:async()=>({data:{user:{id:'owner'}}})},rpc:async(name:string,args:any)=>{
  // Local boundary for the pinned record_review version/reps checks and +1 cards update trigger.
  if(name==='review_items')return {data:[{...f.item,version}],error:null};
  if(name==='record_review'){
   nexts.push(args.p_next);
   if(args.p_next.expected_version!==undefined&&args.p_next.expected_version!==version || args.p_next.reps!==reps+1)return {data:null,error:{message:'Card version conflict'}};
   version++;reps++;return {data:++accepted,error:null};
  }
  if(name==='undo_review'){version++;reps--;return {data:original,error:null};}
  throw Error('Unexpected RPC '+name);
 }};
 f.live=new LiveAdapter();f.item=(await f.live.getReviewItems({newOnly:true,includeNew:true,decks:[],conceptSlug:null,sessionId:null}))[0];f.notify.mockClear();
 useReviewSession.getState().initialize([f.item!],f.settings,{decks:[],newOnly:true,includeNew:true,sessionId:null,conceptSlug:null});
 host=document.body.appendChild(document.createElement('div'));root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();useReviewSession.getState().close();vi.unstubAllGlobals();});
async function press(label:string){
 const btn=[...host.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===label||b.textContent?.trim()===label);
 expect(btn,'button '+label+' in '+host.textContent).toBeTruthy();await act(async()=>btn!.click());
}
it.each(['first answer','Again second pass','Undo then answer','two Again answers','older queue','Results missed','concurrent change'])('preserves version checking for %s in a restored versioned queue',async variant=>{
 if(variant==='older queue'){
  const older={...f.item!};delete older.version;
  useReviewSession.getState().initialize([older],f.settings!,{decks:[],newOnly:true,includeNew:true,sessionId:null,conceptSlug:null});
 }
 await act(async()=>root.render(<MemoryRouter initialEntries={['/review/run']}><Routes><Route path="/review/run" element={<ReviewPage/>}/><Route path="/review/done" element={variant==='Results missed'?<ReviewDone/>:<p>Completed</p>}/></Routes></MemoryRouter>));
 await press('Show answer');await press(variant==='first answer'?'Grade Good':'Grade Again');
 expect(accepted).toBe(1);
 if(variant==='first answer')return;
 if(variant==='Results missed'){await press('Close review');await press('Go over the 1 missed');}
 if(variant==='two Again answers'){await press('Show answer');await press('Grade Again');expect(accepted).toBe(2);}
 if(variant==='Undo then answer')await press('Undo last answer');
 if(variant==='concurrent change')version++; // independent mutation must still conflict
 await press('Show answer');await press('Grade Good');
 console.log(variant,'expected versions sent',nexts.map(p=>p.expected_version),'current stored version',version,'accepted grades',accepted,'message',f.notify.mock.calls.at(-1)?.[0]);
 expect(accepted).toBe(variant==='concurrent change'?1:variant==='two Again answers'?3:2);
 if(variant==='older queue')expect(nexts.map(p=>p.expected_version)).toEqual([undefined,undefined]);
},20_000);
