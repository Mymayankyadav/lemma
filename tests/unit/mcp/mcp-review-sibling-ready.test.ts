import {test, vi} from 'vitest';
vi.mock('../../../supabase/functions/mcp/deps.ts', () => ({createClient: vi.fn()}));
import assert from 'node:assert/strict';
import { review } from '../../../supabase/functions/mcp/tools/control.ts';
import { fakeContext } from '../adaptive/fakedb.ts';

test('a future learning sibling cannot hide an overdue review', async () => {
  const originalNow = Date.now;
  Date.now = () => Date.parse('2026-12-10T12:00:00Z');
  try {
    for (const [learnAt, ord] of [['15:00',1], ['11:00',2], ['12:00',2]] as const) {
      const context = fakeContext({
        projects:[{id:'p',slug:'algebra',title:'Algebra',status:'active',system:false}],
        notes:[{id:'n',no:7,project_id:'p',status:'active',type:'reverse',front:'Forward',back:'Reverse'}],
        cards:[
          {id:'review',note_id:'n',ord:1,state:2,version:1,due:'2026-12-10T09:00:00Z'},
          {id:'learn',note_id:'n',ord:2,state:1,version:1,due:'2026-12-10T' + learnAt + ':00Z'},
        ],
        settings:[{new_per_day:10,reviews_per_day:20,learn_ahead_minutes:10,rollover_hour:0,time_zone:'UTC'}],
      }, [], {project:true});
      const result = await review(context, {project:'algebra'});
      assert.ok(result.startsWith('1 due.\nN7.' + ord + ' '), 'learning due at ' + learnAt + ', actual: ' + result);
    }
  } finally { Date.now = originalNow; }
});
