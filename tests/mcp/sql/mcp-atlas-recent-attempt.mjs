import './fixtures/edge-imports.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const { loadAtlasRows, renderAtlasRead } = await import('../../../supabase/functions/mcp/atlas.ts');
const { loadRows } = await import('../../../supabase/functions/mcp/adaptive.ts');
const { assemble } = await import('../../../supabase/functions/_shared/adaptive/facts.ts');
const { renderNode } = await import('../../../supabase/functions/_shared/adaptive/node.ts');
const { fakeContext, tablesFrom } = await import('../../unit/adaptive/fakedb.ts');
const { rowsFor, NOW } = await import('../../unit/adaptive/rows.ts');

test('the Atlas profile includes an attempt after the first 5,000 rows', async () => {
  const rows = rowsFor([{slug:'topology',cps:2,done:1,target:'2026-11-24'}]);
  const id = rows.concepts[0].id;
  const attempts = Array.from({length:5001}, (_, i) => ({
    id:i+1,occurred_at:new Date(NOW.getTime() - (5001-i)*60000).toISOString(),legacy_outcome:'pass',
  }));
  const attempt_tags = [{id:1,attempt_id:5001,concept_id:id,facet:'use',role:'target',stage:'E',result:'ok'}];
  const loaded = await loadAtlasRows(fakeContext({attempts,attempt_tags}));
  const profile = JSON.parse(renderAtlasRead({...rows,...loaded},{what:'profile',id},NOW))[0];
  const use = profile.facets.find((facet) => facet.facet === 'use');
  assert.equal(use?.sessions,1,'the latest tagged attempt contributes to the visible profile');
});

test('the current adaptive node includes evidence after the first 5,000 IDs',async()=>{
  const rows=rowsFor([{slug:'algebra',cps:2,done:1,target:'2026-11-26'}])
  const target=rows.concepts[0].id,other=rows.concepts[1].id
  const evidence=Array.from({length:5001},(_,i)=>({id:i+1,concept_id:i===5000?target:other,
   occurred_at:new Date(NOW.getTime()-(5001-i)*60000).toISOString(),kind:'attempt',level:'use',role:'primary',outcome:'pass',hint_level:0,
   novelty:'novel',origin:'claude',confidence:'high',ctx:{},voided_at:null}))
  const actual=await loadRows(fakeContext(tablesFrom(rows,{evidence}),[],{project:true}),NOW)
  const render=r=>renderNode(assemble(r,NOW),r,{id:target,depth:'digest'})
  assert.equal(render(actual),render({...actual,evidence}));
  assert.match(render(actual),/ev:5001/);
});
