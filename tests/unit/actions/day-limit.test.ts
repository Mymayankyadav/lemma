import {describe,expect,it} from 'vitest';
import {readTodayLimit} from '../../../src/actions/dayLimit';

const morning={clock:'2026-12-23T04:11:00Z',zone:'Asia/Kolkata'};
describe('a time limit for today',()=>{
  it.each([
    ['I only have two hours',120],['I have 45 minutes today',45],['2 hours is all',120],
    ['I only have half an hour',30],['I have an hour and a half today',90],
    ['I only have 30 min.',30],['until 6',499],['until 11:10 am',89],
    ['I have 24 hours',1440],['Take today off',0],['Please take today off!',0],
  ] as const)('reads the complete request %s',(line,n)=>expect(readTodayLimit(line,morning)).toBe(n));
  it.each(['25 min','I have 0 minutes','I only have 25 hours','until 8 am','until 25:90',
    'take tomorrow off','take today off and today only','do not take today off','I have 2 hours of homework',
    'I have 2 hours tomorrow','take today off?','I have forgotten the time'])('does not guess from %s',line=>{
      expect(readTodayLimit(line,morning)).toBeNull();
    });
  it('uses the owner’s wall clock for a same-day limit and never rolls it into tomorrow',()=>{
    expect(readTodayLimit('until 6 pm',{...morning,zone:'UTC'})).toBe(829);
    expect(readTodayLimit('until 6 pm',{...morning,clock:'2026-12-23T15:00:00Z'})).toBeNull();
  });
});
