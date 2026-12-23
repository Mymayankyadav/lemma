import {expect,it,vi} from 'vitest';
import {actions} from '../../../src/actions';
import {read} from '../../../src/actions/read';
import {mayEnter,run} from '../../../src/actions/run';
import {parseSearchAnswer} from '../../../src/features/search/answers';
import {copyNumber} from '../../../src/features/search/line/Sum';
import {lines} from './lines';

const input={page:'/',clock:'2026-12-23T04:11:00Z',zone:'Asia/Kolkata',source:'typed',known:{}} as const;
const context={getLocation:()=>input.page,navigate:vi.fn(),zone:input.zone,now:()=>new Date(input.clock),online:false};

it('registers only existing local answers and leaves copying to a user command',async()=>{
  expect(actions.sum).toMatchObject({class:'runs',area:'search',offline:'works',leaves:'nothing',undo:'none'});
  for(const line of lines.sum) {
    const answer=parseSearchAnswer(line,new Date('2026-12-23T12:00:00'));
    expect(answer).not.toBeNull();
    const reading=read(line,input);
    expect(reading).toMatchObject({kind:'answer',answer,parts:[{action:'sum',values:{query:line,answer}}]});
    expect(mayEnter(reading)).toBe(true);
    expect(mayEnter({...reading,source:'pasted'})).toBe(false);
    const result=await run(reading.parts[0],context);
    expect(result).toMatchObject({title:answer!.title,undo:null});
  }
  expect(context.navigate).not.toHaveBeenCalled();
  expect(copyNumber(read('5 km in miles',input).answer!)).toBe('3.11');
});

it('rejects invalid arithmetic and checks an old civil-day result again before using it',async()=>{
  for (const line of ['1 / 0','10,00 + 2','days until 31 February','3 kg in km']) {
    expect(read(line,input).answer).toBeUndefined();
  }
  const part=read('days until 12 jan',input).parts[0];
  await expect(run(part,{...context,now:()=>new Date('2026-12-23T19:00:00Z')})).rejects.toMatchObject({why:'changed'});
});
