import {expect,it} from 'vitest';
import {closedWords,tomorrowWords} from '../../../src/features/home/line/closeLines';

it('summarises the day with one final and, and leaves all private titles out',()=>{
  expect(closedWords({minutes:95,reviews:37,proofs:1,total:13})).toEqual({
    first:'1 h 35 of focus, 37 reviews and one proof you wrote without help.',second:'Thirteen things, one line.'});
  expect(tomorrowWords({title:'Analysis problems',startsAt:'2026-12-24T03:30:00Z'},'Asia/Kolkata'))
    .toBe('Tomorrow opens with analysis problems at 9.');
  expect(tomorrowWords(undefined,'UTC')).toBe('');
});
it('omits zeroes and counts decided things in words up to twenty',()=>{
  expect(closedWords({minutes:0,reviews:0,proofs:3,total:21})).toEqual({
    first:'Three proofs you wrote without help.',second:'21 things, one line.'});
  expect(closedWords({minutes:0,reviews:1,proofs:0,total:1})).toEqual({first:'1 review.',second:'One thing, one line.'});
  expect(closedWords({minutes:25,reviews:0,proofs:0,total:20})).toEqual({first:'25 min of focus.',second:'Twenty things, one line.'});
  expect(closedWords({minutes:0,reviews:0,proofs:0,total:0})).toEqual({first:'A quiet day.',second:'It is closed all the same.'});
});
