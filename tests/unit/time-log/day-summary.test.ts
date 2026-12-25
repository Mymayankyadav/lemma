import {describe,expect,it} from 'vitest';
import type {StudyEntryRecord} from '../../../src/data/study/contract';
import {entriesForDay} from '../../../src/features/time-log/day-summary';

function entry(id:string,start:string,end:string):StudyEntryRecord{
 return {id,intent:id,status:'saved',source:'timer',reflection:null,rating:null,version:1,
  createdAt:start,updatedAt:end,savedAt:end,voidedAt:null,
  intervals:[{id:id+'-focus',kind:'focus',start,end}]};
}
describe('owner-day time log summaries',()=>{
 it('shows each part of a cross-week session while editing the original complete record',()=>{
  const saved=entry('boundary','2026-10-04T23:40:00.000Z','2026-10-05T00:20:00.000Z');
  const sunday=entriesForDay([saved],'2026-10-04','UTC'),monday=entriesForDay([saved],'2026-10-05','UTC');
  expect([sunday.minutes,monday.minutes]).toEqual([20,20]);
  expect(monday.rows[0].entry).toBe(saved);
  expect(monday.rows[0].start).toBe('2026-10-05T00:00:00.000Z');
  expect(saved.intervals[0].start).toBe('2026-10-04T23:40:00.000Z');
 });
 it('unions overlapping entries after each entry’s own exclusions and global breaks',()=>{
  const first=entry('first','2026-10-19T09:00:00.000Z','2026-10-19T10:00:00.000Z');
  first.excludedIntervals=[{from:'2026-10-19T09:20:00.000Z',to:'2026-10-19T09:40:00.000Z',reason:'Fixture exclusion'}];
  const second=entry('second','2026-10-19T09:30:00.000Z','2026-10-19T10:30:00.000Z');
  second.intervals.push({id:'break',kind:'break',start:'2026-10-19T09:40:00.000Z',end:'2026-10-19T09:50:00.000Z'});
  const summary=entriesForDay([first,second],'2026-10-19','UTC');
  expect(summary.minutes).toBe(70);
  expect(summary.rows.map(row=>row.minutes)).toEqual([40,50]);
 });
 it('clips to the actual 25-hour owner day during a fold',()=>{
  const saved=entry('fold','2026-11-01T03:30:00.000Z','2026-11-02T05:30:00.000Z');
  const summary=entriesForDay([saved],'2026-11-01','America/New_York');
  expect(summary.minutes).toBe(25*60);
  expect([summary.rows[0].start,summary.rows[0].end]).toEqual(['2026-11-01T04:00:00.000Z','2026-11-02T05:00:00.000Z']);
 });
 it('keeps voided records restorable without charging their historical time to totals',()=>{
  const saved=entry('voided','2026-10-19T09:00:00.000Z','2026-10-19T10:00:00.000Z');
  saved.status='discarded';saved.voidedAt='2026-10-20T12:00:00.000Z';
  const summary=entriesForDay([saved],'2026-10-19','UTC');
  expect(summary.minutes).toBe(0);
  expect(summary.rows[0].minutes).toBe(60);
  expect(summary.rows[0].entry).toBe(saved);
 });
});
