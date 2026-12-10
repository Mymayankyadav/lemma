import {describe,expect,it} from 'vitest';
import {estimateFinish} from '../../../src/ui/timeline/progress';

describe('completed plans without measured completion history',()=>{
 it.each(['2026-12-10','2026-12-05'])('does not infer lateness from a completed plan with target %s',targetDate=>{
  const now=Date.parse('2026-12-10T16:00:00Z');
  const estimate=estimateFinish({projectId:'completed-synthetic-path',done:5,total:5,targetDate,now});
  expect(estimate.finish?.getTime()).toBe(now);
  expect(estimate.source).toBe('plan');
  // A date-only target is represented internally at noon. Being after that
  // instant does not establish when the already-completed plan actually finished.
  expect(estimate.spare).toBeNull();
 });

 it('retains the future target buffer for a path that is already complete',()=>{
  const now=Date.parse('2026-12-10T16:00:00Z');
  const estimate=estimateFinish({projectId:'completed-synthetic-path',done:5,total:5,targetDate:'2026-12-20',now});
  expect(estimate.finish?.getTime()).toBe(now);
  expect(estimate.spare).toBe(9);
 });
});
