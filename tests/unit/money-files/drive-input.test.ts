import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {fileAliases, fileIssue, inspectInput, type AccessRequest, type InputBinding} from '../../../src/workflows/fileInput';
import {blankPlan, port, resource} from '../../../src/features/workflows/outline';
import {preview, sampleValues} from '../../../src/features/workflows/preview';
import {fileInputStore} from '../../../src/data/workflows/fileInputs';
import {publishAuth} from '../../../src/data/authBoundary';
import * as sessions from '../../../src/data/money/session';
import * as flags from '../../../src/flags';
import * as mode from '../../../src/data/mode';

const binding: InputBinding = {
  task:'lesson-task', id:'binding-a', alias:'lesson', port:'notes', version:'opaque-1', state:'Ready',
  expires:'2030-01-01T00:00:00Z', reader:'Tutor', name:'Algebra.pdf', number:1,
};
const ask: AccessRequest = {task:binding.task,binding:binding.id,version:binding.version,phase:'preview'};
const now = () => Date.parse('2026-01-01');
const current = vi.fn(async () => binding);

describe('workflow input checks', () => {
  it('offers only declared file resource aliases matching the port', () => {
    const input = port('lesson','document');
    const aliases = fileAliases(input, [
      {...resource('tab','tab'),ports:[input]},
      {...resource('pdf','file'),ports:[input]},
      {...resource('camera','file'),ports:[port('image','capture')]},
    ]);
    expect(aliases.map(x => x.alias)).toEqual(['pdf']);
    expect(fileIssue(input,{mime:'application/pdf',size:20*1024*1024})).toBe('');
    expect(fileIssue(input,{mime:'application/pdf',size:20*1024*1024+1})).toContain('20 MB');
    expect(fileIssue(port('image','capture'),{mime:'application/pdf',size:300})).toBe('Needs an image');
    expect(fileIssue(port('text'),{mime:'text/plain',size:300})).not.toBe('');
  });

  it('simulation uses only example inputs and leaves the portable plan free of bindings', () => {
    const plan = {...blankPlan('Exercise'),input_schema:[port('notes','document')],
      resources:[{...resource('lesson','file'),ports:[port('source','document')]}]};
    const before = JSON.stringify(plan);
    const network = vi.spyOn(globalThis,'fetch');
    try {
      const missing = preview(plan,'sample',{});
      expect(missing.checkpoint.reason).toBe('missing_input');
      expect(missing.trace).toHaveLength(0);
      expect(sampleValues(plan.input_schema,'sample')).toEqual({notes:'sample-document'});
      const result = preview(plan,'sample');
      expect(result.trace.length).toBeGreaterThan(0);
      expect(network).not.toHaveBeenCalled();
      expect(JSON.stringify(plan)).toBe(before);
      expect(before).not.toMatch(/Algebra.pdf|binding-a|opaque-1/);
    } finally { network.mockRestore(); }
  });

  it('preserves distinct admission, missing grant, denial and replacement states', async () => {
    for (const state of ['Waiting for manager','Waiting for read access','Expired — choose again'] as const)
      expect(await inspectInput(binding,ask,async () => ({...binding,state}),now)).toBe(state);
    expect(await inspectInput(binding,ask,async () => ({...binding,version:'other'}),now)).toBe('Replaced — review again');
    const refused = vi.fn();
    expect(await inspectInput(binding,{...ask,task:'other-task'},refused,now)).toBe('Replaced — review again');
    expect(refused).not.toHaveBeenCalled();
  });

  it('checks every phase and never converts a stale or revoked binding to a read', async () => {
    current.mockClear();
    for (const phase of ['preview','launch','resume','read'] as const) {
      expect(await inspectInput(binding,{...ask,phase,run:'run-a'},current,now)).toBe('Ready');
    }
    expect(current).toHaveBeenCalledTimes(4);
    const expired = 'Expired — choose again';
    for (const run of ['run-a','run-b']) {
      expect(await inspectInput(binding,{...ask,phase:'read',run},async () => ({...binding,state:expired}),now)).toBe(expired);
    }
    expect(await inspectInput(binding,{...ask,phase:'resume'},current,now)).toBe(expired);
    expect(await inspectInput(binding,ask,current,() => Date.parse(binding.expires))).toBe(expired);
    expect(current).toHaveBeenCalledTimes(4);
  });

  it('fails closed on owner change before the first access call', async () => {
    publishAuth({id:'fixture-a'});
    const store = fileInputStore(binding.task);
    publishAuth({id:'fixture-b'});
    try { await expect(store.revoke(binding)).rejects.toThrow('Task unavailable'); }
    finally { publishAuth(null); }
  });
});

describe('bound workflow files',()=>{
  const rpc=vi.fn(), assertCurrent=vi.fn();
  const run={run_id:'f2a78cd5-179a-4610-ab9d-d008dc35dd47',generation:8,epoch:2,version:3,plan_id:'Study',revision:1};
  const args={p_task:binding.task,p_run:run.run_id,p_generation:8,p_epoch:2,p_version:3,p_plan:'Study',p_revision:1};
  const row={...binding,id:'20000000-0000-4000-8000-000000000001',expires:new Date(Date.now()+300000).toISOString()};
  let disabled='';
  beforeEach(()=>{
    publishAuth({id:'owner'});
    disabled='';
    vi.spyOn(mode,'getMode').mockReturnValue('live');
    vi.spyOn(flags,'isFlagOn').mockImplementation(name=>name!==disabled);
    vi.spyOn(sessions,'getMoneyOwnerSession').mockResolvedValue({
      owner:'owner',sessionId:'session',assertCurrent,client:{rpc}
    } as unknown as Awaited<ReturnType<typeof sessions.getMoneyOwnerSession>>);
  });
  afterEach(()=>{
    rpc.mockReset();
    assertCurrent.mockReset();
    vi.restoreAllMocks();
    publishAuth(null);
  });

  it('only requests metadata and requires a separate bound Resume under the original version',async()=>{
    const input=fileInputStore(binding.task);
    const entered={...run,owner:'foreign',reader:'other',checkpoint:{state:'running'},rows:[]};
    rpc.mockResolvedValueOnce({data:{rows:[row],ready:true}}).mockResolvedValueOnce({data:true});
    expect(await input.bound(entered)).toEqual({rows:[row],ready:true});
    expect(rpc.mock.calls).toEqual([['workflow_input_bound',args]]);
    await input.resumeBound(entered);
    expect(rpc.mock.calls).toEqual([['workflow_input_bound',args],['workflow_input_resume',args]]);
    expect(assertCurrent).toHaveBeenCalledTimes(4);
  });

  it('keeps empty, revoked, expired and incomplete results blocked',async()=>{
    const input=fileInputStore(binding.task);
    for(const data of [
      {rows:[],ready:true},{rows:[row],ready:false},
      {rows:[{...row,state:'Waiting for manager'}],ready:true},
      {rows:[{...row,state:'Replaced — review again'}],ready:true},
      {rows:[{...row,expires:new Date(0).toISOString()}],ready:true},
    ]) {
      rpc.mockResolvedValueOnce({data});
      expect((await input.bound(run)).ready).toBe(false);
    }
    for(const data of [null,{rows:[row,row],ready:true},{rows:[{...row,task:'foreign'}],ready:true},
      {rows:[{...row,path:'staging'}],ready:true},{rows:[row],ready:1},{rows:[row],ready:true,token:'other'}]) {
      rpc.mockResolvedValueOnce({data});
      await expect(input.bound(run)).rejects.toThrow();
    }
    expect(rpc.mock.calls.every(([name])=>name==='workflow_input_bound')).toBe(true);
  });

  it('fails closed on stale ownership, generation, flags and incomplete run identifiers',async()=>{
    const input=fileInputStore(binding.task);
    for(const patch of [{run_id:'wrong'},{epoch:-1},{version:0.5},{generation:2**32},{revision:0},{plan_id:'bad/plan'}])
      await expect(input.resumeBound({...run,...patch})).rejects.toThrow();
    for(disabled of ['fileIntake','workflows','driveTasks']) await expect(input.bound(run)).rejects.toThrow();
    disabled='';
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockImplementationOnce(async()=>{disabled='fileIntake';return {data:true};});
    await expect(input.resumeBound(run)).rejects.toThrow();
    disabled='';
    rpc.mockImplementationOnce(async()=>{publishAuth({id:'other'});return {data:{rows:[row],ready:true}};});
    await expect(input.bound(run)).rejects.toThrow();
    publishAuth({id:'owner'});
    await expect(input.resumeBound(run)).rejects.toThrow();
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('never falls back to a bare owner control, even with an uncertain response',async()=>{
    const input=fileInputStore(binding.task);
    rpc.mockResolvedValueOnce({data:false}).mockResolvedValueOnce({data:'true'})
      .mockRejectedValueOnce(new Error('Lost response'));
    for(let i=0;i<3;i++) {
      await expect(input.resumeBound(run)).rejects.toThrow();
      expect(rpc).toHaveBeenCalledTimes(i+1);
    }
    expect(rpc.mock.calls.every(([name])=>name==='workflow_input_resume')).toBe(true);
  });
});
