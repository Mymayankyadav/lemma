import {expect, it, vi} from 'vitest';
import {get} from '../../supabase/functions/mcp/tools/read.ts';
import {fakeContext} from './adaptive/fakedb.ts';

vi.mock('../../supabase/functions/mcp/deps.ts', () => ({createClient: vi.fn()}));

function checkpoint(id: string, project_id: string, code: string) {
  return {
    id, project_id, code, position: Number(code.slice(2)), status: 'not_started',
    title: code, criterion: 'Learn', objective: 'Prove', steps: ['Work'], current_step: 0,
  };
}

const first = checkpoint('needs', 'target', 'CP1');
const second = checkpoint('blocked', 'target', 'CP2');
const unrelated = Array.from({length: 46}, (_, i) => checkpoint('unrelated' + i, 'other', 'CP' + (i + 1)));
const otherEdges = unrelated.flatMap((cp, i) =>
  unrelated.slice(0, i).map(prior => ({checkpoint_id: cp.id, prereq_id: prior.id})));

it.each([999, 1000])('keeps a prerequisite visible behind %i unrelated edges in both plan and checkpoint', async size => {
  const context = fakeContext({
    projects: [
      {id: 'target', slug: 'target', title: 'Target', status: 'active'},
      {id: 'other', slug: 'other', title: 'Other', status: 'active'},
    ],
    checkpoints: [first, second, ...unrelated],
    checkpoint_prereqs: [...otherEdges.slice(0, size), {checkpoint_id: second.id, prereq_id: first.id}],
    settings: [{time_zone: 'UTC', rollover_hour: 0}],
  }, [], {project: true});

  const plan = await get(context, {what: 'plan', project: 'target'});
  const detail = await get(context, {what: 'checkpoint', project: 'target', id: 'CP2'});
  expect(plan).toMatch(/CP2 locked/);
  expect(detail).toMatch(/CP2 CP2 \[locked/);
  expect(detail).toMatch(/^NEEDS CP1$/m);
});
