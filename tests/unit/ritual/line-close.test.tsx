import {expect,it,vi} from 'vitest';
import {decision,closingRows,firstTomorrow,onList,sameEntry,settleInOrder,visibleClosing} from '../../../src/features/home/line/closeLines';
import {looseEnds} from '../../../src/features/ritual/v7/closeModel';
import type {ShoppingItem} from '../../../src/data/money/contract';
import type {TaskRecord} from '../../../src/data/tasks/contract';
import type {CalendarBlockRecord} from '../../../src/data/study/contract';
import type {ParkedThought} from '../../../src/data/parked-thoughts';

const day='2026-12-23',zone='UTC';
const task:TaskRecord={id:'t',title:'Read',body:'',priority:'normal',due:{kind:'date',date:day},status:'backlog',
  estimateMinutes:25,position:0,completedAt:null,createdAt:day,updatedAt:day,version:1};
const thought:ParkedThought={id:'h',text:'Buy milk',status:'open',studyEntryId:null,destinationKind:null,
  destinationId:null,resolvedAt:null,createdAt:day,updatedAt:day,version:1};
const block:CalendarBlockRecord={id:'b',title:'Read chapter 2',version:1,kind:'study',status:'planned',timeZone:zone,
  startsAt:day+'T09:00:00Z',endsAt:day+'T09:25:00Z'};
const milk:ShoppingItem={id:'m',title:'Milk',supplyId:null,status:'needed',version:1,quantity:'1',neededOn:'2026-12-25'};
const ends=looseEnds({date:day,zone,blocks:[block],tasks:[task],thoughts:[thought]});
const rows=closingRows(ends,[task],[milk],zone);

it('compares whole words and excludes a completed task, a bought item and the row itself',()=>{
  expect(sameEntry('milk','Buy MILK')).toBe(true);
  expect(sameEntry('milk','milk tea')).toBe(false);
  expect(sameEntry('the milk','milkshake')).toBe(false);
  expect(sameEntry('get milk tea','buy the tea and milk')).toBe(true);
  const parked=rows[0].end;
  expect(onList(parked,[],[milk],zone)).toBe('It’s on Friday’s list already');
  expect(onList(parked,[],[{...milk,neededOn:null}],zone)).toBe('It’s on your list already');
  expect(onList(parked,[{...task,title:'Milk',status:'completed'}],[{...milk,status:'bought'}],zone)).toBeUndefined();
  expect(onList(rows[1].end,[task],[],zone)).toBeUndefined();
});
it('offers answers by kind and selects Drop only for a duplicate thought',()=>{
  expect(rows.map(r=>r.end.kind)).toEqual(['thought','task','block']);
  expect(rows.map(r=>r.choice)).toEqual(['drop','tomorrow','tomorrow']);
  expect(rows.map(r=>r.choices)).toEqual([
    ['tomorrow','task','drop'],['tomorrow','undated','drop'],['tomorrow','task','drop']]);
  const eleven=Array.from({length:11},(_,i)=>({...rows[0],key:String(i)}));
  expect(visibleClosing(eleven,false).visible).toHaveLength(5);
  expect(visibleClosing(eleven,false).more).toBe(6);
  expect(visibleClosing(eleven,true).visible).toHaveLength(11);
  expect(visibleClosing(eleven.slice(0,6),false).more).toBe(0);
});
it('does no work while choosing and retries only unconfirmed rows in order',async()=>{
  const save=vi.fn().mockResolvedValue(undefined);
  save.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('Conflict'));
  const visible=visibleClosing(rows,true);
  expect(save).not.toHaveBeenCalled();
  const result=await settleInOrder(visible.visible,save);
  expect(result.failed?.key).toBe('task:t');
  expect(result.remaining.map(row=>row.key)).toEqual(['task:t','block:b']);
  expect((await settleInOrder(result.remaining,save)).remaining).toHaveLength(0);
  expect(save.mock.calls.map(([row])=>row.key)).toEqual(['thought:h','task:t','task:t','block:b']);
});
it('opens with the earliest planned study block, then a suggestion or no plan',()=>{
  expect(firstTomorrow([{...block,kind:'busy'},block],{title:'Suggest'})).toEqual({
    title:block.title,startsAt:block.startsAt,minutes:25});
  expect(firstTomorrow([{...block,status:'cancelled'}],{title:'Suggest'})).toEqual({title:'Suggest',suggested:true});
  expect(firstTomorrow([])).toBeUndefined();
});

it('describes all nine answers without a write, including a cancelled task and undated task conversions',()=>{
  const choices=rows.flatMap(row=>row.choices.map(choice=>decision({...row,choice},day,zone)));
  expect(choices).toMatchObject([
    {kind:'thought',task:{title:'Buy milk',due:{kind:'date',date:'2026-12-24'}}},
    {kind:'thought',task:{title:'Buy milk',due:{kind:'none'}}},
    {kind:'thought'},
    {kind:'task',patch:{due:{kind:'date',date:'2026-12-24'}}},
    {kind:'task',patch:{due:{kind:'none'}}},
    {kind:'task',patch:{status:'cancelled'}},
    {kind:'block',patch:{startsAt:'2026-12-24T09:00:00.000Z',endsAt:'2026-12-24T09:25:00.000Z'}},
    {kind:'block',task:{title:block.title,due:{kind:'none'}},patch:{status:'cancelled'}},
    {kind:'block',patch:{status:'cancelled'}},
  ]);
  expect(choices[2]).not.toHaveProperty('task');
  expect(choices[8]).toHaveProperty('task',undefined);
});
