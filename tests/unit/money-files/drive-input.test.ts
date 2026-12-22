import {act, createElement} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import Page from '../../../src/features/workflows/Page';
import {FileInputs} from '../../../src/features/workflows/FileInputs';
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

describe('open workflow inputs',()=>{
  const run='f2a78cd5-179a-4610-ab9d-d008dc35dd47';
  const expires=new Date(Date.now()+300000).toISOString();
  const row={id:'20000000-0000-4000-8000-000000000001',port:'source',name:'Lesson.pdf',number:1,
    reader:'Tutor',allowed:true,run,expires};
  const waiting={...row,id:'20000000-0000-4000-8000-000000000002',allowed:false,run:null};
  const ended={task:binding.task,id:row.id,alias:'evidence',port:'source',version:'opaque-1',expires,
    reader:'Tutor',name:'Lesson.pdf',number:1,state:'Expired — choose again'};
  const live={run_id:run,plan_id:'Study',revision:1,generation:0,epoch:0,version:1,state:'running',node_id:'start',
    loop_path:[],stale:false,owner_paused:false,can_resume:false,next_wake:null,deadline:'2099-01-01T00:00:00Z',
    events:[],effects:[],decision:null};
  let open:unknown[], reply:()=>Promise<unknown>, calls:[string,unknown][];
  let container:HTMLDivElement, root:Root;
  const failed='Could not confirm that access was removed. The file may still be readable. Try Revoke again.';
  beforeEach(()=>{
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
    publishAuth({id:'owner'});
    open=[row,waiting];calls=[];
    reply=async()=>({data:ended});
    vi.spyOn(document,'hidden','get').mockReturnValue(false);
    vi.spyOn(mode,'getMode').mockReturnValue('live');
    vi.spyOn(flags,'isFlagOn').mockImplementation(name=>['workflows','driveTasks','fileIntake'].includes(name));
    vi.spyOn(sessions,'getMoneyOwnerSession').mockResolvedValue({owner:'owner',sessionId:'session',assertCurrent(){},
      client:{rpc:async(name:string,args:unknown)=>{
        calls.push([name,args]);
        if(name==='workflow_input_open') return {data:structuredClone(open)};
        if(name==='workflow_input_access') return reply();
        if(name==='workflow_run_views') return {data:[live]};
        if(name==='workflow_task_contexts') return {data:[{task_ref:binding.task,title:'Classroom',
          participant_ref:'main-member',retention_until:'2099-01-01T00:00:00Z'}]};
        if(name==='workflow_input_options') return {data:{files:[],manager:'Manager',reader:'Tutor',until:expires}};
        if(name==='workflow_input_draft') return {data:[{...ended,state:'Ready'}]};
        return {data:[]};
      }}} as unknown as Awaited<ReturnType<typeof sessions.getMoneyOwnerSession>>);
    root=createRoot(container=document.createElement('div'));
    document.body.append(container);
  });
  afterEach(async()=>{
    await act(async()=>root.unmount());
    container.remove();
    publishAuth(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const show=(path:string)=>act(async()=>root.render(
    createElement(MemoryRouter,{initialEntries:[path]},createElement(Page))));
  const buttons=(name:string)=>[...container.querySelectorAll('button')].filter(b=>b.textContent===name);
  const revoke=(index=0)=>act(async()=>buttons('Revoke')[index].click());

  it('keeps Revoke on a live run and confirms only what the server confirmed',async()=>{
    await show('/life?section=workflows&task='+binding.task+'&run='+run);
    const files=container.querySelector('[aria-label="Files for this run"]')!;
    expect(files.textContent).toContain('source · v1 · Allowed for this run');
    expect(files.textContent).not.toContain('Lesson.pdf');
    expect(buttons('Revoke')).toHaveLength(1);
    for(const lost of [async()=>({error:{message:'refused'}}),async()=>{throw new Error('Lost reply');},
      async()=>({data:{...ended,state:'Ready'}})]) {
      reply=lost;
      await revoke();
      expect(container.querySelector('[role=alert]')?.textContent).toBe(failed);
      expect(container.textContent).not.toContain('Access removed');
      expect(buttons('Revoke')).toHaveLength(1);
    }
    let answer:(value:unknown)=>void=()=>{};
    reply=()=>new Promise(resolve=>{answer=resolve;});
    await revoke();
    expect(container.textContent).not.toContain('Access removed');
    open=[waiting];
    await act(async()=>answer({data:ended}));
    expect(container.textContent).toContain('Access removed');
    expect(container.querySelector('[role=alert]')).toBeNull();
    expect(buttons('Revoke')).toHaveLength(0);
    expect(calls.filter(([name])=>name==='workflow_input_access').at(-1)?.[1])
      .toEqual({p_task:binding.task,p_id:row.id,p_phase:'revoke',p_run:null});
  });

  it('loads run files only on request while the features are off, and still revokes',async()=>{
    vi.mocked(flags.isFlagOn).mockReturnValue(false);
    await show('/life?section=workflows&task='+binding.task+'&run='+run);
    expect(calls.map(([name])=>name)).toEqual(['workflow_run_views']);
    await act(async()=>buttons('Check access')[0].click());
    open=[];
    await revoke();
    expect(container.textContent).toContain('Access removed');
  });

  it('lists a waiting input for its task after the draft is gone',async()=>{
    await show('/life?section=workflows');
    const select=container.querySelector('select')!;
    await act(async()=>{
      select.value=binding.task;
      select.dispatchEvent(new Event('change',{bubbles:true}));
    });
    const files=container.querySelector('[aria-label="Open file inputs"]')!;
    expect(files.textContent).toContain('Lesson.pdf · source · v1 · Waiting for read access');
    expect(files.textContent).toContain('Reading waits for your approval.');
    open=[row];
    reply=async()=>({data:{...ended,id:waiting.id}});
    await revoke(1);
    expect(files.textContent).toContain('Access removed');
    expect(files.textContent).not.toContain('Waiting for read access');
    expect(buttons('Revoke')).toHaveLength(1);
  });

  it('says plainly when Revoke in the editor is not confirmed',async()=>{
    const plan={...blankPlan('Study'),input_schema:[port('source','document')],
      resources:[{...resource('evidence','file'),ports:[port('source','document')]}]};
    const context={task:binding.task,draft:'20000000-0000-4000-8000-000000000009',plan:'Study',revision:1,title:'Classroom'};
    const invalidate=vi.fn();
    await act(async()=>root.render(createElement(FileInputs,{context,plan,preview:false,invalidate})));
    reply=async()=>({error:{message:'refused'}});
    await revoke();
    expect(container.textContent).toContain(failed);
    expect(container.textContent).not.toContain('Your selection is still here');
    expect(invalidate).not.toHaveBeenCalled();
    reply=async()=>({data:ended});
    await revoke();
    expect(container.textContent).toContain('Access removed');
    expect(invalidate).toHaveBeenCalledOnce();
  });
});
