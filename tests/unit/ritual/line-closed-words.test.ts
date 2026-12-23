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

import {vi} from 'vitest';
import {drawShareCard,shareCardText} from '../../../src/ui/v7/shareImage';

it('shares a 1200 by 630 line and totals, never an aim, item, amount or tomorrow’s opening',()=>{
  const card={kind:'day' as const,closed:{minutes:95,reviews:37,proofs:1,total:13,date:'2026-12-23'},
    aim:'Private lesson',title:'Secret chapter',amount:'₹275',tomorrow:'Library'};
  expect(shareCardText(card)).toEqual({eyebrow:'',headline:'Wednesday, closed.',
    figures:'1 h 35 of focus, 37 reviews and one proof you wrote without help.',footer:'',file:'lemma-day.png'});
  const context={save:vi.fn(),restore:vi.fn(),fillRect:vi.fn(),stroke:vi.fn(),beginPath:vi.fn(),arc:vi.fn(),
    fill:vi.fn(),fillText:vi.fn(),measureText:(text:string)=>({width:text.length*20})};
  vi.stubGlobal('Path2D',class {});
  try{drawShareCard(context as unknown as CanvasRenderingContext2D,card);}
  finally{vi.unstubAllGlobals();}
  expect(context.fillRect).toHaveBeenCalledWith(0,0,1200,630);
  expect(context.arc).toHaveBeenCalledTimes(13);
  expect(context.stroke).toHaveBeenCalledOnce();
  expect(context.fillText.mock.calls.map(([line])=>line).join(' ')).toBe('Wednesday, closed. '+shareCardText(card).figures);
});
