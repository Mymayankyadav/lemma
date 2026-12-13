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

import {minutesWithinDay,missedStudyPlan} from '../../../src/features/home/v7/SettledToday';
it('counts only minutes inside the owner civil day and clips an overnight strip block',()=>{
 const block={startsAt:'2026-12-13T20:00:00Z',endsAt:'2026-12-14T09:00:00Z',kind:'study',status:'planned'} as CalendarBlockRecord;
 expect(minutesWithinDay(block.startsAt,block.endsAt,'2026-12-14','UTC')).toBe(540);
 expect(settledStripBlock(block,'UTC','2026-12-14').left).toBe(0);
 expect(settledStripBlock(block,'UTC','2026-12-14').width).toBeCloseTo(100/14);
 expect(missedStudyPlan([block],Date.parse('2026-12-14T09:00:00Z'))).toBe(true);
 expect(missedStudyPlan([{...block,status:'cancelled'}],Date.parse('2026-12-14T09:00:00Z'))).toBe(false);
});
it('puts bills in Coming up only, bounds later deadlines and respects amount masking',()=>{
 const home={due:2,projects:[],money:{hidden:false,blurAmounts:true},life:{needsYou:{approvals:[],drive:[],research:[],reading:null,bills:[{id:'b',label:'Rent',dueOn:'2026-12-14',amountMinor:123456,version:1}],mailDeadlines:[{id:'near',title:'Near',at:'2026-12-16T12:00:00Z',scheduleDate:null},{id:'far',title:'Far',at:'2026-12-20T12:00:00Z',scheduleDate:null}]}}} as unknown as HomeSummary;
 const opts={day:'2026-12-14',zone:'UTC',now:Date.parse('2026-12-14T12:00:00Z'),hideLife:false,moneyEnabled:true,moneyLocked:true,amountsRevealed:false,readerEnabled:false,settled:true};
 expect(buildTodayNeedsYou(home,opts).map(row=>row.key)).toEqual(['review']);
 const upcoming=buildTodayNeedsYou(home,{...opts,comingUp:true});
 expect(upcoming.map(row=>row.key)).toEqual(['bill:b','mail:near']);
 expect(upcoming[0].title).toBe('Upcoming bill');
 expect(upcoming[0].detail).not.toContain('1234');
});

import {todayLayoutStatus} from '../../../src/features/home/v7/todayModel';
it('settles the screen only after settings, active focus and the review preview',()=>{
 const base={hasHome:true,hasDay:true,settingsPending:false,focusPending:false,unavailable:false};
 expect(todayLayoutStatus({...base,settingsPending:true})).toBe('loading');
 expect(todayLayoutStatus({...base,focusPending:true})).toBe('loading');
 expect(todayLayoutStatus({...base,reviewPending:true})).toBe('loading');
 expect(todayLayoutStatus({...base,reviewFailed:true})).toBe('error');
 expect(todayLayoutStatus({...base,hasDay:false,unavailable:true})).toBe('error');
 expect(todayLayoutStatus({...base,unavailable:true})).toBe('ready');
 expect(todayLayoutStatus(base)).toBe('ready');
});
