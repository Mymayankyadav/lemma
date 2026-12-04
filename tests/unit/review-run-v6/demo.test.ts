import {beforeEach,describe,expect,it} from 'vitest';
import type {ReviewItem} from '../../../src/data/types';
import {demoStart,demoRead,demoResume,demoGrade,demoSkip,
 demoPause,demoUnpause} from '../../../src/features/review-run/v6/demo';

const settings={selectedDeckIds:['project:proof'],filters:{includeNew:true},
 cardBudget:3,minuteBudget:3,schedulerVersion:'fsrs-v6',settingsVersion:1};
const cards=Array.from({length:3},(_,i)=>({cardId:'demo-card-'+i} as ReviewItem));
beforeEach(()=>sessionStorage.clear());

describe('N83 v6 demo durable review-run lifecycle',()=>{
 it('persists position, grade and skipped receipts without replaying across reads',()=>{
  const run=demoStart(settings,cards);
  expect(demoResume()?.id).toBe(run.id);
  const graded=demoGrade(run.id,run.version,run.items[0].id,51);
  expect(graded.progress).toEqual({position:1,total:3,
   graded:1,skipped:0,remaining:2,done:false});
  expect(demoRead(run.id)?.items[0]).toMatchObject({state:'graded',reviewId:51});
  expect(()=>demoGrade(run.id,run.version,run.items[0].id,52)).toThrow(/version conflict/);
  const paused=demoPause(graded.id,graded.version);
  expect(demoResume()?.status).toBe('paused');
  const resumed=demoUnpause(paused.id,paused.version);
  const stale=demoSkip(resumed.id,resumed.version,run.items[1].id,'Card version changed');
  expect(stale.progress).toMatchObject({position:2,graded:1,skipped:1,remaining:1});
  const final=demoGrade(stale.id,stale.version,run.items[2].id,53);
  expect(final.progress).toEqual({position:3,total:3,
   graded:2,skipped:1,remaining:0,done:true});
  expect(final.status).toBe('exhausted');
  expect(demoResume()).toBeNull();
  expect(demoRead(run.id)?.items.map(x=>x.state)).toEqual(['graded','stale','graded']);
 });
 it('rejects advancing twice, invalid receipts and wrong run state',()=>{
  const run=demoStart(settings,cards);
  expect(()=>demoGrade(run.id,run.version,run.items[0].id,0)).toThrow(/receipt/);
  expect(()=>demoSkip(run.id,run.version,run.items[0].id,'')).toThrow(/reason/);
  expect(()=>demoGrade(run.id,run.version,run.items[1].id,12)).toThrow(/already advanced/);
  const paused=demoPause(run.id,run.version);
  expect(()=>demoGrade(paused.id,paused.version,paused.items[0].id,12)).toThrow(/not active/);
  expect(()=>demoUnpause(run.id,run.version)).toThrow(/version conflict/);
 });
 it('starts an exhausted run honestly for an empty selection',()=>{
  const run=demoStart(settings,[]);
  expect(run).toMatchObject({status:'exhausted',
   progress:{position:0,total:0,graded:0,skipped:0,remaining:0,done:true}});
  expect(demoRead(run.id)).toEqual(run);
 });
 it('restores the selected deck and treats empty text filters as their default',()=>{
  const run=demoStart({...settings,filters:{sessionId:'',conceptSlug:''}},cards);
  expect(demoRead(run.id)?.queueFilter).toEqual({
   decks:['project:proof'],sessionId:null,conceptSlug:null,includeNew:true,newOnly:false,
  });
 });
});

describe('N189 exact-card durable review',()=>{
 it('starts the requested card rather than an earlier card, survives reload and records one grade',()=>{
  const target=cards[2].cardId,run=demoStart({...settings,selectedDeckIds:[],filters:{cardId:target},
   cardBudget:1,minuteBudget:1},cards);
  expect(demoRead(run.id)?.targetCardId).toBe(target);
  expect(demoResume()?.items.map(item=>item.cardId)).toEqual([target]);
  const item=run.items[0],graded=demoGrade(run.id,run.version,item.id,19);
  expect(graded.progress).toMatchObject({done:true,total:1,graded:1});
  expect(demoRead(run.id)?.items[0]).toMatchObject({cardId:target,reviewId:19});
  expect(()=>demoGrade(run.id,run.version,item.id,20)).toThrow(/version conflict/);
 });
 it('still snapshots just its target with larger positive budgets and refuses contradictory filters',()=>{
  const target=cards[1].cardId,input={...settings,selectedDeckIds:[],filters:{cardId:target}};
  expect(demoStart(input,cards).items.map(item=>item.cardId)).toEqual([target]);
  for(const filters of [{newOnly:true},{includeNew:false},{sessionId:'s'},{conceptSlug:'c'}]){
   expect(()=>demoStart({...input,filters:{cardId:target,...filters}},cards)).toThrow('unavailable');
  }
 });
 it('does not persist an unrelated or empty run when the requested card is missing',()=>{
  expect(()=>demoStart({...settings,selectedDeckIds:[],filters:{cardId:'missing'},cardBudget:1,minuteBudget:1},cards))
   .toThrow('Requested review card is unavailable');
  expect(demoResume()).toBeNull();
 });
});
