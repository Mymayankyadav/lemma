import {describe,expect,it} from 'vitest';
import {settledDayWindow,settledNextBlock,settledStripBlock} from '../../../src/features/home/v7/SettledToday';
import {todayNeedsYouLimit,buildTodayNeedsYou} from '../../../src/features/home/v7/todayNeedsYouModel';
import type {CalendarBlockRecord} from '../../../src/data/study/contract';
import type {HomeSummary} from '../../../src/data/types';

describe('OS-F10F settled Today',()=>{
 it('uses the fixed 08–22 strip, clips blocks to the range and selects the next planned block',()=>{
  const block=(id:string,start:string,end:string,status='planned')=>({id,startsAt:'2026-12-14T'+start+'Z',endsAt:'2026-12-14T'+end+'Z',status}) as CalendarBlockRecord;
  const early=block('early','07:00:00','09:00:00'),next=block('next','10:00:00','10:50:00'),cancelled=block('cancelled','09:30:00','09:45:00','cancelled');
  expect(settledDayWindow).toEqual([480,1320]);
  expect(settledStripBlock(early,'UTC').left).toBe(0);
  expect(settledStripBlock(early,'UTC').width).toBeCloseTo(100/14);
  expect(settledNextBlock([next,cancelled,early],Date.parse('2026-12-14T09:00:00Z'))?.id).toBe('next');
 });
 it('limits Needs you to three and leaves the current review and later mail out',()=>{
  expect(todayNeedsYouLimit).toBe(3);
  const home={due:23,projects:[],life:{rows:[],needsYou:{approvals:[],drive:[],bills:[],research:[],reading:null,mailDeadlines:[
   {id:'today',title:'Today',at:'2026-12-14T14:00:00Z',scheduleDate:null},
   {id:'later',title:'Later',at:'2026-12-16T14:00:00Z',scheduleDate:null},
  ]}}} as unknown as HomeSummary;
  const opts={day:'2026-12-14',zone:'UTC',now:Date.parse('2026-12-14T12:00:00Z'),hideLife:false,moneyEnabled:false,moneyLocked:false,amountsRevealed:false,readerEnabled:false};
  expect(buildTodayNeedsYou(home,{...opts,settled:true,reviewInNow:true}).map(row=>row.key)).toEqual(['mail:today']);
  expect(buildTodayNeedsYou(home,{...opts,comingUp:true,reviewInNow:true}).map(row=>row.key)).toEqual(['mail:later']);
  expect(buildTodayNeedsYou(home,opts).map(row=>row.key)).toEqual(['mail:today','mail:later','review']);
 });
});

import {settledNowKind} from '../../../src/features/home/v7/nextStepModel';
it('selects Now by priority before any agenda result',()=>{
 const all={active:true,block:true,exam:true,due:23,checkpoint:true,localMinute:720,logged:0,closed:false};
 expect(settledNowKind(all)).toBe('session');
 expect(settledNowKind({...all,active:false})).toBe('block');
 expect(settledNowKind({...all,active:false,block:false})).toBe('exam');
 const rest={...all,active:false,block:false,exam:false};
 expect(settledNowKind(rest)).toBe('review');
 expect(settledNowKind({...rest,due:0})).toBe('checkpoint');
 expect(settledNowKind({...rest,due:0,checkpoint:false})).toBe('plan');
 expect(settledNowKind({...rest,due:0,localMinute:1320,logged:50})).toBe('wrap');
});

import {scopedLemmaKinds} from '../../../src/features/search/lemmaProvider';
import {parseSearchIntent} from '../../../src/features/search/intent';
it('search scopes restrict local document kinds without bypassing money privacy',()=>{
 expect(scopedLemmaKinds('study')).toContain('card');
 expect(scopedLemmaKinds('study')).not.toContain('mail');
 expect(scopedLemmaKinds('life')).toContain('mail');
 expect(scopedLemmaKinds('life')).not.toContain('card');
 expect(parseSearchIntent('@study cards').scope).toBe('study');
 expect(parseSearchIntent('@life my account balance').privateMoney).toBe(true);
});
