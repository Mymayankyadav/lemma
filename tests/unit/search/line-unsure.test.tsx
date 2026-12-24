import {describe,expect,it} from 'vitest';
import {chooseOne,preview,readForBar,whichOne,type PreviewInput} from '../../../src/features/search/line/readingWords';
import {known} from '../actions/lines';

describe('owner choices for ambiguous lines',()=>{
  it.each([2,4,9])('names up to four of %s existing blocks and changes nothing before a choice',count=>{
    const blocks=Array.from({length:count},(_,index)=>({...known.blocks![0],id:'candidate-'+index,title:'Seminar '+index}));
    const input:PreviewInput={page:'/',clock:'2026-12-23T04:11:00Z',zone:'Asia/Kolkata',source:'typed',known:{blocks}};
    const reading=readForBar('move it to 9',input);
    const part=reading.parts[0];
    expect(part.action).toBe('blockMove');
    expect(preview(reading,input)).toMatchObject({canEnter:false,enter:'choose'});
    const ask=whichOne(reading,part,input);
    expect(ask.title).toBe('“Move it to 9”. Which one?');
    expect(ask.choices).toHaveLength(Math.min(4,count));
    expect(ask.neither).toBe(count===2?'Neither, keep it as a note':'None of them, keep it as a note');
    const picked=chooseOne(reading,part,ask.choices[1]);
    expect(picked.parts[0]).toMatchObject({choices:[],values:{block:ask.choices[1].value}});
    expect(part.choices).toHaveLength(count);
    expect(chooseOne(reading,part,{...ask.choices[1],value:blocks[0].id})).toBe(reading);
  });
});

describe('values that depend on the selected item',()=>{
  const evening={id:'a',title:'The seminar',startsAt:'2026-12-23T14:30:00Z',endsAt:'2026-12-23T15:30:00Z',version:1};
  const morning={id:'b',title:'Analysis problems',startsAt:'2026-12-24T04:20:00Z',endsAt:'2026-12-24T05:20:00Z',version:1};
  const input:PreviewInput={page:'/',clock:'2026-12-23T04:11:00Z',zone:'Asia/Kolkata',source:'typed',known:{blocks:[evening,morning]}};
  it('resolves the bare hour against the selected block, including its local day',()=>{
    const reading=readForBar('move it to 9',input),part=reading.parts[0];
    const options=whichOne(reading,part,input).choices;
    const tonight=options.find(choice=>choice.value===evening)!;
    const tomorrow=options.find(choice=>choice.value===morning)!;
    expect(tonight.detail).toBe('Tonight at 8:00');
    expect(tomorrow.detail).toBe('Tomorrow at 9:50');
    expect(chooseOne(reading,part,tonight).parts[0].values).toMatchObject({block:evening,date:'2026-12-23',time:'21:00'});
    expect(chooseOne(reading,part,tomorrow).parts[0].values).toMatchObject({block:morning,date:'2026-12-24',time:'09:00'});
    const changed={...tomorrow,timing:{date:'2030-01-01',time:'08:30'}};
    expect(chooseOne(reading,part,changed).parts[0].values).toMatchObject({block:morning,date:'2026-12-24',time:'09:00'});
  });
  it('keeps an explicit day while using the selected task’s own due date for a missing day',()=>{
    const tasks=[{id:'1',version:1,title:'Work',due:'2026-12-27'},{id:'2',version:2,title:'Proof',due:'2026-12-30'}];
    for (const day of ['', ' tomorrow']) {
      const reading=readForBar('move it to 9'+day,{...input,known:{tasks}}),part=reading.parts[0];
      const selected=part.choices.find(choice=>choice.value===tasks[1])!;
      expect(chooseOne(reading,part,selected).parts[0].values).toMatchObject({task:tasks[1],date:day?'2026-12-24':'2026-12-30'});
    }
  });
  it('opens the chosen checkpoint instead of retaining another checkpoint’s route',()=>{
    const reading=readForBar('open compact',{...input,known}),part=reading.parts[0];
    const selected=part.choices.find(choice=>choice.label==='Compact maps')!;
    expect(chooseOne(reading,part,selected).parts[0].values).toMatchObject({
      path:{step:{code:'c2'}},title:'Compact maps',to:'/p/topology/cp/c2',
    });
  });
  it('moves a relative time to the end of the chosen event',()=>{
    const blocks=[{...evening,title:'Seminar one'},{...morning,title:'Seminar two'}];
    const reading=readForBar('seminar ke baad call home',{...input,known:{blocks}}),part=reading.parts[0];
    const selected=part.choices.find(choice=>choice.value===blocks[1])!;
    const resolved=chooseOne(reading,part,selected).parts[0];
    expect(resolved.values).toMatchObject({date:'2026-12-24',time:'10:50'});
    expect(resolved.values).not.toHaveProperty('block');
  });
});
