import {expect,it} from 'vitest';
import type {LineWaiting} from '../../../src/data/outbox';
import {waitingTask} from '../../../src/features/home/line/waitingConflict';

const now=Date.parse('2026-12-23T07:00:00Z');
const known={id:'t',version:2,title:'Class'};
function move(date='2026-12-23',time:string|null='08:00'):LineWaiting{
  return {owner:'one',operationId:'op',kind:'line',at:now,zone:'UTC',page:'/',text:'move class',
    part:{action:'taskMove',values:{task:known,date,time},start:0,end:10,sure:1,assumed:[],asks:[],choices:[],marks:[]}};
}
const changed={...known,version:3,status:'backlog' as const,
  due:{kind:'instant' as const,at:'2026-12-23T08:30:00Z'}};

it('preserves distinct offline and remote clocks without silently rebasing the original operation',()=>{
  const job=move();
  const choice=waitingTask('one',job,changed,now);
  expect(choice).toMatchObject({kind:'choose',expectedVersion:3,conflict:{field:'clock',key:'task:t',there:changed.due.at}});
  if(choice.kind!=='choose')throw Error('No choice');
  expect(Date.parse(choice.conflict.here)).toBe(now+3600000);
  expect(job).toEqual(move());
  expect(waitingTask('one',move('2026-12-23','08:30'),changed,now)).toEqual({kind:'matched'});
  expect(waitingTask('one',move('2026-12-24',null),changed,now)).toMatchObject({
    kind:'choose',conflict:{field:'due',here:'tomorrow',there:'today at 8:30'},
  });
});

it('permits only the matching owner, record and revision to replay, and refuses a daylight-saving gap',()=>{
  expect(waitingTask('two',move(),changed,now)).toEqual({kind:'unavailable'});
  expect(waitingTask('one',move(),null,now)).toEqual({kind:'review'});
  expect(waitingTask('one',move(),{...changed,id:'other'},now)).toEqual({kind:'review'});
  expect(waitingTask('one',move(),{...changed,version:2},now)).toEqual({kind:'replay'});
  expect(waitingTask('one',{...move('2026-03-08','02:30'),zone:'America/New_York'},changed,now)).toEqual({kind:'review'});
});

it('recognizes an already completed task without offering to overwrite another owner’s work',()=>{
  const job=move();
  const complete:LineWaiting={...job,part:{...job.part,action:'taskDone',values:{task:known}}};
  expect(waitingTask('one',complete,changed,now)).toEqual({kind:'review'});
  expect(waitingTask('one',complete,{...changed,status:'completed'},now)).toEqual({kind:'matched'});
});
