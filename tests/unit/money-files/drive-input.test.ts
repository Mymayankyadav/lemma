import {describe, expect, it, vi} from 'vitest';
import {fileAliases, fileIssue, inspectInput, type AccessRequest, type InputBinding} from '../../../src/workflows/fileInput';
import {blankPlan, port, resource} from '../../../src/features/workflows/outline';
import {preview, sampleValues} from '../../../src/features/workflows/preview';
import {fileInputStore} from '../../../src/data/workflows/fileInputs';
import {publishAuth} from '../../../src/data/authBoundary';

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
