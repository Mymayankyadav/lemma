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
