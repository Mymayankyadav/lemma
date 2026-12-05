import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,expect,it,vi} from 'vitest';
import * as data from '../../../src/data';
import {DemoAdapter,demoSeedFixture} from '../../../src/data/demo/adapter';
import {advanceGrade,getRun,readAdmittedCard,startExactCard,startRun,undoLast} from '../../../src/features/review-run/v6/adapter';
import ReviewRunV6 from '../../../src/features/review-run/v6/ReviewRunV6';
import ReviewRoundV7 from '../../../src/features/review-run/v7/ReviewRoundV7';
import {openStudyTarget} from '../../../src/features/review-run/v7/scopedRound';
import {preview,scheduleConfig} from '../../../src/lib/fsrs';

afterEach(()=>{vi.restoreAllMocks();sessionStorage.clear();});

async function renderSavedRound(runId:string,Runner=ReviewRoundV7){
 Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
 vi.spyOn(window,'scrollTo').mockImplementation(()=>{});
 const host=document.body.appendChild(document.createElement('div')),root=createRoot(host);
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 const button=(label:string)=>[...host.querySelectorAll('button')].find(b=>b.textContent?.includes(label));
 async function waitForAction(...labels:string[]){
  for(let i=0;i<150&&!labels.some(button);i++)await act(async()=>{await new Promise(resolve=>setTimeout(resolve,20));});
  expect(labels.some(button),host.textContent??labels.join(', ')).toBe(true);
 }
 await act(async()=>root.render(<MemoryRouter initialEntries={['/review/run?run='+runId]}>
  <QueryClientProvider client={client}><Runner/></QueryClientProvider>
 </MemoryRouter>));
 return {button,waitForAction,async close(){await act(async()=>root.unmount());host.remove();client.clear();}};
}

it.each(['graded elsewhere','rescheduled','quota spent elsewhere'])(
 'restores a saved demo round when its current card was %s',async change=>{
  sessionStorage.setItem('lemma.demo','1');
  const fixture=structuredClone(demoSeedFixture);
  fixture.reviews=[];
  fixture.settings.reviewsPerDay=1;
  const api=new DemoAdapter({fixture});
  vi.spyOn(data,'getApi').mockReturnValue(api);
  const filter={decks:[],sessionId:null,conceptSlug:null,includeNew:true,newOnly:false};
  const queue=await api.getReviewItems(filter);
  expect(queue).toHaveLength(1);
  const [admitted]=queue;
  const input={selectedDeckIds:[],filters:{},cardBudget:1,minuteBudget:1,schedulerVersion:'fsrs-v6',settingsVersion:1};
  const run=await startRun(input,queue);
  if(change==='rescheduled'){
   await api.rescheduleCard(admitted.noteNo,admitted.ord,new Date(Date.now()+7*86400000).toISOString());
  }else{
   const admittedPath=`project:${admitted.projectSlug}` as const;
   const key=change==='graded elsewhere'?admittedPath:
    (await api.getDeckTree('selection')).find(node=>node.key!==admittedPath)!.key;
   const selected=await api.getReviewItems({...filter,decks:[key]});
   expect(selected).toHaveLength(1);
   const [graded]=selected;
   expect(graded.cardId===admitted.cardId).toBe(change==='graded elsewhere');
   const second=await startRun({...input,selectedDeckIds:[key]},selected);
   const next=preview(graded.state,Date.now(),scheduleConfig(await api.getSettings()))[4].card;
   const {reviewId}=await api.recordReview({cardId:graded.cardId,rating:4,confidence:null,durationMs:100,next});
   await advanceGrade(second,second.items[0].id,reviewId);
  }
  expect((await api.getReviewItems(filter)).some(card=>card.cardId===admitted.cardId)).toBe(false);
  const savedState=(await api.getExactReviewCard(admitted.cardId))!.state;
  const {button,waitForAction,close}=await renderSavedRound(run.id);
  try{
   await waitForAction('Show answer','Skip stale card');
   if(change==='quota spent elsewhere'){
    expect(button('Show answer')).toBeDefined();
    await act(async()=>button('Show answer')!.click());
    await act(async()=>button('Easy')!.click());
    await waitForAction('See results');
    const finished=(await getRun(run.id))!;
    expect(finished.progress.graded).toBe(1);
    const restored=await undoLast(finished);
    expect(restored.items[0].expectedCardVersion).toBe((await api.getExactReviewCard(admitted.cardId))!.version??1);
   }else{
    expect(button('Show answer')).toBeUndefined();
    await act(async()=>button('Skip stale card')!.click());
    await waitForAction('See results');
    expect((await getRun(run.id))?.progress).toMatchObject({graded:0,skipped:1});
    await expect(api.recordReview({cardId:admitted.cardId,expectedVersion:run.items[0].expectedCardVersion,
     rating:4,confidence:null,durationMs:100,next:savedState})).rejects.toThrow('Card changed');
   }
   expect((await api.getExactReviewCard(admitted.cardId))?.state).toEqual(savedState);
  }finally{await close();}
 });

it.each(['unchanged','edited after reload'])('checks the scheduling revision of a persisted demo round when the seed is %s',async change=>{
 sessionStorage.setItem('lemma.demo','1');
 const clock=Date.now();
 const reopen=()=>new DemoAdapter({now:()=>clock,timeZone:'UTC',authoredCardStorage:sessionStorage});
 const first=reopen();
 const filter={decks:[],sessionId:null,conceptSlug:null,includeNew:true,newOnly:false};
 const [seed]=await first.getReviewItems(filter);
 const config=scheduleConfig(await first.getSettings());
 if(change==='unchanged'){
  const next=preview(seed.state,clock,config)[3].card;
  const {reviewId}=await first.recordReview({cardId:seed.cardId,expectedVersion:seed.version,
   rating:3,confidence:null,durationMs:100,next});
  await first.undoReview(reviewId);
 }else{
  await first.rescheduleCard(seed.noteNo,seed.ord,'2000-01-01T00:00:00.000Z');
 }
 const admitted=(await first.getExactReviewCard(seed.cardId,true))!;
 const {id}=await startRun({selectedDeckIds:[],filters:{},cardBudget:1,minuteBudget:1,
  schedulerVersion:'fsrs-v6',settingsVersion:1},[admitted]);
 const fresh=reopen(),saved=(await getRun(id))!;
 const future=new Date(clock+7*86400000).toISOString();
 if(change==='edited after reload')await fresh.rescheduleCard(seed.noteNo,seed.ord,future);
 const current=(await fresh.getExactReviewCard(seed.cardId))!;
 const grade=fresh.recordReview({cardId:seed.cardId,expectedVersion:saved.items[0].expectedCardVersion,
  rating:3,confidence:null,durationMs:100,next:preview(current.state,clock,config)[3].card});
 if(change==='unchanged'){
  expect(current.state).toEqual(admitted.state);
  await expect(grade).resolves.toHaveProperty('reviewId');
 }else{
  await expect(grade).rejects.toThrow('Card changed');
  expect((await fresh.getExactReviewCard(seed.cardId))?.state.due).toBe(future);
 }
});

it('keeps an exact round stale when reload restores the seed card’s future schedule',async()=>{
 sessionStorage.setItem('lemma.demo','1');
 const clock=Date.now();
 const open=()=>new DemoAdapter({now:()=>clock,timeZone:'UTC',authoredCardStorage:sessionStorage});
 const first=open(),api=vi.spyOn(data,'getApi').mockReturnValue(first);
 const future=(await first.getExactReviewCard('card-7-1'))!;
 expect(Date.parse(future.state.due)).toBeGreaterThan(clock+86400000);
 await first.rescheduleCard(future.noteNo,future.ord,'2000-01-01T00:00:00.000Z');
 const run=await startExactCard(future.cardId);
 const fresh=open();api.mockReturnValue(fresh);
 expect((await fresh.getExactReviewCard(future.cardId))?.state.due).toBe(future.state.due);
 expect(await readAdmittedCard((await getRun(run.id))!,future.cardId)).toBeNull();
});

it.each([true,false])('skips a reset card whose mature seed returns on reload (displaced=%s)',async displaced=>{
 sessionStorage.setItem('lemma.demo','1');
 const clock=Date.now(),fixture=structuredClone(demoSeedFixture);
 fixture.notes=fixture.notes.slice(0,2);
 fixture.reviews=[];
 fixture.settings.reviewsPerDay=1;
 const [seed,competitor]=fixture.notes;
 competitor.cards[0].state.due=new Date(clock+7*86400000).toISOString();
 const open=()=>new DemoAdapter({fixture,now:()=>clock,timeZone:'UTC',scheduleVersionStorage:sessionStorage});
 const first=open();
 await first.resetCard(seed.note.noteNo,seed.cards[0].ord);
 const path='project:real-analysis' as const;
 const filter={decks:[path],sessionId:null,conceptSlug:null,includeNew:true,newOnly:false};
 const [card]=await first.getReviewItems(filter);
 expect(card).toMatchObject({cardId:seed.cards[0].id,state:{state:0,reps:0}});
 const run=await startRun({selectedDeckIds:[path],filters:{},cardBudget:1,minuteBudget:1,
  schedulerVersion:'fsrs-v6',settingsVersion:1},[card]);
 const fresh=open();
 vi.spyOn(data,'getApi').mockReturnValue(fresh);
 if(displaced)await fresh.rescheduleCard(competitor.note.noteNo,competitor.cards[0].ord,'2000-01-01T00:00:00Z');
 expect((await fresh.getReviewItems(filter)).map(c=>c.cardId)).toEqual([displaced?competitor.cards[0].id:card.cardId]);
 const restored=await fresh.getExactReviewCard(card.cardId);
 expect(restored!.state).toMatchObject({state:2,reps:seed.cards[0].state.reps});
 const {button,waitForAction,close}=await renderSavedRound(run.id);
 try{
  await waitForAction('Show answer','Skip stale card');
  expect(button('Show answer')).toBeUndefined();
  await act(async()=>button('Skip stale card')!.click());
  await waitForAction('See results');
  expect((await getRun(run.id))?.progress).toMatchObject({graded:0,skipped:1});
  await expect(fresh.recordReview({cardId:card.cardId,expectedVersion:card.version,
   rating:3,confidence:null,durationMs:100,next:restored!.state})).rejects.toThrow('Card changed');
  expect(await fresh.getExactReviewCard(card.cardId)).toEqual(restored);
 }finally{await close();}
});

it('restores an unchanged seed displaced from its selected path a week later',async()=>{
 sessionStorage.setItem('lemma.demo','1');
 const fixture=structuredClone(demoSeedFixture);
 fixture.notes=fixture.notes.slice(0,2);
 fixture.reviews=[];
 fixture.settings.reviewsPerDay=1;
 let clock=Date.now();
 const open=()=>new DemoAdapter({fixture,now:()=>clock,timeZone:'UTC',scheduleVersionStorage:sessionStorage});
 const first=open();
 const path='project:real-analysis' as const;
 const filter={decks:[path],sessionId:null,conceptSlug:null,includeNew:true,newOnly:false};
 const [admitted]=await first.getReviewItems(filter);
 const run=await startRun({selectedDeckIds:[path],filters:{},cardBudget:1,minuteBudget:1,
  schedulerVersion:'fsrs-v6',settingsVersion:1},[admitted]);
 clock=Date.parse(run.startedAt)+7*86400000;
 const fresh=open(),other=fixture.notes[1];
 vi.spyOn(data,'getApi').mockReturnValue(fresh);
 await fresh.rescheduleCard(other.note.noteNo,other.cards[0].ord,'2000-01-01T00:00:00Z');
 expect((await fresh.getReviewItems(filter)).map(card=>card.cardId)).toEqual([other.cards[0].id]);
 const current=(await fresh.getExactReviewCard(admitted.cardId,true))!;
 expect(Date.parse(current.state.lastReview!)).toBeGreaterThan(Date.parse(run.startedAt));
 expect(current.version).toBe(run.items[0].expectedCardVersion);
 expect(await readAdmittedCard((await getRun(run.id))!,admitted.cardId)).toEqual(current);
});

it.each(['v7 deck','v6 deck','exact card','path target'])(
 'preserves a later grade when reopening a legacy authored card (%s)',async entry=>{
 sessionStorage.setItem('lemma.demo','1');
 let clock=Date.now();
 const open=()=>new DemoAdapter({now:()=>clock,timeZone:'UTC',authoredCardStorage:sessionStorage});
 const first=open();
 const api=vi.spyOn(data,'getApi').mockReturnValue(first);
 const path=await first.createProjectDraft({title:'Legacy study cards'});
 const {noteNo}=await first.createNote({projectSlug:path.slug,front:'Legacy card',back:'Answer',
  type:'basic',kind:'other'});
 const [{cardId}]=(await first.getCard(noteNo)).cards;
 const admitted=(await first.getExactReviewCard(cardId,true))!;
 let run;
 if(entry==='exact card')run=await startExactCard(cardId);
 else if(entry==='path target')run=await openStudyTarget({kind:'path',id:path.id});
 else run=await startRun({selectedDeckIds:['project:'+path.slug],filters:{},cardBudget:1,minuteBudget:1,
  schedulerVersion:'fsrs-v6',settingsVersion:1},[admitted]);
 if(!run)throw Error('Expected an admitted card');
 clock=Date.parse(run.startedAt.slice(0,10)+'T12:00:00Z')+86400000;
 const next=preview(admitted.state,clock,scheduleConfig(await first.getSettings()))[1].card;
 await first.recordReview({cardId,rating:1,confidence:null,durationMs:100,next});
 const storageKey='lemma.demo.authored-cards.v1';
 const legacy=JSON.parse(sessionStorage.getItem(storageKey)!);
 delete legacy.notes[0].cards[0].version;
 delete legacy.notes[0].cards[0].undoableReviewId;
 sessionStorage.setItem(storageKey,JSON.stringify(legacy));
 sessionStorage.removeItem('lemma.demo.schedule-versions.'+legacy.seed);
 clock=Date.parse(next.due)+60_000;
 const fresh=open();api.mockReturnValue(fresh);
 const queue=await fresh.getReviewItems({decks:[`project:${path.slug}`],sessionId:null,conceptSlug:null,includeNew:true,newOnly:false});
 expect(queue.map(card=>card.cardId)).toEqual([cardId]);
 expect((await fresh.getExactReviewCard(cardId,true))?.version).toBe(1);
 expect(await readAdmittedCard((await getRun(run.id))!,cardId)).toBeNull();
 const before=await fresh.getCard(noteNo);
 const {button,waitForAction,close}=await renderSavedRound(run.id,entry==='v6 deck'?ReviewRunV6:ReviewRoundV7);
 try{
  await waitForAction('Show answer','Skip stale card');
  expect(button('Show answer')).toBeUndefined();
  await act(async()=>button('Skip stale card')!.click());
  await waitForAction('See results');
  expect((await getRun(run.id))?.progress).toMatchObject({graded:0,skipped:1});
  expect(await fresh.getCard(noteNo)).toEqual(before);
 }finally{await close();}
});
