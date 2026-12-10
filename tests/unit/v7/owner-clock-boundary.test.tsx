import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import type {TaskRecord} from '../../../src/data/tasks/contract';
import {useOverdueClock,useOwnerDay} from '../../../src/features/calendar/useOwnerDay';
import {isOverdue} from '../../../src/features/tasks/v7/tasksModel';

let host:HTMLElement,root:Root;
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.useFakeTimers();
 host=document.body.appendChild(document.createElement('div'));root=createRoot(host);
});
afterEach(()=>{act(()=>root.unmount());host.remove();vi.useRealTimers();vi.unstubAllGlobals();});
function OwnerDay(){return <span>{useOwnerDay('America/Los_Angeles')}</span>;}

it('waits the full 25-hour fall-back day and resynchronizes when the wall clock moves backwards on resume',()=>{
 vi.setSystemTime(new Date('2026-11-01T07:00:00Z'));
 act(()=>root.render(<OwnerDay/>));
 act(()=>{vi.advanceTimersByTime(24*3_600_000);});
 expect(host.textContent).toBe('2026-11-01');
 act(()=>{vi.advanceTimersByTime(3_600_000);});
 expect(host.textContent).toBe('2026-11-02');
 vi.setSystemTime(new Date('2026-11-02T07:15:00Z'));
 act(()=>{window.dispatchEvent(new Event('pageshow'));});
 expect(host.textContent).toBe('2026-11-01');
 act(()=>{vi.advanceTimersByTime(45*60_000);});
 expect(host.textContent).toBe('2026-11-02');
});

it('rechecks a timed task just after its due instant, before the next minute tick',()=>{
 const task:Pick<TaskRecord,'status'|'due'>={status:'backlog',due:{kind:'instant',at:'2026-12-01T12:00:40Z'}};
 function TaskDue(){
  const now=useOverdueClock('UTC',[task],60_000);
  return <span>{isOverdue(task,new Date(now),'UTC')?'overdue':'on time'}</span>;
 }
 vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
 act(()=>root.render(<TaskDue/>));
 act(()=>{vi.advanceTimersByTime(40_000);});
 expect(host.textContent).toBe('on time');
 act(()=>{vi.advanceTimersByTime(1);});
 expect(host.textContent).toBe('overdue');
});
