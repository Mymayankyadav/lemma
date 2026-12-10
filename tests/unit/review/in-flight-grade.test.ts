import {expect,it} from 'vitest';
import {beginGradeFlight,pendingGradeFlight,trackRunMutation,waitForRunMutations} from '../../../src/features/review-run/inFlightGrade';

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

it('tracks nested run commands without waiting on their own acknowledgement',async()=>{
 const releaseGrade=beginGradeFlight({account:1,runId:'nested',itemId:'first',version:1})!;
 let releaseCommand!:()=>void;
 const command=trackRunMutation(1,'nested',()=>new Promise<void>(done=>{releaseCommand=done;}));
 let idle=false;
 const waiting=waitForRunMutations(1,'nested').then(()=>{idle=true;});
 try{
  expect(pendingGradeFlight(1,'nested')).not.toBeNull();
  expect(pendingGradeFlight(1,'other')).toBeNull();
  releaseGrade();await Promise.resolve();expect(idle).toBe(false);
  releaseCommand();await command;await waiting;
  expect(idle).toBe(true);expect(pendingGradeFlight(1,'nested')).toBeNull();
 }finally{releaseGrade();releaseCommand();await command;}
});

it('releases the restore barrier after a rejected or synchronously failed command',async()=>{
 const rejected=trackRunMutation(1,'failure',()=>Promise.reject(Error('Disconnected')));
 const waiting=waitForRunMutations(1,'failure');
 await expect(rejected).rejects.toThrow('Disconnected');
 await waiting;expect(pendingGradeFlight(1,'failure')).toBeNull();
 await expect(trackRunMutation(1,'failure',()=>{throw Error('Cannot start');})).rejects.toThrow('Cannot start');
 expect(pendingGradeFlight(1,'failure')).toBeNull();
});
