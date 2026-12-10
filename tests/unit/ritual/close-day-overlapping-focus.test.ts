import {expect,it} from 'vitest';
import type {StudyEntryRecord} from '../../../src/data/study/contract';
import {savedDayFocus} from '../../../src/features/ritual/model';

function session(id:string,start:string,end:string):StudyEntryRecord{
 return {id,intent:id,source:'timer',status:'saved',reflection:null,rating:null,
  version:1,createdAt:start,updatedAt:end,savedAt:end,
  intervals:[{id,kind:'focus',start,end}]};
}

it('unions overlapping saved focus while each session keeps its own effective duration',()=>{
 const overnight=session('overnight','2026-11-18T23:30:00Z','2026-11-19T00:30:00Z');
 overnight.excludedIntervals=[{from:'2026-11-19T00:05:00Z',to:'2026-11-19T00:15:00Z',reason:'interruption'}];
 const overlapping=session('overlapping','2026-11-19T00:20:00Z','2026-11-19T00:40:00Z');
 const {total,byEntry}=savedDayFocus([overnight,overlapping],'2026-11-19','UTC');
 expect(byEntry.get(overnight.id)).toBe(20);
 expect(byEntry.get(overlapping.id)).toBe(20);
 expect(total).toBe(30);
});
