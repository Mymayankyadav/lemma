import {describe,expect,it} from 'vitest';
import {queryFailed,queryWaiting,studyStatus} from '../../../src/features/cards/v7/studyStatus';
import {hasScheduledReviews,reviewDataVersion,memoryStats} from '../../../src/features/review/v7/reviewModel';
import type {ReviewItem,InsightAggregate} from '../../../src/data/types';

describe('OS-F10 Study status',()=>{
 const derive=(q:{data?:unknown;isPending?:boolean;isError?:boolean},empty:boolean)=>studyStatus({pending:queryWaiting(q),failed:queryFailed(q),empty});
 it('never calls a pending read empty, even when the default rows are empty',()=>{
  expect(derive({isPending:true},true)).toBe('loading');
  expect(derive({data:[]},true)).toBe('empty');
  expect(derive({data:[1]},false)).toBe('ready');
  expect(derive({isError:true},true)).toBe('error');
 });
 it('keeps successful data during background refresh and refresh errors',()=>{
  expect(derive({data:[],isPending:true},true)).toBe('empty');
  expect(derive({data:[1],isError:true},false)).toBe('ready');
  expect(derive({data:[],isError:true},true)).toBe('empty');
 });
 it('changes the forecast version for a changed card, not an identical read',()=>{
  const card={cardId:'c1',version:1,state:{state:2,due:'2026-11-15',lastReview:null}} as ReviewItem;
  const version=(cards:ReviewItem[])=>reviewDataVersion([],undefined,cards,[],[]);
  expect(version([card])).toEqual(version([structuredClone(card)]));
  expect(version([card])).not.toEqual(version([{...card,version:2}]));
 });
 it('distinguishes an empty forecast, including fourteen zero buckets, from scheduled reviews',()=>{
  expect(hasScheduledReviews([])).toBe(false);
  const days=Array.from({length:14},(_,i)=>({day:'2026-11-'+String(i+1).padStart(2,'0'),due:0,paths:[]}));
  expect(hasScheduledReviews(days)).toBe(false);
  expect(hasScheduledReviews([{...days[0],due:1}])).toBe(true);
 });
});

it('uses the live aggregate rather than mistaking omitted raw history for zero reviews',()=>{
 const aggregate={reviews:4,right:3} as InsightAggregate;
 expect(memoryStats([],aggregate)).toEqual({reviews:4,recallPct:75,typicalSeconds:null});
 expect(memoryStats([],{...aggregate,reviews:0,right:0}).reviews).toBe(0);
});
