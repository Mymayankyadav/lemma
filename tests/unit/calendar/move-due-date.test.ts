import {expect,it} from 'vitest';
import {moveDueToDate} from '../../../src/features/calendar/deadlines/moveDueToDate';

const zone='America/New_York';
it('keeps the exact second occurrence when the owner date is unchanged',()=>{
 const due={kind:'instant' as const,at:'2026-11-01T06:30:07.321Z'};
 expect(moveDueToDate(due,'2026-11-01',zone)).toEqual(due);
});
it('preserves seconds and milliseconds and selects the first occurrence on a new folded date',()=>{
 const due={kind:'instant' as const,at:'2026-10-31T05:30:07.321Z'};
 expect(moveDueToDate(due,'2026-11-01',zone)).toEqual({kind:'instant',at:'2026-11-01T05:30:07.321Z'});
});
it('rejects a due time in the spring-forward gap',()=>{
 const due={kind:'instant' as const,at:'2026-03-07T07:30:00.000Z'};
 expect(()=>moveDueToDate(due,'2026-03-08',zone)).toThrow(/does not exist/);
});
