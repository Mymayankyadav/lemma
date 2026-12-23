import {expect,it} from 'vitest';
import type {Waiting} from '../../../src/data/outbox';
import {dayThings,type DayFacts,type Thing} from '../../../src/features/home/line/dayThings';
import {tickIntent,waitingTicks} from '../../../src/features/home/line/waitingTicks';

const now=Date.parse('2026-12-23T18:32Z');
const item:Thing={key:'task:1',kind:'task',id:'1',title:'Read',due:'2026-12-23',state:'open',version:4,tick:true,open:'/tasks'};
const block:Thing={...item,kind:'block',key:'block:1',title:'Class'};
const task:Waiting={kind:'task',owner:'one',operationId:'one-op',id:'1',done:true,expectedVersion:4,queuedAt:now,status:'queued'};
const other:Waiting={...task,owner:'two',id:'2',operationId:'two-op'};

it('projects a persisted tick into one owner’s count, drawing and list without mutating the saved copy',()=>{
  const {items,count}=waitingTicks('one',[item,block],[task,other]);
  expect(count).toBe(1);
  const projection=dayThings({items,now,zone:'UTC'} as DayFacts);
  expect(projection.done).toBe(1);
  expect(projection.total).toBe(2);
  expect(projection.things.find(row=>row.key===item.key)?.state).toBe('done');
  expect(items[1]).toBe(block);
  expect(item.doneAt).toBeUndefined();
  expect(waitingTicks(null,[item],[task]).count).toBe(0);
  expect(waitingTicks('two',[item],[task]).items[0]).toBe(item);
});

it('does not replace a newer saved result and distinguishes matching values from conflicts',()=>{
  const conflict:Waiting={...task,status:'conflict',reason:'Changed'};
  const fresh={...item,version:5};
  const stale=waitingTicks('one',[fresh],[conflict]);
  expect(stale.items[0]).toBe(fresh);
  expect(stale.review.has(item.key)).toBe(true);
  expect(stale.matched.size).toBe(0);
  const agreed=waitingTicks('one',[{...fresh,doneAt:new Date(now).toISOString()}],[conflict]);
  expect(agreed.review.size).toBe(0);
  expect([...agreed.matched]).toEqual([task.operationId]);
  expect(agreed.count).toBe(0);
  expect(waitingTicks('one',[{...item,version:3}],[task]).items[0].doneAt).toBeUndefined();
});

it('removes a pending intent on undo, never guesses a new version or captures a non-task action',()=>{
  expect(tickIntent('one',item,[other],'id')).toEqual({kind:'queue',command:{owner:'one',operationId:'id',
    kind:'task',id:'1',expectedVersion:4,done:true}});
  expect(tickIntent('one',item,[task],'id')).toEqual({kind:'unchanged'});
  expect(tickIntent('one',{...item,state:'done'},[task],'id')).toEqual({kind:'discard',operationId:task.operationId});
  expect(tickIntent('one',{...item,version:5},[task],'id')).toEqual({kind:'review'});
  expect(tickIntent('one',{...block,tutor:true},[],'id')).toEqual({kind:'unavailable'});
  expect(tickIntent('one',{...item,kind:'bill'},[],'id')).toEqual({kind:'unavailable'});
  expect(tickIntent(null,item,[],'id')).toEqual({kind:'unavailable'});
});
