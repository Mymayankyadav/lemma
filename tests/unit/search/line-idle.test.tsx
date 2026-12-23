import {renderToStaticMarkup} from 'react-dom/server';
import {expect,it,vi} from 'vitest';
import {Idle} from '../../../src/features/search/line/Idle';
import {carryOn,type IdleFacts} from '../../../src/features/search/line/rows';
import {examples} from '../../../src/actions/examples';
import {read,CONFIDENT} from '../../../src/actions/read';
import {known} from '../actions/lines';

const facts:IdleFacts = {timer:{id:'timer',title:'Diagonalization',detail:'21 min left',icon:'clock'},
  step:{id:'step',title:'Compactness',detail:'Step 2 of 3',icon:'layers'},
  due:14,minutes:6,unfinished:3,book:{id:'book',title:'The winding number',detail:'4 min left',icon:'book'}};
const base = {page:'/',clock:'2026-12-23T04:11:00Z',zone:'Asia/Kolkata',source:'typed',known} as const;
const empty:IdleFacts={due:0,unfinished:0};
it('puts a running timer before due cards and unfinished words, adding a book only when pulled',() => {
  expect(carryOn(facts).map(item => item.title)).toEqual(['Diagonalization','Review 14 cards','Three lines you left unfinished']);
  expect(carryOn({...facts,timer:undefined},true).map(item => item.id)).toEqual(['step','review','book','left']);
  for (const [rows,id] of [[{timer:facts.timer},'timer'],[{step:facts.step},'step'],[{due:1},'review'],[{book:facts.book},'book'],[{unfinished:1},'left']] as const) {
    expect(carryOn({...empty,...rows},true).map(item => item.id)).toEqual([id]);
  }
  expect(carryOn({...empty,unfinished:1})[0].title).toBe('A line you left unfinished');
  expect(carryOn(empty)).toEqual([]);
});
it('omits carry on entirely for an empty device and never suggests a private entry',() => {
  const markup=renderToStaticMarkup(<Idle facts={empty} suggestions={[]} pulled={false} pick={vi.fn()} write={vi.fn()} all={vi.fn()}/>);
  expect(markup).toContain('Lines that work here');
  expect(markup).not.toMatch(/Carry on|Money|Private/);
  expect(examples({...base,known:{...known,money:{enabled:true,locked:true}}})).not.toContain('chai 40 cash');
});
it('uses available study names and locally understood examples for each place',() => {
  expect(examples(base).slice(0,3)).toEqual(['chai 40 cash','25 min on compactness','how much did I study?']);
  expect(examples({...base,known:{...known,paths:[]}})[1]).toBe('25 min');
  for (const page of ['/','/study','/life','/calendar','/tasks']) {
    const input={...base,page},values=examples(input);
    expect(values.length).toBeGreaterThanOrEqual(3);
    for (const line of values) {
      const r=read(line,input);
      if (r.kind==='find' && !r.parts.length) expect(['how much did I study?','kettle under 1500']).toContain(line);
      else {
        expect(r.parts[0]?.sure).toBeGreaterThanOrEqual(CONFIDENT);
        expect(r.parts[0]?.asks).toEqual([]);
        expect(r.parts[0]?.choices).toEqual([]);
      }
    }
  }
});
