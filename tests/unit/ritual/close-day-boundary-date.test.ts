import {expect,it} from 'vitest';
import {civilPlanDate} from '../../../src/data/day-plans/model';
import type {StudyEntryRecord} from '../../../src/data/study/contract';
import {dayBounds} from '../../../src/lib/effort';
import {savedDayFocus} from '../../../src/features/ritual/model';

it('keeps the empty initial render safe for the last supported civil date',()=>{
 const date=civilPlanDate('9999-12-31');
 expect(savedDayFocus([],date,'UTC')).toEqual({total:0,byEntry:new Map()});
});

it('clips saved focus at the next midnight when its year has more than four digits',()=>{
 const date=civilPlanDate('9999-12-31');
 const start='9999-12-31T23:30:00.000Z',end='+010000-01-01T00:30:00.000Z';
 const entry:StudyEntryRecord={id:'last-day',intent:'Saved focus',source:'timer',status:'saved',
  reflection:null,rating:null,version:1,createdAt:start,updatedAt:end,savedAt:end,
  intervals:[{id:'last-span',kind:'focus',start,end}]};
 expect(dayBounds(date,'UTC')).toEqual({start:'9999-12-31T00:00:00.000Z',end:'+010000-01-01T00:00:00.000Z'});
 const {total,byEntry}=savedDayFocus([entry],date,'UTC');
 expect(total).toBe(30);
 expect(byEntry.get(entry.id)).toBe(30);
});
