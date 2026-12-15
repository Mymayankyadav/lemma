import {test, vi} from 'vitest';
vi.mock('../../../supabase/functions/mcp/deps.ts', () => ({createClient: vi.fn()}));
import assert from 'node:assert/strict';
import { history } from '../../../supabase/functions/mcp/tools/control.ts';
import { fakeContext } from '../adaptive/fakedb.ts';

test('a project history request can find its sole action past 1,000 newer unrelated actions', async () => {
  const path = '00000000-0000-4000-8000-000000000001';
  const actions = Array.from({length:1001}, (_, index) => ({
    no:index+1, source:'app', tool:'edit', created_at:'2026-12-10T12:00:00Z', summary:index ? 'Unrelated' : 'Target update',
  }));
  const context = fakeContext({
    projects:[{id:path,slug:'algebra',title:'Algebra',status:'active',system:false}],
    v_history:actions,
    v_action_changes_owner:[{id:1,action_no:1,new_project_id:path}],
  }, [], {project:true});
  // The only supplied change already matches the requested path's projection.
  const from = context.db.from;
  context.db.from = table => {
    const query = from(table);
    if (table === 'v_action_changes_owner') query.or = () => query;
    if (table === 'v_history') {
      const originalIn = query.in;
      query.in = (field:string, values:unknown[]) => originalIn(field, values.map(Number));
    }
    return query;
  };
  const result = await history(context, {project:'algebra',limit:1});
  assert.match(result, /A1 .*Target update/);
  assert.doesNotMatch(result, /Unrelated/);
});
