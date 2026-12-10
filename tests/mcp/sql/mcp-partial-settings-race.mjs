import assert from 'node:assert/strict'
import {openReaderDb} from './fixtures/reader.mjs'
import './fixtures/edge-imports.mjs'
const {edit}=await import('../../../supabase/functions/mcp/tools/control.ts')
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try{
 const {owner}=await f.student('settings-edits')
 const load=()=>f.value('select to_jsonb(s) value from settings s where user_id=$1',[owner]);
 async function plan(snapshot,patch,expected=false){
  const q={select:()=>q,eq:()=>q,maybeSingle:()=>({data:structuredClone(snapshot),error:null})};
  const c={userId:owner,batch:[],db:{from:t=>{assert.equal(t,'settings');return q}}};
  const result=await edit(c,{target:'settings',set:patch,...(expected?{expectedVersion:snapshot.version}:{})});return {result,batch:c.batch};
 }
 const staged=(snapshot,field,value,expected=false)=>plan(snapshot,{planning:{[field]:value}},expected);
 const commit=async state=>{
  try{const r=await f.as(null,()=>f.value("select mcp_commit($1,'edit','claude',$2,$3) value",[owner,state.result,JSON.stringify(state.batch)]),'service_role');return {action:r.action}}
  catch(e){return {code:e.code,error:e.message}}
 };
 const relevant=x=>({gap:x.planning.gap_minutes,minimum:x.planning.daily_minimum_minutes});
 const base=await load(),left=await staged(base,'gap_minutes',35),right=await staged(base,'daily_minimum_minutes',82),guarded=await staged(base,'daily_minimum_minutes',84,true);
 assert.ok((await commit(left)).action);
 const second=await commit(right);
 const row=await load();
 assert.equal(row.planning.gap_minutes,35,'an acknowledged first partial edit survives the second request');
 if(second.action)assert.equal(row.planning.daily_minimum_minutes,82);
 else assert.match(second.error,/changed|conflict|retry/i,'a stale merged section requests a retry');
 assert.match((await commit(guarded)).error,/changed|conflict|retry/i);
 const retry=await staged(await load(),'daily_minimum_minutes',82);
 assert.ok((await commit(retry)).action);
 assert.deepEqual(relevant(await load()),{gap:35,minimum:82});
 for(const op of ['seen','scalar','other section']){
  const prior=await load(),request=await staged(prior,'gap_minutes',prior.planning.gap_minutes+1);
  if(op==='seen')await f.as(null,()=>f.q('select public.mcp_seen($1)',[owner]),'service_role');
  else assert.ok((await commit(await plan(prior,op==='scalar'?{new_per_day:27}:{focus_defaults:{break_minutes:21}}))).action);
  assert.ok((await commit(request)).action,'unrelated '+op+' must not invalidate a pending planning edit');
 }
 const before=await load(),older=await plan(before,{ui:{tone:'warm'}});
 assert.ok((await commit(await plan(before,{ui:{futurePreference:{order:[2,1]}}}))).action);
 assert.match((await commit(older)).error,/changed|conflict|retry/i);
 assert.deepEqual((await load()).ui.futurePreference,{order:[2,1]});
 console.log('PASS overlapping planning-field edits preserve acknowledged data; explicit stale version rejects and ordinary fresh retry keeps both changes');
}finally{await f.db.close()}
