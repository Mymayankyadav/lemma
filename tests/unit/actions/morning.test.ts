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
