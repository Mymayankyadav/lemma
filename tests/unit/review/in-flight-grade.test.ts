import {expect,it} from 'vitest';
import {beginGradeFlight,pendingGradeFlight} from '../../../src/features/review-run/inFlightGrade';

it('holds only the pending answer of its account and round across route visits',async()=>{
 const a={account:1,runId:'A',itemId:'first',version:1};
 const releaseA=beginGradeFlight(a)!,releaseB=beginGradeFlight({...a,runId:'B'})!;
 const releaseOther=beginGradeFlight({...a,account:2})!;
 try{
  expect(beginGradeFlight({...a})).toBeNull();
  expect(releaseB).toBeTypeOf('function');
  expect(releaseOther).toBeTypeOf('function');
  const waiting=pendingGradeFlight(1,'A')!;
  let settled=false;
  void waiting.then(()=>{settled=true;});
  releaseB();releaseOther();
  await Promise.resolve();
  expect(settled).toBe(false);
  releaseA();await waiting;
  expect(settled).toBe(true);
  expect(pendingGradeFlight(1,'A')).toBeNull();
  const retry=beginGradeFlight(a);
  expect(retry).toBeTypeOf('function');
  retry?.();
 }finally{releaseA();releaseB();releaseOther();}
});
