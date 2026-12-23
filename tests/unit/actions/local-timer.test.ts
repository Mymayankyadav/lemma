import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {read} from '../../../src/actions/read';
import {run} from '../../../src/actions/run';
import {waitForLine} from '../../../src/actions/offline';
import * as timer from '../../../src/platform/timer';
import {getStudyApi} from '../../../src/data/study';
import type {StudyEntryRecord} from '../../../src/data/study/contract';

const start=Date.parse('2026-12-23T04:11:00Z');
const op='33333333-3333-4333-8333-333333333333';
const now=new Date(start);
const context={getLocation:()=> '/',navigate:vi.fn(),zone:'UTC',now:()=>now,online:false,operationId:op};
const input={page:'/',source:'typed',zone:'UTC',clock:now,known:{}} as const;
const running:StudyEntryRecord={id:op,version:1,status:'running',intent:'Focus',source:'timer',
  createdAt:now.toISOString(),updatedAt:now.toISOString(),savedAt:null,reflection:null,rating:null,
  intervals:[{id:'first',kind:'focus',start:now.toISOString(),end:null}]};
beforeEach(()=>{
  history.replaceState({},'','/?demo=first-use&flags=v7Shell,v8Look,v12Look,lineLook');
  vi.stubGlobal('indexedDB',{});
});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();history.replaceState({},'','/');});
it('starts a 25 minute local countdown from the bar with this operation and undoes only that version',async()=>{
  const startLocal=vi.spyOn(timer,'startOfflineTimer').mockResolvedValue(running);
  vi.spyOn(timer,'readLineTimer').mockResolvedValue(null);
  const discard=vi.spyOn(timer,'discardLineTimer').mockResolvedValue();
  const remote=vi.spyOn(getStudyApi(),'startStudyEntry');
  const result=await run(read('25 min',input).parts[0],context);
  expect(startLocal).toHaveBeenCalledWith(expect.objectContaining({mode:'pomodoro',operationId:op,
    config:expect.objectContaining({focus_minutes:25})}),start);
  await result.undo!();
  expect(discard).toHaveBeenCalledExactlyOnceWith(op,1);
  expect(remote).not.toHaveBeenCalled();
});
it('uses the checked provisional version to pause and resumes only the new version on Undo',async()=>{
  vi.spyOn(timer,'readLineTimer').mockResolvedValue(running);
  const next={...running,version:2,status:'paused'} as const;
  const change=vi.spyOn(timer,'changeLineTimer').mockResolvedValueOnce(next).mockResolvedValueOnce({...running,version:3});
  const known={timer:{id:op,version:1,status:'running' as const,title:'Focus'}};
  const result=await run(read('pause timer',{...input,known}).parts[0],context);
  expect(change).toHaveBeenCalledWith('pause',start,{},known.timer);
  await result.undo!();
  expect(change).toHaveBeenLastCalledWith('resume',start,{},next);
});
it('keeps a thought tied to the local timer, with reversible removal before upload',async()=>{
  const line='park this: a question';
  vi.spyOn(timer,'readLineTimer').mockResolvedValue(running);
  const park=vi.spyOn(timer,'parkLineThought').mockResolvedValue();
  const unpark=vi.spyOn(timer,'unparkLineThought').mockResolvedValue();
  const part=read(line,input).parts[0];
  const result=await waitForLine({line,zone:'UTC',page:'/',at:start,studyEntryId:op,navigate:vi.fn(),current:()=>true,
    moneyLocked:()=>false})(part,'44444444-4444-4444-8444-444444444444');
  expect(park).toHaveBeenCalledExactlyOnceWith(op,'a question','44444444-4444-4444-8444-444444444444');
  await result.undo!();
  expect(unpark).toHaveBeenCalledExactlyOnceWith(op,'44444444-4444-4444-8444-444444444444');
});

it('leaves pending phone actions to native session replay, including after reconnect',async()=>{
  const {resumeSavedTimers}=await import('../../../src/features/search/line/timerReview');
  const platform=await import('../../../src/platform/start');
  const direct=vi.spyOn(timer,'replayLineTimers').mockResolvedValue({saved:1,finish:false});
  const phone=vi.spyOn(platform,'replaySavedTimers').mockResolvedValue();
  const open=vi.fn();
  vi.stubGlobal('Capacitor',{isNativePlatform:()=>true,getPlatform:()=>'android'});
  await resumeSavedTimers(open,()=>true);
  expect(phone).toHaveBeenCalledOnce();
  expect(direct).not.toHaveBeenCalled();
  let checks=0;
  await resumeSavedTimers(open,()=>++checks===1);
  expect(phone).toHaveBeenCalledOnce();
  expect(direct).not.toHaveBeenCalled();
  vi.stubGlobal('Capacitor',undefined);
  expect(await resumeSavedTimers(open,()=>true)).toBe(true);
  expect(phone).toHaveBeenCalledOnce();
  expect(direct).toHaveBeenCalledExactlyOnceWith(expect.any(Function),undefined,expect.any(Function));
});
