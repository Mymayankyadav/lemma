import {describe,expect,it} from 'vitest';
import type {TranscribedSourcePage} from '../../../src/data/types';
import {sourceTex} from '../../../src/features/project/transcriptionExport';

const sample=(body:string):TranscribedSourcePage=>({
 sourceId:'local',page:1,label:'1',body,transcribedBy:'claude',confidence:'high',
});
describe('transcription TeX export of Markdown currency',()=>{
 it('keeps two escaped currency amounts in prose rather than starting math',()=>{
  const text='A pen costs \\$5 and a notebook costs \\$7.';
  expect(sourceTex('Exercise',[sample(text)])).toContain(text);
 });
 it('leaves a literal dollar inside genuine math intact beside prose currency',()=>{
  const text='Costs \\$2, with $x+\\$5$ and another \\$6 item.';
  expect(sourceTex('Exercise',[sample(text)])).toContain(text);
 });
 it('preserves a Markdown heading with currency, real display math and a plain title',()=>{
  const tex=sourceTex('Path \\$',[sample('# Under \\$50 and above \\$10\n\n$$a+b$$')]);
  expect(tex).toContain('\\section*{Under \\$50 and above \\$10}');
  expect(tex).toContain('$$a+b$$');
  expect(tex).toContain('\\title{Path \\textbackslash{}\\$}');
 });
});
