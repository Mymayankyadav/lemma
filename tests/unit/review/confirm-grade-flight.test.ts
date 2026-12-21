import {expect,it,vi} from 'vitest';
import {confirmGradeFlight} from '../../../src/features/review-run/v7/gradeFlight';
import {pendingGradeFlight} from '../../../src/features/review-run/inFlightGrade';
import type {GradeIntent} from '../../../src/features/review-run/v7/gradeIntent';

const f=vi.hoisted(()=>({confirm:vi.fn()}));
vi.mock('../../../src/features/review-run/v7/gradeIntent',()=>({confirmGrade:f.confirm}));

it('reserves confirmation before starting, shares a replay, and releases for a retry after failure',async()=>{
 const intent={runId:'atomic-A',itemId:'first',runVersion:1,operationId:'one'} as GradeIntent;
 let reject!:(error:Error)=>void;
 f.confirm.mockReset().mockImplementationOnce(()=>new Promise((_resolve,no)=>{reject=no;}));
 const first=confirmGradeFlight(1,intent);
 const rejection=expect(first).rejects.toThrow('Lost response');
 try{
  expect(pendingGradeFlight(1,intent.runId)).not.toBeNull();
  expect(confirmGradeFlight(1,{...intent})).toBe(first);
  await Promise.resolve();expect(f.confirm).toHaveBeenCalledTimes(1);
  reject(Error('Lost response'));await rejection;
  expect(pendingGradeFlight(1,intent.runId)).toBeNull();
  const result={run:{id:intent.runId,version:2},applied:true};
  f.confirm.mockResolvedValueOnce(result);
  const retry=confirmGradeFlight(1,intent);
  expect(pendingGradeFlight(1,intent.runId)).not.toBeNull();
  expect(await retry).toBe(result);
  expect(f.confirm).toHaveBeenCalledTimes(2);
  expect(f.confirm.mock.calls[1][0]).toBe(intent);
  expect(pendingGradeFlight(1,intent.runId)).toBeNull();
 }finally{reject?.(Error('Lost response'));await first.catch(()=>undefined);}
});
