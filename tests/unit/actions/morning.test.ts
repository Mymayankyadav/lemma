import {expect, it} from 'vitest';
import {aimLines, briefLengthLines} from './lines';
import {morningView, readAim, readBriefLength} from '../../../src/actions/morning';

const morning = '/?view=morning';
const aim = '/?view=aim';

it('recognizes only the short and full morning choices on the morning page', () => {
  for (const words of ['shorter tomorrow','three lines','Please, three lines.','teen lines']) {
    expect(readBriefLength(words,morning)).toBe(true);
  }
  expect(readBriefLength('longer again',morning)).toBe(false);
  expect(readBriefLength('phir lamba',morning)).toBe(false);
  expect(readBriefLength('write three lines',morning)).toBeNull();
  for (const page of ['/',aim,'/?view=list','/calendar?view=morning']) {
    expect(readBriefLength('shorter tomorrow',page)).toBeNull();
  }
});

it('keeps own words in one piece on the aim page and checks the full Unicode length', () => {
  const text = 'Read a chapter, then write down the proof and the examples';
  expect(readAim(' '+text+' ',aim)).toEqual({text,valid:true});
  expect(readAim('🙂'.repeat(200),aim)?.valid).toBe(true);
  expect(readAim('🙂'.repeat(201),aim)?.valid).toBe(false);
  expect(readAim('   ',aim)).toBeNull();
  expect(readAim(text,morning)).toBeNull();
  expect(readAim(text,'/')).toBeNull();
  expect(morningView('/?source=today&view=aim')).toBe('aim');
  expect(morningView('/other?view=aim')).toBeNull();
});

it('keeps twenty local examples for each page separate from other pages', () => {
  expect(new Set(briefLengthLines).size).toBe(20);
  expect(new Set(aimLines).size).toBe(20);
  for (const line of briefLengthLines) {
    expect(readBriefLength(line,morning)).not.toBeNull();
    expect(readBriefLength(line,'/')).toBeNull();
  }
  for (const line of aimLines) {
    expect(readAim(line,aim)).toEqual({text:line,valid:true});
    expect(readAim(line,'/')).toBeNull();
  }
});

import {read} from '../../../src/actions/read';
import {mayEnter,run} from '../../../src/actions/run';
import {describePart} from '../../../src/features/search/line/readingWords';
import {known} from './lines';

const input = {zone:'Asia/Kolkata',clock:'2026-12-23T04:00:00Z',source:'typed' as const,known,page:aim};
it('keeps a clear command first and offers the complete line as an aim second', () => {
  for (const [line,action] of [['Keep the afternoon free','blockAdd'],['Aaj revision karna hai','taskAdd'],
    ['task buy fruit tomorrow','taskAdd'],['25 min','timerStart'],['40 + 10','sum'],['note a small thought','note']]) {
    const reading = read(line,input);
    expect(reading.parts.map(p=>p.action)).toEqual([action]);
    expect(reading.offers[0]).toMatchObject({action:'todayAim',values:{text:line}});
    expect(read(line,{...input,page:'/'}).offers.some(p=>p.action==='todayAim')).toBe(false);
  }
});

it('requires a complete reading, a current page and a fresh day', async () => {
  const reading = read('A quiet day',input);
  expect(describePart(reading.parts[0],input).title).toBe('For today: A quiet day');
  expect(mayEnter(reading)).toBe(true);
  expect(mayEnter(read('अ'.repeat(201),input))).toBe(false);
  expect(mayEnter(read('shorter tomorrow',{...input,page:morning}))).toBe(true);
  for (const source of ['pasted','said','shared'] as const) {
    expect(mayEnter(read('A quiet day',{...input,source}))).toBe(false);
    expect(mayEnter(read('three lines',{...input,page:morning,source}))).toBe(false);
  }
  const context = {zone:input.zone,now:()=>new Date(input.clock),getLocation:()=>'/',navigate:()=>{}};
  await expect(run(reading.parts[0],context)).rejects.toMatchObject({why:'changed'});
  await expect(run(reading.parts[0],{...context,getLocation:()=>aim,now:()=>new Date('2026-12-24')})).rejects.toMatchObject({why:'changed'});
  await expect(run(read('three lines',{...input,page:morning}).parts[0],context)).rejects.toMatchObject({why:'changed'});
});

it('recognizes good morning as the existing local open action', () => {
  const reading = read('Good morning',{...input,page:'/calendar'});
  expect(reading.parts[0]).toMatchObject({action:'open',values:{to:morning,title:'Good morning'}});
});
