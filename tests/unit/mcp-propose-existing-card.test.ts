import {test, vi} from 'vitest';
vi.mock('../../supabase/functions/mcp/deps.ts', () => ({createClient: () => ({})}));
import assert from 'node:assert/strict';
import { proposeCards } from '../../supabase/functions/mcp/tools/write.ts';
import { fakeContext } from './adaptive/fakedb.ts';

test('card proposal deduplication covers active notes on later project pages', async () => {
  const front = 'What is the additive identity in a ring?';
  const notes = Array.from({length:1000}, (_, n) => ({
    id:'n-' + String(n).padStart(4,'0'), project_id:'p', status:'active', front:'Question ' + n,
  }));
  notes.push({id:'n-1000', project_id:'p', status:'active', front});
  notes.push({id:'n-1001', project_id:'another-path', status:'active', front:'Distinct question'});
  const context = {...fakeContext({
    projects:[{id:'p', slug:'algebra', title:'Algebra', status:'active', system:false}],
    settings:[{connector_last_client:'other'}], notes,
  }, [], {project:true}), batch:[] as any[]};
  const result = await proposeCards(context, {
    project:'algebra', cards:[{front,back:'Zero'},{front:'Distinct question',back:'A fresh answer'}],
  });
  assert.match(result, /1 cards wait for approval.*skipped 1 duplicate/);
  assert.deepEqual(context.batch.map(row => row.values.payload.front), ['Distinct question']);
});

test('a failed active-note lookup never queues or approves a repeated card',async()=>{
  const c={...fakeContext({projects:[{id:'p',slug:'algebra',title:'Algebra',status:'active'}]},
    [],{project:true}),batch:[] as any[]};
  const original=c.db.from.bind(c.db);
  c.db.from=((table:string)=>{
    if(table!=='notes')return original(table);
    const response={data:null,error:{message:'Local test read interrupted'}};
    const query:any={select:()=>query,eq:()=>query,gt:()=>query,order:()=>query,
      limit:()=>Promise.resolve(response)};
    return query;
  }) as typeof c.db.from;
  await assert.rejects(proposeCards(c,{project:'algebra',direct:true,cards:[{front:'Existing',back:'Answer'}]}),/read interrupted/);
  assert.equal(c.batch.length,0);
});

test('a direct duplicate reports no new card instead of zero available cards',async()=>{
  const front='Existing question';
  const context={...fakeContext({
    projects:[{id:'p',slug:'algebra',title:'Algebra',status:'active'}],
    settings:[{connector_last_client:'other'}],
    notes:[{id:'n',project_id:'p',status:'active',front}],
  },[],{project:true}),batch:[] as any[]};
  const result=await proposeCards(context,{project:'algebra',direct:true,cards:[{front,back:'Answer'}]});
  assert.match(result,/^0 cards added; skipped 1 duplicate/);
  assert.equal(context.batch.length,0);
  assert.equal((context as any).next,'continue with the user');
});
