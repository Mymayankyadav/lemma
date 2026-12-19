import {describe,it,expect} from 'vitest';
import type {TaskRecord} from '../../../src/data/tasks/contract';
import type {CalendarDues} from '../../../src/features/calendar/deadlines/DueDayItems';
import {detailGroups,defaultDetailFilters,detailFilterChanged} from '../../../src/features/tasks/v7/detailModel';
import {overdueSummary} from '../../../src/features/calendar/v7/overdue';

const now=new Date('2026-12-14T10:00:00+05:30'),zone='Asia/Kolkata';
const times={version:1,createdAt:now.toISOString(),updatedAt:now.toISOString()};
const task=(id:string,patch:Partial<TaskRecord>={}):TaskRecord=>({id,title:id,body:'',status:'backlog',due:{kind:'date',date:'2026-12-13'},estimateMinutes:25,position:1,priority:'normal',completedAt:null,...times,...patch});
const dues:CalendarDues={
 deadlines:[{id:'d',title:'Deadline',kind:'exam',due:{kind:'date',date:'2026-12-12'},origin:'owner',remainingMinutes:40,estimateSource:'owner',status:'open',...times}],
 topics:[{id:'p',title:'Practice',subjectId:null,conceptId:null,checkpointId:null,nextDueDate:'2026-12-11',cadence:{kind:'fixed_days',days:7},lastPracticedAt:null,archivedAt:null,...times}]
};
describe('OS-F10E task detail',()=>{
 it('counts every overdue source once, including Doing and passed instants, excluding closed tasks',()=>{
  const tasks=[task('open'),task('doing',{status:'in_progress',due:{kind:'instant',at:'2026-12-14T03:00:00Z'}}),task('done',{status:'completed'}),task('today',{due:{kind:'date',date:'2026-12-14'}}),task('none',{due:{kind:'none'}})];
  const groups=detailGroups(tasks,dues,defaultDetailFilters,now,zone);
  expect(groups.map(g=>g.key)).toEqual(['overdue','today','none']);
  expect(groups[0].items.map(i=>i.key)).toEqual(['practice:p','deadline:d','task:open','task:doing']);
  expect(groups[0].items.length).toBe(overdueSummary({tasks,dues},zone,now).total);
  expect(groups.flatMap(g=>g.items).some(i=>i.key==='task:done')).toBe(false);
 });
 it('applies status, source, sorting and text/path predicates without mutating defaults',()=>{
  const tasks=[task('low',{priority:'low',position:1}),task('high',{priority:'high',position:2}),task('done',{status:'completed'})];
  const filter={...defaultDetailFilters,show:['Tasks'] as const,sort:'Priority' as const};
  const selected={...filter,show:[...filter.show]};
  expect(detailGroups(tasks,dues,selected,now,zone)[0].items.map(i=>i.key)).toEqual(['task:high','task:low']);
  expect(detailGroups(tasks,dues,{...selected,sort:'My order'},now,zone,i=>i.value.title==='low')[0].items.map(i=>i.key)).toEqual(['task:low']);
  expect(detailGroups(tasks,dues,{...selected,status:['Done']},now,zone).flatMap(g=>g.items).map(i=>i.key)).toEqual(['task:done']);
  expect(detailFilterChanged(selected)).toBe(true);
  expect(detailFilterChanged(defaultDetailFilters)).toBe(false);
 });
});
