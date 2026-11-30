import type {DataMode} from './mode';

/** Today and Calendar join these reads before their first complete schedule. */
export function warmCalendarData(mode:DataMode,includeDayPlan:boolean){
 const demo=mode==='demo';
 const modules=[
  demo?import('./deadlines/demo'):import('./deadlines/live'),
  demo?import('./practice-topics/demo'):import('./practice-topics/live'),
  demo?import('./tasks/demo'):import('./tasks/live'),
 ];
 const plan=includeDayPlan?(demo?import('./day-plans/demo'):import('./day-plans/live')):undefined;
 void Promise.all([...modules,plan]).catch(()=>undefined);
}
