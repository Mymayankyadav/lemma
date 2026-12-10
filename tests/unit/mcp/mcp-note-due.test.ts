import {test, vi} from 'vitest';
vi.mock('../../../supabase/functions/mcp/deps.ts', () => ({createClient: vi.fn()}));
import assert from 'node:assert/strict';
import { edit } from '../../../supabase/functions/mcp/tools/control.ts';
import { fakeContext } from '../adaptive/fakedb.ts';

test('editing a note due date updates both of its cards past the owner query boundary', async () => {
  const due = '2026-12-30T12:00:00.000Z';
  const cards = Array.from({length:1000}, (_, n) => ({id:'other-' + n, note_id:'other-note'}));
  // One sibling is inside the old first page, the other is outside it.
  cards.splice(0, 0, {id:'target-forward', note_id:'target-note'});
  cards.push({id:'target-reverse', note_id:'target-note'});
  const context = {...fakeContext({
    projects:[{id:'path', title:'Algebra', slug:'algebra', status:'active', system:false}],
    notes:[{id:'target-note', no:7, project_id:'path', version:2}],
    cards,
  }, [], {project:true}), batch:[] as any[]};
  await edit(context, {target:'N7', set:{due}});
  const updated = cards.filter(card => context.batch.some(command =>
    command.table === 'cards' && command.values.due === due &&
    Object.entries(command.where).every(([key, value]) => card[key as keyof typeof card] === value),
  ));
  assert.deepEqual(updated.map(card => card.id).sort(), ['target-forward','target-reverse']);
});
