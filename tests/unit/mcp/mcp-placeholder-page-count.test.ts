import {test, vi} from 'vitest';
vi.mock('../../../supabase/functions/mcp/deps.ts', () => ({createClient: vi.fn()}));
import assert from 'node:assert/strict';
import { add } from '../../../supabase/functions/mcp/tools/control.ts';
import { savePages } from '../../../supabase/functions/mcp/tools/transcribe.ts';
import { fakeContext } from '../adaptive/fakedb.ts';

test('an attached-in-chat book can gain a second page before its PDF is uploaded', async () => {
  const project = {id:'p',slug:'lectures',title:'Lectures',status:'active'};
  const context = (source:Record<string,unknown> | null) => ({...fakeContext({
    settings:[{connector_last_client:'claude'}], projects:[project], sources:source ? [source] : [],
  }, [], {project:true}), batch:[] as any[]});
  const created = context(null);
  await add(created,{kind:'book',project:'lectures',fields:{title:'Notes',short:'notes'}});
  const stub = {...created.batch[0].values, storage_path:null};
  const first = context(stub);
  const save = (ctx:ReturnType<typeof context>, n:number) => savePages(ctx, {
    project:'lectures',source:'notes',pages:[{page:n,text:'Page ' + n}],
  });
  await save(first,1);
  const afterFirst = {...stub,...first.batch.find(command => command.table === 'sources').values};
  assert.equal(afterFirst.page_count,1);
  const second = context(afterFirst);
  assert.match(await save(second,2), /2.*written|written.*next 3/);
  assert.ok(second.batch.some(command => command.table === 'source_pages' && command.values.page === 2));
  const stored = context({...afterFirst,storage_path:'owner/source.pdf'});
  await assert.rejects(save(stored,2), /exceeds 1 pages/);
});
