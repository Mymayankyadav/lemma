import {afterEach,expect,it} from 'vitest';
import {DemoAdapter} from '../../../src/data/demo/adapter';
import type {QueueFilter,Rating} from '../../../src/data/types';
import {useReviewSession} from '../../../src/features/review-run/store';
import {preview,scheduleConfig} from '../../../src/lib/fsrs';

const filter:QueueFilter={decks:[],sessionId:null,conceptSlug:null,includeNew:true,newOnly:false};
const session=useReviewSession.getState;
afterEach(()=>session().close());

it.each(['Again','Undo','edit before retry','edit before Undo'])('preserves demo card versions across %s',async action=>{
 const api=new DemoAdapter();
 const settings=await api.getSettings();
 const [first]=await api.getReviewItems(filter);
 await api.rescheduleCard(first.noteNo,first.ord,'2000-01-01T00:00:00Z');
 const selected=(await api.getReviewItems(filter)).find(card=>card.cardId===first.cardId)!;
 session().initialize([selected],settings,filter);

 async function grade(rating:Rating){
  const card=session().current!;
  expect(card.cardId).toBe(first.cardId);
  const next=preview(card.state,Date.now(),scheduleConfig(settings))[rating].card;
  const input={cardId:card.cardId,expectedVersion:card.version,rating,confidence:null,durationMs:100,next};
  const {reviewId}=await api.recordReview(input);
  session().committed({...input,card,reviewId,answeredAt:Date.now()});
  return reviewId;
 }
 const reviewId=await grade(1);
 if(action==='Undo'){
  await api.undoReview(reviewId);
  session().undoCommitted();
 }else if(action.startsWith('edit')){
  const future=new Date(Date.now()+7*86400000).toISOString();
  await api.rescheduleCard(first.noteNo,first.ord,future);
  if(action==='edit before Undo')await expect(api.undoReview(reviewId)).rejects.toThrow('Card changed');
  else await expect(grade(3)).rejects.toThrow('Card changed');
  expect((await api.getExactReviewCard(first.cardId))?.state.due).toBe(future);
  return;
 }
 await grade(3);
 expect(session().current).toBeNull();
 expect(session().answers.at(-1)?.rating).toBe(3);
});
