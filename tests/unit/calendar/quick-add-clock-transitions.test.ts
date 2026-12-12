import {describe,expect,it} from 'vitest';
import {quickStart} from '../../../src/features/calendar/v7/quickAddModel';
import {resolveBlockTime,zonedInput} from '../../../src/features/calendar/block-sheet/blockTime';

describe('quick-add real clock boundaries',()=>{
 it.each([
  ['2026-11-01','America/New_York','2026-11-01T05:50:00.000Z','2026-11-01T06:00:00.000Z'],
  ['2026-11-01','America/New_York','2026-11-01T06:05:00.000Z','2026-11-01T06:30:00.000Z'],
  ['2026-03-08','America/New_York','2026-03-08T06:45:00.000Z','2026-03-08T07:00:00.000Z'],
  ['2026-11-01','Asia/Kathmandu','2026-11-01T00:10:00.000Z','2026-11-01T00:15:00.000Z'],
  ['2026-04-05','Australia/Lord_Howe','2026-04-04T14:50:00.000Z','2026-04-04T15:00:00.000Z'],
 ])('%s in %s starts strictly after %s', (day,zone,now,expected)=>{
  const actual=quickStart(day,zone,null,new Date(now));
  expect(actual).toBe(expected);
  expect(Date.parse(actual)).toBeGreaterThan(Date.parse(now));
 });
 it('retains a tapped later occurrence, including precision, until the field changes',()=>{
  const instant='2026-11-01T06:30:12.345Z',zone='America/New_York';
  const selected=quickStart('2026-11-01',zone,instant,new Date('2026-11-01T04:00:00Z'));
  expect(selected).toBe(instant);
  expect(resolveBlockTime(zonedInput(selected,zone),zone,selected)).toBe(instant);
  expect(resolveBlockTime('2026-11-01T02:15',zone,selected)).toBe('2026-11-01T07:15:00.000Z');
  expect(resolveBlockTime('2026-03-08T02:15',zone,selected)).toBeNull();
 });
});
