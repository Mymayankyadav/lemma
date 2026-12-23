import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {read} from '../../../src/actions/read';
import {mayEnter,run,runAll} from '../../../src/actions/run';
import {getTaskApi} from '../../../src/data/tasks';
import {getQuickCaptureApi} from '../../../src/data/quick-captures';
import {getMoneyApi} from '../../../src/data/money/api';
import {known} from './lines';

const input = {clock:'2026-12-23T04:11:00Z',zone:'Asia/Kolkata',source:'typed',page:'/',known:{...known,timer:null}} as const;
const context = {zone:input.zone,getLocation:() => '/',navigate:vi.fn(),now:() => new Date(input.clock)};
const part = (text:string) => read(text,input).parts[0];
const previous = location.href;
beforeEach(() => {
  sessionStorage.clear();
  history.replaceState({},'', '/?demo=first-use&flags=money');
});
afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  history.replaceState({},'',previous);
});

it('requires the strictest confirmation and the source of the words', () => {
  const normal = read('note a definition',input);
  expect(mayEnter(normal)).toBe(true);
  expect(mayEnter(read('show my calendar',input))).toBe(true);
  for (const source of ['pasted','said','shared'] as const) expect(mayEnter({...normal,source})).toBe(false);
  expect(mayEnter({...normal,rest:'unresolved'})).toBe(false);
  expect(mayEnter(read('note',input))).toBe(false);
  expect(mayEnter(read('compact',input))).toBe(false);
  expect(mayEnter(read('cancel dinner',input))).toBe(false);
  expect(mayEnter(read('note an idea and cancel dinner',input))).toBe(false);
  expect(mayEnter(read('25 min',{...input,known}))).toBe(false);
  expect(mayEnter(read('25 min',input))).toBe(true);
  expect(mayEnter(read('pause',{...input,known}))).toBe(true);
  expect(mayEnter(read('stop the timer',{...input,known}))).toBe(false);
  expect(mayEnter(read('problem set 6 done and move problem set 6 to tomorrow',input))).toBe(false);
});

it('refuses a stale target, another account and an unknown action before writing',async () => {
  const api = getTaskApi(), update = vi.spyOn(api,'updateTask');
  const {record} = await api.createTask({title:'Check the proof'});
  const stale = read('check the proof done',{...input,known:{tasks:[{...record,version:record.version+1}]}}).parts[0];
  await expect(run(stale,context)).rejects.toMatchObject({why:'changed'});
  await expect(run(part('note an idea'),{...context,current:() => false})).rejects.toMatchObject({why:'changed'});
  await expect(run({...stale,action:'__proto__'} as never,context)).rejects.toMatchObject({why:'missing'});
  expect(update).not.toHaveBeenCalled();
});

it('keeps the first change on a partial failure and reverses it on demand',async () => {
  const api = getQuickCaptureApi();
  const result = await runAll([part('note first'),part('problem set 6 done'),part('note last')],context);
  expect(result.stopped?.index).toBe(1);
  expect(result.done).toHaveLength(1);
  expect((await api.listOpen()).items.map(row => row.body)).toEqual(['first']);
  await result.undo!();
  expect((await api.listOpen()).total).toBe(0);
});

it('sends a retry under the same id and shares an in-flight command',async () => {
  const api = getQuickCaptureApi(), save = vi.spyOn(api,'save').mockRejectedValueOnce(new Error('offline'));
  const note = part('note try a new method');
  await expect(run(note,context)).rejects.toThrow('offline');
  const [first,second] = await Promise.all([run(note,context),run(note,context)]);
  expect(first.id).toBe(second.id);
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[0][0].id).toBe(save.mock.calls[1][0].id);
});

it('does not send a locked amount, open an unknown address or use a missing connection',async () => {
  const api = getMoneyApi(), snapshot = vi.spyOn(api,'snapshot'), send = vi.spyOn(api,'command');
  await expect(run(part('chai 40 cash'),{...context,moneyLocked:true})).rejects.toMatchObject({why:'locked'});
  expect(snapshot).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  await expect(run(part('example.test'),{...context,online:false})).rejects.toMatchObject({why:'offline'});
  const queue = vi.fn(async () => ({message:'Kept',undo:null}));
  await run(part('note offline'),{...context,online:false,queue});
  expect(queue).toHaveBeenCalledTimes(1);
  await expect(run(part('cancel dinner'),context)).rejects.toMatchObject({why:'not-allowed'});
});

it('undoes in reverse order, and will not batch a deletion or reverse two edits to one thing',async () => {
  const api = getQuickCaptureApi(), undo = vi.spyOn(api,'undoCreate');
  const result = await runAll([part('note first'),part('note second')],context);
  await result.undo!();
  expect(undo.mock.calls.map(call => call[0].id)).toEqual(result.done.map(step => step.id).reverse());
  await expect(runAll([part('note one'),part('cancel dinner')],{...context,confirmed:true})).rejects.toMatchObject({why:'not-allowed'});
  await expect(runAll([part('problem set 6 done'),part('problem set 6 to Sunday')],context)).rejects.toMatchObject({why:'not-allowed'});
});
