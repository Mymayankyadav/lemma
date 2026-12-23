import {describe,expect,it} from 'vitest';
import {freeWindows,findFreeTime,type PlannerAvailability} from '../../../src/features/planner/model';

const date='2026-12-24';
const at=(time:string)=>date+'T'+time+':00.000Z';
const input:PlannerAvailability={from:date,through:date,timeZone:'UTC',
 blocks:[{id:'lecture',kind:'busy',status:'planned',startsAt:at('08:00'),endsAt:at('09:40')}],
 savedEntries:[{id:'read',status:'saved',intervals:[
  {kind:'focus',start:at('13:00'),end:at('13:30')},
  {kind:'break',start:at('13:30'),end:at('13:50')},
 ]}],
};

describe('calendar and bar planner availability',()=>{
 it('gives complete free windows, preserving gaps around planned and studied time',()=>{
  expect(freeWindows(input)).toEqual([
   {start:at('09:50'),end:at('12:50')},{start:at('13:40'),end:at('22:00')},
  ]);
  expect(findFreeTime(input,25)).toMatchObject({status:'available',placement:{
   date,start:at('09:50'),end:at('10:15'),minutes:25,
  }});
  // A large free piece is not permission to exceed the consecutive limit.
  expect(findFreeTime(input,180)).toEqual({status:'full'});
 });
 it('uses the first available day in the range, and only suggests future time',()=>{
  const occupied={...input,blocks:[{...input.blocks![0],endsAt:at('22:00')}]};
  expect(freeWindows(occupied)).toEqual([]);
  expect(findFreeTime({...occupied,through:'2026-12-30'},25)).toMatchObject({
   status:'available',placement:{date:'2026-12-25'},
  });
  const week=Array.from({length:7},(_,index)=>({...occupied.blocks[0],id:String(index),
   startsAt:at('08:00').replace('-24T','-'+(24+index)+'T'),endsAt:at('22:00').replace('-24T','-'+(24+index)+'T')}));
  expect(findFreeTime({...input,through:'2026-12-30',blocks:week},25)).toEqual({status:'full'});
  expect(freeWindows({...input,now:at('21:09')})).toEqual([{start:at('21:10'),end:at('22:00')}]);
 });
 it('never treats unknown availability as free or as a full week',()=>{
  for(const state of [null,{...input,planning:null},{...input,dayWindows:{[date]:null}}]){
   expect(freeWindows(state)).toBeNull();
   expect(findFreeTime(state,25)).toEqual({status:'unknown'});
  }
 });
 it.each([['2026-03-08',3],['2026-11-01',5]] as const)('keeps absolute DST bounds on %s',(day,hours)=>{
  const [window]=freeWindows({from:day,through:day,timeZone:'America/New_York',
   planning:{window_start:'00:00',window_end:'04:00'}})!;
  expect(Date.parse(window.end)-Date.parse(window.start)).toBe(hours*3_600_000);
 });
});
