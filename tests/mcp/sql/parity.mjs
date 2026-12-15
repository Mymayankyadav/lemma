// N94: PGlite-only, owner-authenticated app/MCP round trips.
// Incremental harness: the baseline dispatcher resources below exercise full
// cross-surface create/update/delete/undo. The strict coverage assertion and
// missing-path fixture prevent a future "parity" declaration by just counting
// registered resources without exercising their commands.
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {tsImport} from 'tsx/esm/api';
import {checkSessionProgressParity} from './fixtures/n191-session-progress-parity.mjs';
import {checkExamParity} from './fixtures/n240-exam-parity.mjs';
import {readerRegistry} from './fixtures/reader.mjs';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
const {readRegisteredResource}=await tsImport('../../../supabase/functions/mcp/tools/registry.ts',import.meta.url);
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();
const owner='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
const status=(value,resource,operation)=>{
 assert.equal(value?.status,'ok',resource+' '+operation+': command rejected');
 assert.ok(Number.isSafeInteger(value.actionNo)&&value.actionNo>0,
  resource+' '+operation+': missing audited action');
 assert.ok(Array.isArray(value.changed)&&value.changed.length>0,
  resource+' '+operation+': missing changed resource');
 return value;
};
const role=async name=>{
 await db.exec('reset role');
 await q("select set_config('test.uid','',false)");
 if(name)await db.exec('set role '+name);
};
const as=async id=>{
 await db.exec('reset role');
 await q("select set_config('test.uid',$1,false)",[id]);
 await db.exec('set role authenticated');
};
const command=(resource,operation,fields={})=>({
 schemaVersion:1,operationId:randomUUID(),resource,operation,...fields,
});
const mcp=async input=>(await q(
 'select public.mcp_command($1::uuid,$2::text,$3::jsonb) data',
 [owner,'chatgpt',JSON.stringify(input)]))[0].data;
const app=async(fn,input)=>(await q('select public.'+fn+'($1::jsonb) data',
 [JSON.stringify(input)]))[0].data;
const undo=async actionNo=>(await q(
 'select public.undo_action($1::uuid,$2::bigint,false) data',[owner,actionNo]))[0].data;
const safeName=v=>typeof v==='string'&&/^[a-z_][a-z0-9_]*$/.test(v);
const safeField=v=>typeof v==='string'&&/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(v);
/** A missing operation must fail by resource/operation, not be silently skipped. */
function requireCoverage(resource,operations,covered){
 for(const op of operations){
  if(!covered.has(op))throw Error('Missing parity round trip: '+resource+'.'+op);
 }
}
function requireFields(resource,fields,paths){
 for(const field of fields){
  const record=paths[field];
  if(!record||!record.appPath||!record.mcpPath||
     /\b(missing|unavailable)\b/i.test(record.appPath+' '+record.mcpPath))
   throw Error('Missing read/write path: '+resource+'.'+field);
 }
}
// Route registered MCP GET through N37's actual handler, backed by isolated
// PGlite. This adapter enforces the owner-filter and 50-row bound in SQL.
let registeredRows=[];
function registeredContext(userId){
 const allowed=new Set(registeredRows.map(r=>r.resource)),calls=[];
 return {userId,calls,db:{from(table){
  if(table!=='lemma_command_resources'&&!allowed.has(table))
   throw Error('Unregistered MCP table: '+table);
  const cond=[];
  const chain={
   select:()=>chain,
   eq:(field,value)=>{if(!safeField(field))throw Error('Unsafe MCP field');
    cond.push([field,value]);return chain;},
   order:(field)=>{if(field!=='id')throw Error('Unexpected MCP sort');return chain;},
   maybeSingle:async()=>({
    data:registeredRows.find(r=>cond.every(([k,v])=>r[k]===v))??null,error:null,
   }),
   range:async(start,end)=>{
    if(table==='lemma_command_resources'||!cond.some(([k,v])=>k==='user_id'&&v===userId))
     throw Error(table+': missing mandatory MCP owner filter');
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||
       start<0||end<start||end-start>=50)throw Error('Unbounded MCP query');
    const filter=cond.map(([k],i)=>'"'+k+'"=$'+(i+1)).join(' and ');
    const vals=cond.map(([,v])=>v),from='public."'+table+'"';
    const count=(await q('select count(*)::int n from '+from+' where '+filter,vals))[0].n;
    const data=await q('select * from '+from+' where '+filter+' order by id'+
     ' limit $'+(vals.length+1)+' offset $'+(vals.length+2),
     [...vals,end-start+1,start]);
    calls.push({table,userId,count});return {data,count,error:null};
   },
  };return chain;
 }}};
}
async function mcpPage(resource,id,userId=owner){
 const context=registeredContext(userId);
 const page=JSON.parse(await readRegisteredResource(context,{what:resource,id,limit:10},'get'));
 if(context.calls.length!==1)throw Error(resource+': MCP registered read not executed');
 return page;
}
// N94 (#1231, #1237): command-only resources are verified on the rows their
// operations change, so they have no table inventory of their own.
const COMMAND_ONLY=new Set(['card_schedule','review_corrections','session_event_corrections','session_progress','account_controls','atlas_graph_edits','atlas_link_proposals']);
const docsBase=new URL('../../../docs/v6/capability-registry/',import.meta.url);
/** The legacy mcp_commit allowlist (`allowed` in tools/control.ts) is a real MCP write path. */
async function legacyMcpFields(){
 const src=await readFile(new URL('../../../supabase/functions/mcp/tools/control.ts',import.meta.url),'utf8');
 const body=/const allowed:[^=]*=\{([\s\S]*?)\n\};/.exec(src);
 assert.ok(body,'N94: legacy MCP allowlist not found in tools/control.ts');
 const out=new Map();
 for(const m of body[1].matchAll(/(\w+):'([^']*)'/g))out.set(m[1],new Set(m[2].split(/\s+/).filter(Boolean)));
 return out;
}
async function openItems(){
 const next=await readFile(new URL('../../../NEXT.md',import.meta.url),'utf8');
 return new Set([...next.matchAll(/^## (N\d+(?:\.\d+)*)\b/gm)].map(m=>m[1]));
}
/** Every owner-editable column needs a registered command field or a legacy
 * MCP allowlist field. A column may instead be a tracked gap only when its
 * mcpPath starts with "none yet" and names an item still open in NEXT.md;
 * a tracked column that gains a path, or whose item closed, fails. */
async function capabilityPathGaps(registry){
 const manifest=JSON.parse(await readFile(new URL('lemma_command_resources.json',docsBase),'utf8'));
 const documented=new Set((manifest.resources||[]).map(r=>r.resource));
 const legacy=await legacyMcpFields(),open=await openItems();
 const gaps=[],tracked=[];
 for(const row of registry){
  if(!documented.has(row.resource))gaps.push(row.resource+': command metadata missing from capability manifest');
  if(COMMAND_ONLY.has(row.resource))continue;
  let cap;
  try{cap=JSON.parse(await readFile(new URL(row.resource+'.json',docsBase),'utf8'))}
  catch{gaps.push(row.resource+': capability columns document missing');continue}
  const accepted=new Set([...row.schema.fields,...(legacy.get(row.resource)||[])]);
  for(const [field,meta] of Object.entries(cap.columns||{})){
   if(meta.classification!=='owner-editable')continue;
   const marker=/^none yet\b/i.test(meta.mcpPath||'');
   const item=(/\b(N\d+(?:\.\d+)*)\b(?![\s\S]*\bN\d)/.exec(meta.mcpPath||'')||[])[1];
   const name=row.resource+'.'+field;
   if(accepted.has(field)){
    if(marker)gaps.push(name+': now has a registered path; remove its "none yet" marker');
   }else if(marker&&item&&open.has(item))tracked.push(name+' ('+item+')');
   else if(marker&&item)gaps.push(name+': tracked by '+item+', which is no longer open in NEXT.md');
   else gaps.push(name+': owner-editable field lacks registered command/read path');
  }
 }
 return {gaps,tracked};
}
const specs={
 capacity_overrides:{fn:'adaptive_facts_command',create:{on_date:'2026-11-18',minutes:90,reason:'parity'},
  update:{minutes:60},column:'minutes',updated:60},
 tasks:{fn:'task_command',create:{title:'MCP parity task',priority:'high'},
  update:{title:'App parity edited task'},column:'title',updated:'App parity edited task'},
 study_entries:{fn:'study_command',create:{source:'manual',intent:'MCP parity study'},
  update:{intent:'App parity edited study'},column:'intent',updated:'App parity edited study'},
 calendar_blocks:{fn:'study_command',create:{
  kind:'study',title:'MCP parity calendar',starts_at:'2026-11-06T08:00:00Z',
  ends_at:'2026-11-06T09:00:00Z',time_zone:'UTC'},
  update:{title:'App parity edited calendar'},column:'title',updated:'App parity edited calendar'},
 parked_thoughts:{fn:'parked_thoughts_command',create:{
  text:'MCP parity parked thought'},update:{text:'App parity edited thought'},
  updateOp:'edit',column:'text',updated:'App parity edited thought'},
 practice_topics:{fn:'practice_topics_command',create:{
  title:'MCP parity practice',next_due_date:'2028-06-19',
  cadence:{kind:'after_rating',daysByRating:[1,3,7,14]}},
  update:{title:'App parity edited practice'},column:'title',
  updated:'App parity edited practice'},
 presets:{fn:'presets_command',create:{label:'MCP parity preset',mode:'pomodoro',
  focus_minutes:25,break_minutes:5,long_break_minutes:15,cycles:4},
  update:{label:'App parity edited preset'},column:'label',updated:'App parity edited preset'},
 deadlines:{fn:'deadlines_command',create:{title:'MCP parity deadline',
  kind:'exam',due_kind:'date',due_date:'2028-04-21'},
  update:{title:'App parity edited deadline'},column:'title',updated:'App parity edited deadline'},
 study_goals:{fn:'study_goals_command',create:{
  period:'custom',start_date:'2028-01-01',end_date:'2028-01-07',time_zone:'UTC',target_minutes:45},
  update:{target_minutes:70},column:'target_minutes',updated:70},
 study_intervals:{fn:'study_command',create:{
  entry_id:null,kind:'focus',started_at:'2026-11-06T08:00:00Z',
  ended_at:'2026-11-06T08:20:00Z'},
  update:{kind:'break'},column:'kind',updated:'break'},
};
// Count only operations whose owner/MCP round trip has actually passed.
const exercised=new Map();
function mark(resource,...operations){
 let tested=exercised.get(resource);
 if(!tested){tested=new Set();exercised.set(resource,tested)}
 for(const op of operations)tested.add(op);
}
/** N169 append-only facts have no update or delete: create → exact replay → changed-payload conflict → owner and MCP reads → isolation → undo. */
async function createOnlyTrip(resource,patch,column,value){
 await role('service_role');
 const create=command(resource,'create',{patch});
 const created=status(await mcp(create),resource,'create');
 const id=created.changed.find(c=>c.id)?.id;
 assert.equal(created.changed.find(c=>c.id===id).version,1,resource+': unexpected initial version');
 const journal=(await q('select count(*)::int n from public.actions where user_id=$1',[owner]))[0].n;
 assert.deepEqual(await mcp(create),created,resource+': exact MCP retry differs');
 assert.equal((await mcp({...create,patch:{...patch,[column]:value+'x'}})).status,'conflict',resource+': changed payload should conflict');
 assert.equal((await q('select count(*)::int n from public.actions where user_id=$1',[owner]))[0].n,journal,resource+': replay journalled a second mutation');
 await assert.rejects(mcp(command(resource,'update',{target:{id},expectedVersion:1,patch:{}})),/append-only/,resource+': an update must be refused');
 await as(owner);
 const row=(await q('select * from public.'+resource+' where id=$1',[id]))[0];
 assert.ok(row&&row.user_id===owner,resource+': MCP-created row missing from the owner read');
 await role(null);
 const page=await mcpPage(resource,id);
 assert.equal(page.total,1,resource+': MCP owner read missing');
 assert.ok(!('user_id' in page.items[0]),resource+': MCP owner ID leakage');
 await as(other);
 assert.equal((await q('select count(*)::int n from public.'+resource+' where id=$1',[id]))[0].n,0,resource+': foreign owner can read the row');
 await role(null);
 assert.equal((await mcpPage(resource,id,other)).total,0,resource+': foreign owner can read the row through MCP');
 await as(owner);
 assert.equal(Number((await undo(created.actionNo)).undone),Number(created.actionNo),resource+': undo of the create failed');
 assert.equal((await q('select count(*)::int n from public.'+resource+' where id=$1',[id]))[0].n,0,resource+': undone create remains');
 mark(resource,'create');
}
/** N170: create → replay → second operation (revoke or delete) → isolation → undo of each, through the real MCP dispatcher. */
async function twoStepTrip(resource,patch,second,after){
 await role('service_role');
 const create=command(resource,'create',{patch});
 const created=status(await mcp(create),resource,'create');
 const id=created.changed.find(c=>c.id)?.id;
 assert.deepEqual(await mcp(create),created,resource+': exact MCP retry differs');
 await role(null);
 const page=await mcpPage(resource,id);
 assert.equal(page.total,1,resource+': MCP owner read missing');assert.ok(!('user_id' in page.items[0]),resource+': MCP owner ID leakage');
 await as(other);
 assert.equal((await q('select count(*)::int n from public.'+resource+' where id=$1',[id]))[0].n,0,resource+': foreign owner can read the row');
 await role('service_role');
 const stale=await mcp(command(resource,second,{target:{id},expectedVersion:9,patch:{}}));
 assert.equal(stale.status,'conflict',resource+': stale '+second+' was accepted');
 const done=status(await mcp(command(resource,second,{target:{id},expectedVersion:1,patch:{}})),resource,second);
 await role(null);
 assert.equal(await after(id),true,resource+': '+second+' had no effect');
 await as(owner);
 assert.equal(Number((await undo(done.actionNo)).undone),Number(done.actionNo),resource+': undo of '+second+' failed');
 assert.equal(await after(id),false,resource+': undo of '+second+' did not restore the row');
 // (undoing the create itself is stack-ordered behind the later actions; createOnlyTrip covers it for the other new resources)
 mark(resource,'create',second);
}
async function roundTrip(resource,details){
 // Requires a service-role command, a real authenticated app owner read/write,
 // then an MCP/owner re-read, logical deletion, and undo restoration.
 await role('service_role');
 const create=command(resource,'create',{patch:details.create});
 const created=status(await mcp(create),resource,'create');
 const id=created.changed.find(c=>c.id)?.id;
 assert.match(String(id),/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i,
  resource+': invalid created ID');
 const initialVersion=created.changed.find(c=>c.id===id)?.version;
 const intervalResource=resource==='study_intervals';
 assert.ok(Number.isSafeInteger(initialVersion)&&initialVersion>=1,
  resource+': receipt missing owner version');
 if(!intervalResource)assert.equal(initialVersion,1,resource+': unexpected initial version');
 const journalCount=(await q('select count(*)::int n from public.actions where user_id=$1',[owner]))[0].n;
 assert.deepEqual(await mcp(create),created,resource+': exact MCP retry differs');
 assert.equal((await q('select count(*)::int n from public.actions where user_id=$1',[owner]))[0].n,
  journalCount,resource+': replay created another audit action');
 // Reuse the operationId with a *valid different* field value. Some command
 // validators reject unknown fields before their receipt lookup, which would
 // only test envelope rejection rather than exact-once replay semantics.
 const altered=await mcp({...create,patch:{...create.patch,
  [details.column]:details.updated}});
 // D8 task dispatcher rejects a changed payload, whereas the original
 // study_command compatibility bridge intentionally returns its first
 // stored receipt for any same-operationId retry (N12 contract). Both must
 // prevent a second mutation or receipt; don't conflate the two policies.
 if(details.strictReceipt||['tasks','study_goals','presets','deadlines','parked_thoughts','practice_topics',
  'overlap_acknowledgements','capacity_overrides'].includes(resource))
  assert.equal(altered.status,'conflict',resource+': changed payload should conflict');
 else
  assert.deepEqual(altered,created,resource+': compatibility replay must return original receipt');
 assert.equal((await q('select count(*)::int n from public.actions where user_id=$1',[owner]))[0].n,
  journalCount,resource+': changed-payload retry journalled a second mutation');
 await as(owner);
 const row=(await q('select * from public.'+resource+' where id=$1',[id]))[0];
 assert.ok(row,resource+': MCP-created row missing from app owner read');
 assert.equal(row.user_id,owner,resource+': cross-owner create');
 // study_intervals has no row version: its command deliberately CASes the
 // containing study_entries.version. Compare the same owner-visible parent.
 const rowVersion=intervalResource?(await q('select version from public.study_entries where id=$1',
  [row.entry_id]))[0]?.version:row.version;
 assert.equal(rowVersion,initialVersion,resource+': app version differs from MCP receipt');
 const updateOp=details.updateOp||'update';
 const updateRequest=command(resource,updateOp,{
  target:{id},expectedVersion:rowVersion,patch:details.update});
 const updated=status(await app(details.fn,updateRequest),resource,'app update');
 assert.equal(updated.changed.find(c=>c.id===id)?.version,initialVersion+1,
  resource+': app/command version mismatch');
 // The PGlite service_role fixture is only granted the dispatcher RPC,
 // not direct table SELECT. Inspect through the fixture administrator; keep
 // the owner predicate so the cross-surface field comparison stays scoped.
 await role(null);
 const after=(await q('select * from public.'+resource+' where id=$1 and user_id=$2',
  [id,owner]))[0];
 assert.equal(after[details.column],details.updated,
  resource+': app edit absent from MCP owner view');
 const afterVersion=intervalResource?(await q('select version from public.study_entries where id=$1',
  [after.entry_id]))[0]?.version:after.version;
 assert.equal(afterVersion,initialVersion+1,resource+': persisted row has stale version');
 const mcpResult=await mcpPage(resource,id);
 assert.equal(mcpResult.total,1,resource+': MCP owner read missing app update');
 assert.equal(mcpResult.items[0][details.column],details.updated,
  resource+': MCP registered projection disagrees with app update');
 assert.ok(!('user_id' in mcpResult.items[0]),resource+': MCP owner ID leakage');
 const registeredFields=registeredRows.find(r=>r.resource===resource).schema.fields;
 // A command registry also lists patch fields belonging to related resources:
 // parking conversion accepts task fields; practice record creates events.
 // Those are command inputs, not columns in the current resource's GET row.
 const cap=JSON.parse(await readFile(new URL(resource+'.json',
  new URL('../../../docs/v6/capability-registry/',import.meta.url)),'utf8'));
 const persisted=new Set(Object.keys(cap.columns||{}));
 const payloadOnly=registeredFields.filter(field=>!persisted.has(field)).sort();
 const expectedRelated={
  parked_thoughts:['title','body','estimate_minutes','priority','due_kind',
   'due_date','due_at','position','subject_id','project_id','checkpoint_id'],
  practice_topics:['rating','occurred_at','response','minutes'],
 };
 assert.deepEqual(payloadOnly,[...(expectedRelated[resource]||[])].sort(),
  resource+': unexpected command-only input fields without a read path');
 const visibleFields=registeredFields.filter(field=>persisted.has(field));
 requireFields(resource,visibleFields,Object.fromEntries(visibleFields.map(field=>[
  field,{appPath:Object.hasOwn(after,field)?'owner app row':'missing',
   mcpPath:Object.hasOwn(mcpResult.items[0],field)?'MCP GET projection':'missing'}
 ])));
 await role('service_role');
 const stale=await mcp(command(resource,updateOp,{
  target:{id},expectedVersion:initialVersion,patch:details.update}));
 assert.equal(stale.status,'conflict',resource+': stale MCP update was accepted');
 const deleted=status(await mcp(command(resource,'delete',{
  target:{id},expectedVersion:initialVersion+1,patch:{}})),resource,'delete');
 await as(owner);
 assert.equal((await q('select count(*)::int n from public.'+resource+
  ' where id=$1',[id]))[0].n,0,resource+': deleted row remains app-visible');
 const restored=await undo(deleted.actionNo);
 assert.equal(Number(restored.undone),Number(deleted.actionNo),
  resource+': undo could not restore deletion');
 const returned=(await q('select * from public.'+resource+' where id=$1',[id]))[0];
 assert.equal(returned[details.column],details.updated,
  resource+': restored data mismatch');
 const restoredVersion=intervalResource?(await q('select version from public.study_entries where id=$1',
  [returned.entry_id]))[0]?.version:returned.version;
 assert.equal(restoredVersion,initialVersion+1,resource+': restored version mismatch');
 await as(other);
 assert.equal((await q('select count(*)::int n from public.'+resource+
  ' where id=$1',[id]))[0].n,0,resource+': foreign owner could read restored row');
 await role(null);
 assert.equal((await mcpPage(resource,id,other)).total,0,
  resource+': foreign owner can read restored row through MCP');
 const action=(await q('select user_id,source from public.actions where no=$1',
  [created.actionNo]))[0];
 assert.equal(action.user_id,owner,resource+': incorrect journal owner');
 assert.equal(action.source,'chatgpt',resource+': MCP source not preserved');
 mark(resource,'create',updateOp,'delete');
 return id;
}
try{
 await db.exec("create role anon;create role authenticated;create role service_role;"+
  "create schema auth;create schema extensions;create table auth.users(id uuid primary key);"+
  "create function auth.uid() returns uuid language sql as $auth$ "+
  "select coalesce(nullif(coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb->>'sub','')::uuid,"+
  "nullif(current_setting('test.uid',true),'')::uuid) $auth$;"+
  "create function extensions.gen_random_bytes(n int) returns bytea language sql as $bytes$ "+
  "select decode(repeat('00',n),'hex') $bytes$;"+
  "grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;");
 await db.exec(oauthProviderSchemaSql);
 const dir=new URL('../../../supabase/migrations/',import.meta.url);
 for(const file of (await readdir(dir)).filter(n=>n.endsWith('.sql')&&!n.includes('_storage')).sort())
  await db.exec(await readFile(new URL(file,dir),'utf8'));
 await q('insert into auth.users(id) values($1),($2)',[owner,other]);
 await q("insert into public.settings(user_id,connector_secret) values($1,$2)",
  [owner,'a'.repeat(48)]);
 await q("insert into public.settings(user_id,connector_secret) values($1,$2)",
  [other,'b'.repeat(48)]);
 const rows=await q('select resource,"schema",command_fn,mcp_ok from public.lemma_command_resources order by resource');
 // App-only reader lifecycles run in reader-commands.mjs. Every other
 // resource must still pass the complete MCP round trip.
 assert.deepEqual(rows.filter(row=>!row.mcp_ok),[...readerRegistry].sort((a,b)=>a.resource.localeCompare(b.resource)),
  'only the reader command contract may be app-only');
 const registry=rows.filter(row=>row.mcp_ok);
 registeredRows=registry;
 assert.ok(registry.length>=4,'missing baseline registered resources');
 assert.equal(new Set(rows.map(x=>x.resource)).size,rows.length,
  'duplicate command registry resources');
 for(const row of rows){
  assert.ok(safeName(row.resource),row.resource+': unsafe resource identifier');
  assert.ok(safeName(row.command_fn),row.resource+': unsafe function identifier');
  assert.ok(Array.isArray(row.schema?.operations)&&row.schema.operations.length,
   row.resource+': operations missing');
  assert.ok(Array.isArray(row.schema.fields),row.resource+': fields missing');
  for(const x of [...row.schema.operations,...row.schema.fields])
   assert.ok(safeField(x),row.resource+': invalid operation/field '+x);
 }
 // A deliberately incomplete fixture MUST fail by resource and field.
 assert.throws(()=>requireCoverage('missing_fixture',['create','update','delete'],
  new Set(['create','update'])),/missing_fixture.delete/);
 assert.throws(()=>requireFields('missing_fixture',['title','summary'],
  {title:{appPath:'app',mcpPath:'mcp'}}),/missing_fixture.summary/);
 const {gaps:capabilityGaps,tracked:trackedGaps}=await capabilityPathGaps(registry);
 assert.deepEqual(capabilityGaps,[],'N94 untracked capability path gaps: '+capabilityGaps.join('; '));
 console.log('N94 tracked capability gaps ('+trackedGaps.length+'): '+trackedGaps.join(', '));
  console.log('PASS N94 registry metadata and missing-operation/path fixtures');

 const registered=new Map(registry.map(row=>[row.resource,row]));
 for(const resource of Object.keys(specs)){
  const row=registered.get(resource);
  assert.ok(row,resource+': missing dispatcher registration');
  // A resource can expose a real owner edit as `edit` rather than `update`.
  // Validate precisely the command invoked by this fixture, not a generic
  // operation name the registry never promised.
  for(const operation of ['create',specs[resource].updateOp||'update','delete'])
   assert.ok(row.schema.operations.includes(operation),resource+'.'+operation+
    ': missing declared operation');
 }
 // A saved manual entry owns the interval used below, so its creation and
 // final deletion must be ordered around the interval round trip.
 const planTaskId=await roundTrip('tasks',specs.tasks);
 const presetId=await roundTrip('presets',specs.presets);
 // Non-CRUD owner preset lifecycle must preserve the exact version and
 // archived state across the MCP path, and generic undo must invert restore.
 await role('service_role');
 const reorderedPreset=status(await mcp(command('presets','reorder',{
  target:{id:presetId},expectedVersion:2,patch:{position:7}
 })),'presets','reorder');
 assert.equal(reorderedPreset.changed[0].version,3);
 await role(null);
 assert.equal((await q('select position from public.presets where id=$1',[presetId]))[0].position,7);
 assert.equal((await mcpPage('presets',presetId)).items[0].position,7);
 mark('presets','reorder');
 await role('service_role');
 let presetRestoreAction;
 for(const [operation,expectedVersion,isArchived] of [
  ['archive',3,true],['restore',4,false]
 ]){
  const receipt=status(await mcp(command('presets',operation,{
   target:{id:presetId},expectedVersion,patch:{}
  })),'presets',operation);
  assert.equal(receipt.changed[0].version,expectedVersion+1);
  await role(null);
  const row=(await q('select archived_at,version from public.presets where id=$1 and user_id=$2',
   [presetId,owner]))[0];
  assert.equal(Boolean(row.archived_at),isArchived,'presets.'+operation+': app archive mismatch');
  assert.equal(row.version,expectedVersion+1);
  const page=await mcpPage('presets',presetId);
  assert.equal(page.total,1,'presets.'+operation+': owner MCP read');
  assert.equal(page.items[0].version,expectedVersion+1,
   'registered MCP projection version mismatch');
  mark('presets',operation);
  if(operation==='restore')presetRestoreAction=receipt.actionNo;
  await role('service_role');
 }
 await as(owner);
 assert.equal((await undo(presetRestoreAction)).undone,presetRestoreAction,
  'presets: undo restore not journalled');
 await role(null);
 assert.ok((await q('select archived_at from public.presets where id=$1',
  [presetId]))[0].archived_at,'presets: undo restore should re-archive');
 const deadlineId=await roundTrip('deadlines',specs.deadlines);
 await role('service_role');
 let deadlineRestoreAction;
 for(const [operation,expectedVersion,want] of [
  ['complete',2,'done'],['reopen',3,'open'],
  ['cancel',4,'cancelled'],['restore',5,'open'],
 ]){
  const receipt=status(await mcp(command('deadlines',operation,{
   target:{id:deadlineId},expectedVersion,patch:{}
  })),'deadlines',operation);
  assert.equal(receipt.changed[0].version,expectedVersion+1,
   'deadlines.'+operation+': version mismatch');
  await role(null);
  const persisted=(await q('select status,version from public.deadlines where id=$1',
   [deadlineId]))[0];
  assert.equal(persisted.status,want,'deadlines.'+operation+': state mismatch');
  assert.equal(persisted.version,expectedVersion+1);
  assert.equal((await mcpPage('deadlines',deadlineId)).total,1,
   'deadlines.'+operation+': MCP owner read missing');
  if(operation==='restore')deadlineRestoreAction=receipt.actionNo;
  mark('deadlines',operation);
  await role('service_role');
 }
 await as(owner);
 assert.equal((await undo(deadlineRestoreAction)).undone,deadlineRestoreAction,
  'deadline restore undo must remain journalled');
 assert.equal((await q('select status,version from public.deadlines where id=$1',
  [deadlineId]))[0].status,'cancelled');
 const goalId=await roundTrip('study_goals',specs.study_goals);
 await role('service_role');
 let goalRestoreAction;
 for(const [operation,expectedVersion,isArchived] of [
  ['archive',2,true],['restore',3,false]
 ]){
  const receipt=status(await mcp(command('study_goals',operation,{
   target:{id:goalId},expectedVersion,patch:{}
  })),'study_goals',operation);
  assert.equal(receipt.changed[0].version,expectedVersion+1);
  await role(null);
  const row=(await q('select archived_at,version from public.study_goals where id=$1 and user_id=$2',
   [goalId,owner]))[0];
  assert.equal(Boolean(row.archived_at),isArchived,'study_goals.'+operation+': app archive mismatch');
  assert.equal(row.version,expectedVersion+1);
  const page=await mcpPage('study_goals',goalId);
  assert.equal(page.total,1,'study_goals.'+operation+': owner MCP read');
  assert.equal(page.items[0].version,expectedVersion+1,
   'registered MCP projection version mismatch');
  mark('study_goals',operation);
  if(operation==='restore')goalRestoreAction=receipt.actionNo;
  await role('service_role');
 }
 await as(owner);
 assert.equal((await undo(goalRestoreAction)).undone,goalRestoreAction,
  'study_goals: undo restore not journalled');
 await role(null);
 assert.ok((await q('select archived_at from public.study_goals where id=$1',
  [goalId]))[0].archived_at,'study_goals: undo restore should re-archive');
 const entryId=await roundTrip('study_entries',specs.study_entries);
 const calendarId=await roundTrip('calendar_blocks',specs.calendar_blocks);
 // Preserve the legacy calendar replay assertion above and separately verify
 // the stricter receipt identity used by requests carrying N191 fields.
 const recurringCalendar={...specs.calendar_blocks,strictReceipt:true,
  create:{...specs.calendar_blocks.create,buffer_before_minutes:5,buffer_after_minutes:10,
   weekly_rule:{firstDate:'2026-11-06',lastDate:'2026-11-13',weekdays:[5],start:{time:'08:00'},end:{time:'09:00'}}},
  update:{...specs.calendar_blocks.update,buffer_before_minutes:15,buffer_after_minutes:20,
   weekly_rule:{firstDate:'2026-11-06',lastDate:'2026-11-13',weekdays:[5],start:{time:'09:00'},end:{time:'10:00'}}}};
 const recurringCalendarId=await roundTrip('calendar_blocks',recurringCalendar);
 await as(owner);
 const calendarFields=(await q('select weekly_rule,buffer_before_minutes,buffer_after_minutes from public.calendar_blocks where id=$1',[recurringCalendarId]))[0];
 assert.deepEqual(calendarFields,{weekly_rule:recurringCalendar.update.weekly_rule,buffer_before_minutes:15,buffer_after_minutes:20},
  'calendar_blocks: the three N191 fields must survive app update, deletion and undo');
 await role(null);
 const calendarPage=(await mcpPage('calendar_blocks',recurringCalendarId)).items[0];
 for(const field of ['weekly_rule','buffer_before_minutes','buffer_after_minutes'])
  assert.deepEqual(calendarPage[field],calendarFields[field],'calendar_blocks: registered MCP read loses '+field);
 // An exception is an append-only revision of an occurrence. Exercise its
 // actual app write, registered MCP read/write, replay, version and undo path.
 const occurrenceRequest=command('calendar_occurrence_changes','create',{expectedVersion:0,patch:{
  series_id:recurringCalendarId,original_date:'2026-11-06',original_zone:'UTC',revision:1,kind:'move',
  starts_local:'2026-11-06T10:00',ends_local:'2026-11-06T11:00',start_fold:null,end_fold:null}});
 await as(owner);
 const occurrence=status(await app('calendar_occurrence_changes_command',occurrenceRequest),'calendar_occurrence_changes','create');
 const occurrenceId=occurrence.changed[0].id;
 assert.deepEqual(await app('calendar_occurrence_changes_command',occurrenceRequest),occurrence);
 await role(null);
 assert.equal((await mcpPage('calendar_occurrence_changes',occurrenceId)).items[0].revision,1);
 assert.equal((await mcpPage('calendar_occurrence_changes',occurrenceId,other)).total,0);
 await as(other);
 assert.equal((await q('select count(*)::int n from public.calendar_occurrence_changes where id=$1',[occurrenceId]))[0].n,0);
 await role('service_role');
 await assert.rejects(q('select public.mcp_command($1,$2,$3::jsonb)',[other,'chatgpt',JSON.stringify({...occurrenceRequest,operationId:randomUUID()})]),
  /Calendar series not found/,'calendar_occurrence_changes: foreign owner cannot append an exception');
 assert.deepEqual(await mcp(occurrenceRequest),occurrence,'App receipt must replay through MCP');
 assert.equal((await mcp({...occurrenceRequest,patch:{...occurrenceRequest.patch,ends_local:'2026-11-06T12:00'}})).status,'conflict');
 assert.equal((await mcp({...occurrenceRequest,operationId:randomUUID()})).status,'conflict','Stale occurrence revision accepted');
 const nextOccurrence=command('calendar_occurrence_changes','create',{expectedVersion:1,
  patch:{series_id:recurringCalendarId,original_date:'2026-11-06',original_zone:'UTC',revision:2,kind:'cancel'}});
 const canceledOccurrence=status(await mcp(nextOccurrence),'calendar_occurrence_changes','create');
 assert.deepEqual(await mcp(nextOccurrence),canceledOccurrence);
 await as(owner);
 assert.equal((await q('select kind from public.calendar_occurrence_changes where id=$1',[canceledOccurrence.changed[0].id]))[0].kind,'cancel');
 assert.equal(Number((await undo(canceledOccurrence.actionNo)).undone),Number(canceledOccurrence.actionNo));
 assert.equal((await q('select count(*)::int n from public.calendar_occurrence_changes where id=$1',[canceledOccurrence.changed[0].id]))[0].n,0);
 assert.equal(Number((await undo(occurrence.actionNo)).undone),Number(occurrence.actionNo));
 assert.equal((await q('select count(*)::int n from public.calendar_occurrence_changes where series_id=$1',[recurringCalendarId]))[0].n,0);
 mark('calendar_occurrence_changes','create');
 await roundTrip('study_intervals',{...specs.study_intervals,
  create:{...specs.study_intervals.create,entry_id:entryId}});

 // N46.2: owner and MCP day plan lifecycle with *real* task/block versions.
 await role('service_role');
 const newPlan=command('day_plans','create',{patch:{
  plan_date:'2026-11-06',time_zone:'UTC',
  intention:'N94 planner draft',capacity_minutes:75,
  availability:{sources:[]},ritual:{}}});
 const madePlan=status(await mcp(newPlan),'day_plans','create');
 const planId=madePlan.plan.id;
 assert.equal(madePlan.plan.version,1);
 assert.deepEqual(await mcp(newPlan),madePlan,'day_plans: exact create replay');
 assert.equal((await mcp({...newPlan,patch:{...newPlan.patch,
  intention:'Changed command payload'}})).status,'conflict',
  'day_plans: changed operationId payload must conflict');
 await as(owner);
 assert.equal((await q('select intention from public.day_plans where id=$1',
  [planId]))[0].intention,'N94 planner draft');
 const editedPlan=status(await app('day_plans_command',command('day_plans','update',{
  target:{id:planId},expectedVersion:1,patch:{intention:'N94 app-edited plan'}
 })),'day_plans','update');
 assert.equal(editedPlan.plan.version,2);
 await role(null);
 const pagePlan=await mcpPage('day_plans',planId);
 assert.equal(pagePlan.total,1,'day_plans: MCP registered GET missing');
 assert.equal(pagePlan.items[0].intention,'N94 app-edited plan');
 assert.equal(pagePlan.items[0].version,2);
 assert.equal((await mcpPage('day_plans',planId,other)).total,0,
  'day_plans: foreign owner MCP read');
 const schemaPlan=registered.get('day_plans').schema.fields;
 const capPlan=JSON.parse(await readFile(new URL('day_plans.json',
  new URL('../../../docs/v6/capability-registry/',import.meta.url)),'utf8')).columns;
 assert.deepEqual(schemaPlan.filter(x=>!Object.hasOwn(capPlan,x)),['items','carry_over'],
  'day_plans: undocumented command-only payload');
 const readPlan=(await q('select * from public.day_plans where id=$1 and user_id=$2',
  [planId,owner]))[0];
 const fieldsPlan=schemaPlan.filter(x=>Object.hasOwn(capPlan,x));
 requireFields('day_plans',fieldsPlan,Object.fromEntries(fieldsPlan.map(key=>[
  key,{appPath:Object.hasOwn(readPlan,key)?'app owner row':'missing',
   mcpPath:Object.hasOwn(pagePlan.items[0],key)?'registered GET':'missing'}
 ])));
 await role('service_role');
 assert.equal((await mcp(command('day_plans','update',{
  target:{id:planId},expectedVersion:1,patch:{intention:'Stale'}
 }))).status,'conflict','day_plans: stale owner version accepted');
 // service_role's PGlite fixture is not BYPASSRLS. Source snapshots must
 // be read as the test harness, not as the privileged MCP dispatcher.
 await role(null);
 const currentTaskVersion=(await q('select version from public.tasks where user_id=$1 and id=$2',
  [owner,planTaskId]))[0].version;
 const currentBlockVersion=(await q('select version from public.calendar_blocks where user_id=$1 and id=$2',
  [owner,calendarId]))[0].version;
 const sourceSnapshot={sources:[
  {resource:'tasks',id:planTaskId,version:currentTaskVersion},
  {resource:'calendar_blocks',id:calendarId,version:currentBlockVersion},
 ]};
 await role('service_role');
 const planPreview=command('day_plans','preview',{target:{id:planId},
  expectedVersion:2,patch:{availability:sourceSnapshot,items:[{
   task_id:planTaskId,calendar_block_id:calendarId,
   disposition:'placed',reason:null,position:0,
  }]}});
 const previewedPlan=status(await mcp(planPreview),'day_plans','preview');
 assert.equal(previewedPlan.plan.status,'previewed');
 assert.equal(previewedPlan.plan.version,3);
 assert.deepEqual(await mcp(planPreview),previewedPlan,
  'day_plans: exact preview replay duplicated item');
 assert.ok(previewedPlan.changed.some(c=>c.resource==='day_plan_items'),
  'day_plans: preview receipt omitted item journal');
 await as(owner);
 const planItems=await q('select task_id,calendar_block_id,disposition from public.day_plan_items where plan_id=$1',[planId]);
 assert.deepEqual(planItems,[{task_id:planTaskId,
  calendar_block_id:calendarId,disposition:'placed'}],
  'day_plans: owner app preview items disagree');
 await role('service_role');
 const committedPlan=status(await mcp(command('day_plans','commit',{
  target:{id:planId},expectedVersion:3,patch:{}
 })),'day_plans','commit');
 assert.equal(committedPlan.plan.status,'committed');
 assert.equal(committedPlan.plan.version,4);
 await role(null);
 assert.equal((await mcpPage('day_plans',planId)).items[0].version,4,
  'day_plans: MCP GET cannot see commit');
 await role('service_role');
 const closedPlan=status(await mcp(command('day_plans','close',{
  target:{id:planId},expectedVersion:4,patch:{ritual:{reviewed:true},
   tomorrow_first_task_id:planTaskId,carry_over:[{task_id:planTaskId,reason:'Tomorrow priority'}]}
 })),'day_plans','close');
 assert.equal(closedPlan.plan.status,'closed');
 assert.equal(closedPlan.plan.tomorrow_first_task_id,planTaskId);
 assert.equal(closedPlan.plan.version,5);
 await as(owner);
 const carried=await q('select disposition,reason,calendar_block_id from public.day_plan_items where plan_id=$1 and task_id=$2',[planId,planTaskId]);
 assert.ok(carried.length>0&&carried.every(x=>x.disposition==='carried_over'&&x.reason==='Tomorrow priority'&&x.calendar_block_id===null));
 await as(owner);
 assert.deepEqual((await q('select ritual from public.day_plans where id=$1',
  [planId]))[0].ritual,{reviewed:true},
  'day_plans: app close ritual mismatch');
 await role('service_role');
 const reopenedPlan=status(await mcp(command('day_plans','reopen',{
  target:{id:planId},expectedVersion:5,patch:{}
 })),'day_plans','reopen');
 assert.equal(reopenedPlan.plan.status,'committed');
 assert.equal(reopenedPlan.plan.version,6);
 await as(owner);
 assert.equal((await undo(reopenedPlan.actionNo)).undone,reopenedPlan.actionNo,
  'day_plans: reopen undo missing');
 await role(null);
 const undoPlan=(await q('select status,closed_at from public.day_plans where id=$1',
  [planId]))[0];
 assert.equal(undoPlan.status,'closed','day_plans: undo did not re-close');
 assert.ok(undoPlan.closed_at,'day_plans: undo lost closure instant');
 mark('day_plans','create','update','preview','commit','close','reopen');
 // N107 commit_placements: one atomic MCP batch, app owner read, exact replay,
 // changed-payload conflict, foreign-owner isolation and whole-action undo.
 await role(null);
 const placeTask=(await q("insert into public.tasks(user_id,title) values($1,'N94 parity placement') returning id,version",
  [owner]))[0];
 const placeDay={plan_date:'2029-03-05',time_zone:'UTC',intention:'Parity placement',
  capacity_minutes:60,sources:[{resource:'tasks',id:placeTask.id,version:placeTask.version}],
  placements:[{task_id:placeTask.id,title:'Parity study',starts_at:'2029-03-05T08:00:00Z',
   ends_at:'2029-03-05T09:00:00Z',position:0}],unplaced:[]};
 await role('service_role');
 const placeRequest=command('day_plans','commit_placements',{patch:{days:[placeDay]}});
 const placed=await mcp(placeRequest);
 assert.equal(placed.status,'ok','day_plans.commit_placements: MCP batch refused');
 assert.ok(Number.isSafeInteger(placed.actionNo),'day_plans.commit_placements: receipt action missing');
 assert.deepEqual(await mcp(placeRequest),placed,'day_plans.commit_placements: exact replay');
 assert.equal((await mcp({...placeRequest,patch:{days:[{...placeDay,intention:'Changed'}]}})).status,
  'conflict','day_plans.commit_placements: changed payload must conflict');
 await as(owner);
 const placedPlan=(await q("select id,status from public.day_plans where plan_date='2029-03-05'"))[0];
 assert.equal(placedPlan?.status,'committed','day_plans.commit_placements: app cannot read committed plan');
 assert.equal((await q('select count(*)::int n from public.calendar_blocks where task_id=$1',
  [placeTask.id]))[0].n,1,'day_plans.commit_placements: app cannot read the created block');
 await role(null);
 assert.equal((await mcpPage('day_plans',placedPlan.id)).total,1,
  'day_plans.commit_placements: registered MCP GET missing');
 assert.equal((await mcpPage('day_plans',placedPlan.id,other)).total,0,
  'day_plans.commit_placements: foreign owner MCP read');
 await as(other);
 assert.equal((await q("select count(*)::int n from public.day_plans where plan_date='2029-03-05'"))[0].n,0,
  'day_plans.commit_placements: foreign owner app read');
 await as(owner);
 assert.equal((await undo(placed.actionNo)).undone,placed.actionNo,
  'day_plans.commit_placements: whole-action undo rejected');
 await role(null);
 assert.equal((await q("select count(*)::int n from public.day_plans where plan_date='2029-03-05'"))[0].n,0,
  'day_plans.commit_placements: undo left the plan');
 assert.equal((await q('select count(*)::int n from public.calendar_blocks where task_id=$1',
  [placeTask.id]))[0].n,0,'day_plans.commit_placements: undo left the block');
 mark('day_plans','commit_placements');

 // An acknowledgement validates two existing *current-version* owner
 // participants before every update; a stale version is rejected by its
 // trigger. Use the records already round-tripped above, not mock IDs.
 await role(null);
 const entryVersion=(await q('select version from public.study_entries where id=$1 and user_id=$2',
  [entryId,owner]))[0].version;
 const calendarVersion=(await q('select version from public.calendar_blocks where id=$1 and user_id=$2',
  [calendarId,owner]))[0].version;
 const ackParticipants=[
  {kind:'entry',id:entryId,version:entryVersion},
  {kind:'block',id:calendarId,version:calendarVersion},
 ];
 await roundTrip('overlap_acknowledgements',{
  fn:'overlap_acknowledgements_command',
  create:{participants:ackParticipants,
   starts_at:'2026-11-06T08:05:00Z',ends_at:'2026-11-06T08:25:00Z',
   disposition:'keep_both',reason:'Acknowledged shared time'},
  update:{reason:'App reviewed overlap'},
  column:'reason',updated:'App reviewed overlap',
 });

 // A second study entry must exercise all six versioned timer lifecycle
 // verbs through the real dispatcher (not a fabricated SQL state change).
 // The saved-entry read path exposes version through registered MCP GET even
 // though status is command-managed and intentionally omitted from projection.
 await role('service_role');
 const timerCreate=command('study_entries','create',{
  patch:{source:'timer',intent:'N94 lifecycle timer'},
 });
 const timerReceipt=status(await mcp(timerCreate),'study_entries','create');
 const timerId=timerReceipt.changed.find(x=>x.id)?.id;
 assert.ok(timerId,'study_entries: timer lifecycle create lacked ID');
 assert.deepEqual(await mcp(timerCreate),timerReceipt,'study_entries: timer create retry');
 let timerVersion=timerReceipt.changed.find(x=>x.id===timerId)?.version;
 assert.equal(timerVersion,1,'study_entries: new timer version');
 for(const [operation,expectedStatus,patch] of [
  ['start','running',{}],['pause','paused',{}],['resume','running',{}],
  ['break','paused',{}],['resume','running',{}],
  ['save','saved',{reflection:'N94 lifecycle finished'}],
 ]){
  const request=command('study_entries',operation,{
   target:{id:timerId},expectedVersion:timerVersion,patch,
  });
  const result=status(await mcp(request),'study_entries',operation);
  assert.equal(result.changed.find(x=>x.id===timerId)?.version,timerVersion+1,
   'study_entries.'+operation+': changed version mismatch');
  assert.deepEqual(await mcp(request),result,
   'study_entries.'+operation+': exact replay changed receipt');
  timerVersion++;
  await as(owner);
  const row=(await q('select status,version from public.study_entries where id=$1',
   [timerId]))[0];
  assert.deepEqual(row,{status:expectedStatus,version:timerVersion},
   'study_entries.'+operation+': authenticated app status/version mismatch');
  await role(null);
  const page=await mcpPage('study_entries',timerId);
  assert.equal(page.total,1,'study_entries.'+operation+': registered read missing');
  assert.equal(page.items[0].version,timerVersion,
   'study_entries.'+operation+': MCP version differs from app');
  assert.equal((await mcpPage('study_entries',timerId,other)).total,0,
   'study_entries.'+operation+': foreign owner MCP read');
  mark('study_entries',operation);
  await role('service_role');
 }
 // N109: the registered N52 controls are real audited MCP round trips,
 // not metadata-only coverage. All three are owner-versioned, replayable
 // and visible through the registered owner GET projection.
 const phaseDraft=status(await mcp(command('study_entries','create',{
  patch:{source:'timer',intent:'N109 MCP phase parity'}
 })),'study_entries','create');
 const phaseId=phaseDraft.changed[0].id;
 const phaseStart=status(await mcp(command('study_entries','start',{
  target:{id:phaseId},expectedVersion:1,patch:{}
 })),'study_entries','start');
 await role(null);
 // Five minutes of actual focused interval makes one minute eligible for
 // exclusion after the phase is advanced. No client duration is trusted.
 await q("update public.study_intervals set started_at=now()-interval '5 minutes' where entry_id=$1 and kind='focus' and ended_at is null",[phaseId]);
 await role('service_role');
 const takeRequest=command('study_entries','take_lease',{
  target:{id:phaseId},expectedVersion:phaseStart.changed[0].version,
  patch:{device:'n94-mcp-device',lease_minutes:5},
 });
 const taken=status(await mcp(takeRequest),'study_entries','take_lease');
 assert.deepEqual(await mcp(takeRequest),taken,'take_lease replay');
 assert.equal((await mcp({...takeRequest,patch:{device:'other-device'}})).status,'conflict',
  'take_lease changed payload reused operation ID');
 assert.equal(taken.entry.lease_device,'n94-mcp-device');
 await role(null);
 assert.equal((await mcpPage('study_entries',phaseId)).items[0].version,taken.entry.version);
 await role('service_role');
 const phaseRequest=command('study_entries','next_phase',{
  target:{id:phaseId},expectedVersion:taken.entry.version,
  patch:{device:'n94-mcp-device',lease_version:taken.entry.lease_version,energy:'steady'},
 });
 const phased=status(await mcp(phaseRequest),'study_entries','next_phase');
 assert.deepEqual(await mcp(phaseRequest),phased,'next_phase replay');
 assert.equal(phased.entry.phase,'break','N94 MCP mode failed to enter break');
 const stale=await mcp(command('study_entries','next_phase',{
  target:{id:phaseId},expectedVersion:taken.entry.version,
  patch:{device:'n94-mcp-device',lease_version:taken.entry.lease_version},
 }));
 assert.equal(stale.status,'conflict','next_phase accepted stale version');
 const exclusionRequest=command('study_entries','exclude_minutes',{
  target:{id:phaseId},expectedVersion:phased.entry.version,
  patch:{device:'n94-mcp-device',lease_version:taken.entry.lease_version,
   minutes:1,reason:'Observed distraction'},
 });
 const excluded=status(await mcp(exclusionRequest),'study_entries','exclude_minutes');
 assert.deepEqual(await mcp(exclusionRequest),excluded,'exclude_minutes replay');
 assert.equal(excluded.entry.excluded_intervals.length,1);
 await role(null);
 const resultPage=await mcpPage('study_entries',phaseId);
 assert.equal(resultPage.items[0].version,excluded.entry.version);
 assert.equal((await mcpPage('study_entries',phaseId,other)).total,0);
 await role('service_role');
 await assert.rejects(q('select public.mcp_command($1::uuid,$2::text,$3::jsonb)',
  [other,'chatgpt',JSON.stringify(command('study_entries','take_lease',{
   target:{id:phaseId},expectedVersion:excluded.entry.version,
   patch:{device:'foreign-device'}
  }))]),/not found for owner/i);
 await as(owner);
 assert.equal((await undo(excluded.actionNo)).undone,excluded.actionNo,
  'MCP exclusion was not undoable as one action');
 await role(null);
 assert.deepEqual((await q('select excluded_intervals from public.study_entries where id=$1',
  [phaseId]))[0].excluded_intervals,[]);
 mark('study_entries','take_lease','next_phase','exclude_minutes');
 await role('service_role');

 const discardedCreated=status(await mcp(command('study_entries','create',{
  patch:{source:'manual',intent:'N94 discard candidate'}
 })),'study_entries','create');
 const discardId=discardedCreated.changed[0].id;
 const discardRequest=command('study_entries','discard',{
  target:{id:discardId},expectedVersion:1,patch:{}
 });
 const discardedReceipt=status(await mcp(discardRequest),'study_entries','discard');
 assert.deepEqual(await mcp(discardRequest),discardedReceipt,
  'study_entries: discard exact replay');
 await as(owner);
 assert.equal((await q('select status from public.study_entries where id=$1',
  [discardId]))[0].status,'discarded');
 await role(null);
 assert.equal((await mcpPage('study_entries',discardId)).items[0].version,2);
 mark('study_entries','discard');

 // Parked thoughts: exercise non-CRUD lifecycle, multi-resource conversion,
 // exactly-once task creation, and transaction-wide undo as one action.
 const thoughtId=await roundTrip('parked_thoughts',specs.parked_thoughts);
 await role('service_role');
 const dismissal=status(await mcp(command('parked_thoughts','dismiss',{
  target:{id:thoughtId},expectedVersion:2,patch:{}
 })),'parked_thoughts','dismiss');
 assert.equal(dismissal.changed[0].version,3);
 await role(null);
 assert.equal((await q('select status from public.parked_thoughts where id=$1',
  [thoughtId]))[0].status,'dismissed');
 await role('service_role');
 const reopened=status(await mcp(command('parked_thoughts','reopen',{
  target:{id:thoughtId},expectedVersion:3,patch:{}
 })),'parked_thoughts','reopen');
 assert.equal(reopened.changed[0].version,4);
 const convert=command('parked_thoughts','convert_to_task',{
  target:{id:thoughtId},expectedVersion:4,patch:{title:'Parity converted task',
   body:'Keep the two records atomic',priority:'normal'}
 });
 const conversion=status(await mcp(convert),'parked_thoughts','convert_to_task');
 const destination=conversion.task?.id;
 assert.ok(destination,'parked_thoughts: conversion did not return created task');
 assert.equal(conversion.changed.length,2,'parked conversion loses multi-table receipt');
 assert.deepEqual(await mcp(convert),conversion,'parked conversion exact replay');
 await role(null);
 const converted=(await q('select status,destination_id from public.parked_thoughts where id=$1',
  [thoughtId]))[0];
 assert.deepEqual(converted,{status:'converted',destination_id:destination});
 assert.equal((await q('select count(*)::int n from public.tasks where id=$1',
  [destination]))[0].n,1);
 const conversionTables=(await q('select table_name from public.action_changes where action_no=$1',
  [conversion.actionNo])).map(x=>x.table_name).sort();
 // MCP dispatch may journal a connector settings heartbeat in the same action.
 // Require *both* business rows, and permit no other side-effects beyond the
 // known connector telemetry row rather than assuming exactly two changes.
 assert.ok(conversionTables.includes('parked_thoughts')&&conversionTables.includes('tasks'),
  'parked conversion must journal both rows in one undo');
 assert.ok(conversionTables.every(x=>['parked_thoughts','tasks','settings'].includes(x)),
  'parked conversion journal includes unrelated tables');
 await as(owner);
 assert.equal((await undo(conversion.actionNo)).undone,conversion.actionNo);
 await role(null);
 assert.equal((await q('select count(*)::int n from public.tasks where id=$1',
  [destination]))[0].n,0,'parked conversion undo left task behind');
 assert.equal((await q('select status,version from public.parked_thoughts where id=$1',
  [thoughtId]))[0].status,'open');
 mark('parked_thoughts','dismiss','reopen','convert_to_task');

 // Practice: preserve history and due-date behavior through MCP record,
 // archive/restore, void_event, and owner-visible registered read.
 const practiceId=await roundTrip('practice_topics',specs.practice_topics);
 await role('service_role');
 const archived=status(await mcp(command('practice_topics','archive',{
  target:{id:practiceId},expectedVersion:2,patch:{}
 })),'practice_topics','archive');
 assert.equal(archived.changed[0].version,3);
 await role(null);
 assert.ok((await q('select archived_at from public.practice_topics where id=$1',
  [practiceId]))[0].archived_at);
 await role('service_role');
 const restored=status(await mcp(command('practice_topics','restore',{
  target:{id:practiceId},expectedVersion:3,patch:{}
 })),'practice_topics','restore');
 assert.equal(restored.changed[0].version,4);
 const record=command('practice_topics','record',{target:{id:practiceId},
  expectedVersion:4,patch:{rating:3,occurred_at:'2028-06-18T12:00:00Z',
   response:'Explained invariant',minutes:18}});
 const rated=status(await mcp(record),'practice_topics','record');
 const event=rated.changed.find(x=>x.table==='practice_events');
 assert.ok(event?.id,'practice record did not create event');
 assert.deepEqual(await mcp(record),rated,'practice record exact replay');
 await role(null);
 assert.equal((await q('select count(*)::int n from public.practice_events where id=$1',
  [event.id]))[0].n,1);
 assert.equal((await mcpPage('practice_topics',practiceId)).total,1);
 await role('service_role');
 const voided=status(await mcp(command('practice_topics','void_event',{
  target:{id:event.id},expectedVersion:event.version,patch:{}
 })),'practice_topics','void_event');
 await role(null);
 assert.ok((await q('select voided_at from public.practice_events where id=$1',
  [event.id]))[0].voided_at);
 assert.ok(voided.actionNo>rated.actionNo);
 mark('practice_topics','archive','restore','record','void_event');

 // Study events have no generic CRUD verb: record, edit, void and restore
 // are the complete schema. Exercise MCP creation, authenticated app edit,
 // MCP registered GET, version conflicts, lifecycle and single-action undo.
 await role('service_role');
 const notice=command('study_events','record',{patch:{
  entry_id:entryId,kind:'notice',note:'Owner noticed drift',
  occurred_at:'2026-11-06T08:10:00Z'}});
 const recorded=status(await mcp(notice),'study_events','record');
 const eventId=recorded.changed[0].id;
 assert.equal(recorded.changed[0].version,1);
 const beforeEventReplay=(await q('select count(*)::int n from public.actions where user_id=$1',
  [owner]))[0].n;
 assert.deepEqual(await mcp(notice),recorded,'study_events: replay differs');
 assert.equal((await q('select count(*)::int n from public.actions where user_id=$1',
  [owner]))[0].n,beforeEventReplay,'study_events: replay journalled a mutation');
 const changedNotice=await mcp({...notice,patch:{...notice.patch,note:'Different valid note'}});
 assert.equal(changedNotice.status,'conflict','study_events: changed operationId accepted');
 await as(owner);
 const ownerEvent=(await q('select * from public.study_events where id=$1',[eventId]))[0];
 assert.equal(ownerEvent.user_id,owner,'study_events: MCP create hidden from app');
 assert.equal(ownerEvent.note,'Owner noticed drift');
 const edit=status(await app('study_events_command',command('study_events','edit',{
  target:{id:eventId},expectedVersion:1,patch:{note:'Owner edited study event'}
 })),'study_events','edit');
 assert.equal(edit.changed[0].version,2);
 await role(null);
 const seenEvent=await mcpPage('study_events',eventId);
 assert.equal(seenEvent.total,1,'study_events: MCP cannot read app edit');
 assert.equal(seenEvent.items[0].note,'Owner edited study event');
 assert.ok(!('user_id' in seenEvent.items[0]));
 const eventColumns=JSON.parse(await readFile(new URL('study_events.json',
  new URL('../../../docs/v6/capability-registry/',import.meta.url)),'utf8')).columns;
 requireFields('study_events',registered.get('study_events').schema.fields,
  Object.fromEntries(registered.get('study_events').schema.fields.map(field=>[
   field,{appPath:Object.hasOwn(eventColumns,field)&&Object.hasOwn(ownerEvent,field)?
    'authenticated app row':'missing',
    mcpPath:Object.hasOwn(seenEvent.items[0],field)?'MCP GET projection':'missing'}
  ])));
 assert.equal((await mcpPage('study_events',eventId,other)).total,0,
  'study_events: foreign owner read');
 await role('service_role');
 const staleEdit=await mcp(command('study_events','edit',{
  target:{id:eventId},expectedVersion:1,patch:{note:'Stale note'}
 }));
 assert.equal(staleEdit.status,'conflict','study_events: accepted stale edit');
 const voidReceipt=status(await mcp(command('study_events','void',{
  target:{id:eventId},expectedVersion:2,patch:{}
 })),'study_events','void');
 assert.equal(voidReceipt.changed[0].version,3);
 await role(null);
 assert.ok((await q('select voided_at from public.study_events where id=$1',
  [eventId]))[0].voided_at,'study_events: void failed to persist');
 await role('service_role');
 const restoreReceipt=status(await mcp(command('study_events','restore',{
  target:{id:eventId},expectedVersion:3,patch:{}
 })),'study_events','restore');
 assert.equal(restoreReceipt.changed[0].version,4);
 await role(null);
 assert.equal((await q('select voided_at from public.study_events where id=$1',
  [eventId]))[0].voided_at,null,'study_events: restore did not persist');
 await as(owner);
 const undoRestore=await undo(restoreReceipt.actionNo);
 assert.equal(undoRestore.undone,restoreReceipt.actionNo);
 await role(null);
 assert.ok((await q('select voided_at from public.study_events where id=$1',
  [eventId]))[0].voided_at,'study_events: undo restore did not re-void');
 mark('study_events','record','edit','void','restore');

 // Command-only parity: card_schedule has no CRUD table or generic MCP
 // GET resource. Exercise both real registered operations against one owner
 // card, compare authenticated app state to the MCP receipt/replay and undo.
 await role(null);
 const cardSubject=(await q("insert into public.subjects(user_id,name,glyph,hue) values($1,'N94 schedule','S','cyan') returning id",
  [owner]))[0].id;
 const cardProject=(await q("insert into public.projects(user_id,subject_id,slug,title,goal) values($1,$2,'n94-schedule','N94 schedule','Parity') returning id",
  [owner,cardSubject]))[0].id;
 const cardNote=(await q("insert into public.notes(user_id,project_id,front,back) values($1,$2,'N94 Q','N94 A') returning id,no",
  [owner,cardProject]))[0];
 const card=(await q("insert into public.cards(user_id,note_id,ord,state,stability,difficulty,reps) values($1,$2,1,2,3,4,5) returning id",
  [owner,cardNote.id]))[0];
 const cardOwnerRow=async()=> (await q("select due,state,stability,difficulty,reps from public.cards where id=$1 and user_id=$2",
  [card.id,owner]))[0];
 const beforeSchedule=await cardOwnerRow();
 await role('service_role');
 // incident #2184: a fixed date became "today" on 15 Dec 2026, the card fell due and
 // entered the N48 review queue below ahead of the run card. Keep it 30 days out.
 const dueAt=new Date(Math.floor(Date.now()/60000)*60000+30*86400000);
 const due=dueAt.toISOString();
 const dueNextDay=new Date(dueAt.getTime()+86400000).toISOString();
 const rescheduleRequest=command('card_schedule','reschedule',{
  target:{noteNo:cardNote.no,ord:1},patch:{due},
 });
 const rescheduled=status(await mcp(rescheduleRequest),'card_schedule','reschedule');
 assert.deepEqual(await mcp(rescheduleRequest),rescheduled,
  'card_schedule: reschedule receipt did not replay');
 const alteredSchedule=await mcp({...rescheduleRequest,patch:{due:dueNextDay}});
 assert.equal(alteredSchedule.status,'conflict',
  'card_schedule: operationId payload conflict not preserved');
 await as(owner);
 const scheduled=(await q('select due,state,stability,difficulty,reps from public.cards where id=$1',
  [card.id]))[0];
 assert.equal(new Date(scheduled.due).toISOString(),due);
 assert.equal(scheduled.state,beforeSchedule.state);
 assert.equal(scheduled.stability,beforeSchedule.stability);
 await role(null);
 assert.deepEqual(await cardOwnerRow(),scheduled,'card_schedule: app and MCP effect disagree');
 await as(other);
 assert.equal((await q('select count(*)::int n from public.cards where id=$1',
  [card.id]))[0].n,0,'card_schedule: foreign app access');
 await role('service_role');
 const foreignReset=command('card_schedule','reset',{
  target:{noteNo:cardNote.no,ord:1},patch:{},
 });
 await assert.rejects(q(
  'select public.mcp_command($1::uuid,$2::text,$3::jsonb) data',
  [other,'chatgpt',JSON.stringify(foreignReset)]),/Card not found for owner/,
  'card_schedule: foreign MCP principal must not mutate owner card');
 const resetRequest=command('card_schedule','reset',{
  target:{noteNo:cardNote.no,ord:1},patch:{},
 });
 const reset=status(await mcp(resetRequest),'card_schedule','reset');
 assert.deepEqual(await mcp(resetRequest),reset,
  'card_schedule: reset receipt did not replay');
 await as(owner);
 const afterReset=(await q('select due,state,stability,difficulty,reps from public.cards where id=$1',
  [card.id]))[0];
 assert.equal(afterReset.state,0,'card_schedule: reset not persisted');
 assert.equal(afterReset.stability,0,'card_schedule: reset did not clear scheduler state');
 assert.equal((await undo(reset.actionNo)).undone,reset.actionNo);
 await role(null);
 const undoneSchedule=await cardOwnerRow();
 assert.equal(undoneSchedule.state,2,'card_schedule: undo reset did not recover state');
 assert.equal(undoneSchedule.stability,3,'card_schedule: undo lost FSRS state');
 assert.equal(new Date(undoneSchedule.due).toISOString(),due);
 mark('card_schedule','reschedule','reset');

 // N48 review run queue: test a real authenticated owner card as a queued
 // item, then run every registered command verb across both app and MCP.
 // Neither stale grading nor a fake review row is counted as parity.
 await role(null);
 const runNote=(await q("insert into public.notes(user_id,project_id,front,back) values($1,$2,'N94 review Q','N94 review A') returning id",
  [owner,cardProject]))[0].id;
 const runCard=(await q("insert into public.cards(user_id,note_id,ord) values($1,$2,1) returning id,version",
  [owner,runNote]))[0];
 // MCP writes touch settings connector telemetry. Capture the real owner
 // settings version immediately before each review-run start, not a constant.
 const firstSettingsVersion=(await q('select version from public.settings where user_id=$1',
  [owner]))[0].version;
 await role('service_role');
 const runPatch={filters:{includeNew:true},selected_deck_ids:['project:n94-schedule'],
  card_budget:5,minute_budget:5,scheduler_version:'fsrs-5',
  settings_version:firstSettingsVersion};
 const startRun=command('review_runs','start',{patch:runPatch});
 const startedRun=status(await mcp(startRun),'review_runs','start');
 assert.equal(startedRun.run.status,'running','review_runs: real queue must start');
 assert.ok(startedRun.itemCount>=1,'review_runs: card selector produced no owner items');
 const runId=startedRun.run.id;
 assert.deepEqual(await mcp(startRun),startedRun,'review_runs: start exact replay');
 const changedRun=await mcp({...startRun,patch:{...runPatch,card_budget:6}});
 assert.equal(changedRun.status,'conflict','review_runs: changed start payload was accepted');
 await as(owner);
 const beforeRun=(await q('select status,version,position from public.review_runs where id=$1',
  [runId]))[0];
 assert.equal(beforeRun.status,'running','review_runs: authenticated app cannot see run');
 assert.equal(beforeRun.version,startedRun.run.version);
 const items=(await q('select id,card_id,state,position from public.review_run_items where run_id=$1 order by position',
  [runId]));
 assert.ok(items.some(x=>x.card_id===runCard.id),'review_runs: real owner card missing');
 const pausedRun=status(await app('review_runs_command',command('review_runs','pause',{
  target:{id:runId},expectedVersion:beforeRun.version,patch:{}
 })),'review_runs','pause');
 assert.equal(pausedRun.run.status,'paused','review_runs: app pause not persisted');
 await role(null);
 let seenRun=await mcpPage('review_runs',runId);
 assert.equal(seenRun.total,1,'review_runs: MCP cannot read app pause');
 assert.equal(seenRun.items[0].version,pausedRun.run.version);
 assert.equal((await mcpPage('review_runs',runId,other)).total,0,
  'review_runs: foreign MCP read leaked run');
 await as(other);
 assert.equal((await q('select count(*)::int n from public.review_runs where id=$1',
  [runId]))[0].n,0,'review_runs: foreign app read leaked run');
 await role('service_role');
 const foreignRun=command('review_runs','resume',{
  target:{id:runId},expectedVersion:pausedRun.run.version,patch:{}});
 await assert.rejects(q('select public.mcp_command($1::uuid,$2::text,$3::jsonb) data',
  [other,'chatgpt',JSON.stringify(foreignRun)]),/Review run not found|not found for owner/i,
  'review_runs: foreign MCP principal can resume another owner');
 const staleRun=await mcp(command('review_runs','resume',{
  target:{id:runId},expectedVersion:beforeRun.version,patch:{}
 }));
 assert.equal(staleRun.status,'conflict','review_runs: stale transition accepted');
 const resumeRun=command('review_runs','resume',{
  target:{id:runId},expectedVersion:pausedRun.run.version,patch:{}});
 const resumedRun=status(await mcp(resumeRun),'review_runs','resume');
 assert.deepEqual(await mcp(resumeRun),resumedRun,
  'review_runs: resume exact retry mutated twice');
 assert.equal(resumedRun.run.status,'running');
 // A card version change makes the *current* snapshotted queue item
 // stale. The selector may put another due card ahead of runCard, so
 // advancing runCard directly would incorrectly skip a pending item.
 // Keep the real runCard-in-queue assertion above, then stale the first
 // pending item and audit the review_run and review_run_item together.
 const staleItem=items[0];
 assert.ok(staleItem,'review_runs: missing current pending queue item');
 assert.equal(staleItem.position,resumedRun.run.position,'review_runs: first pending item must be the current run position');
 assert.equal(staleItem.state,'pending','review_runs: current queue item must be pending');
 await role(null);
 const beforeCard=(await q('select version from public.cards where id=$1',[staleItem.card_id]))[0];
 await q('update public.cards set reps=reps+1 where id=$1',[staleItem.card_id]);
 const currentCard=(await q('select version from public.cards where id=$1',[staleItem.card_id]))[0];
 assert.ok(currentCard.version>beforeCard.version,'review_runs: fixture card version did not advance');
 await role('service_role');
 const advanceRun=command('review_runs','advance',{
  target:{id:runId},expectedVersion:resumedRun.run.version,
  patch:{kind:'stale',item_id:staleItem.id,reason:'Owner card changed after queue snapshot'}});
 const advancedRun=status(await mcp(advanceRun),'review_runs','advance');
 assert.deepEqual(await mcp(advanceRun),advancedRun,
  'review_runs: advance exact replay changed receipt');
 assert.ok(advancedRun.changed.some(x=>x.resource==='review_run_items'&&x.id===staleItem.id),
  'review_runs: advance receipt lacks journalled queue item');
 await as(owner);
 assert.equal((await q('select state from public.review_run_items where id=$1',
  [staleItem.id]))[0].state,'stale','review_runs: owner cannot see advance');
 const undoneRun=await undo(advancedRun.actionNo);
 assert.equal(Number(undoneRun.undone),advancedRun.actionNo,
  'review_runs: advance undo failed');
 await role(null);
 assert.equal((await q('select state from public.review_run_items where id=$1',
  [staleItem.id]))[0].state,'pending',
  'review_runs: undo lost previous queue-item state');
 const restoredRun=(await q('select status,version,position from public.review_runs where id=$1',
  [runId]))[0];
 assert.equal(restoredRun.status,'running');
 assert.equal(restoredRun.position,0,'review_runs: undo did not restore queue position');
 seenRun=await mcpPage('review_runs',runId);
 assert.equal(seenRun.items[0].version,restoredRun.version,
  'review_runs: registered MCP read diverged after undo');
 await role('service_role');
 const completeRun=status(await mcp(command('review_runs','complete',{
  target:{id:runId},expectedVersion:restoredRun.version,patch:{}
 })),'review_runs','complete');
 assert.equal(completeRun.run.status,'completed','review_runs: complete missing');
 await role(null);
 const latestSettingsVersion=(await q('select version from public.settings where user_id=$1',
  [owner]))[0].version;
 await role('service_role');
 const secondStart=status(await mcp(command('review_runs','start',{
  patch:{...runPatch,settings_version:latestSettingsVersion}
 })),'review_runs','start');
 assert.equal(secondStart.run.status,'running','review_runs: second run not started');
 const abandonRun=status(await mcp(command('review_runs','abandon',{
  target:{id:secondStart.run.id},expectedVersion:secondStart.run.version,patch:{}
 })),'review_runs','abandon');
 assert.equal(abandonRun.run.status,'abandoned','review_runs: abandon missing');
 await as(owner);
 assert.equal((await q('select status from public.review_runs where id=$1',
  [secondStart.run.id]))[0].status,'abandoned');
 await role(null);
 assert.equal((await mcpPage('review_runs',secondStart.run.id)).items[0].version,
  abandonRun.run.version,'review_runs: registered read disagrees after abandon');
 mark('review_runs','start','pause','resume','advance','complete','abandon');

 // N105 concepts: real owner Atlas graph rows, related concept_links, app
 // edits, registered MCP GET and an audited merge/undo. Preview_merge is a
 // read-only registered verb: it must not invent a receipt or journal action.
 await role('service_role');
 const atlasCreate=(name,slug)=>command('concepts','create',{
  patch:{subject_id:cardSubject,name,slug}});
 const atlasFirst=atlasCreate('N94 Atlas First','n94-atlas-first');
 const atlasCreated=status(await mcp(atlasFirst),'concepts','create');
 const firstId=atlasCreated.concept.id;
 assert.equal(atlasCreated.concept.version,1,'concepts: first create version');
 assert.deepEqual(await mcp(atlasFirst),atlasCreated,
  'concepts: exact create receipt replay');
 const differentAtlas=await mcp({...atlasFirst,patch:{...atlasFirst.patch,
  name:'N94 Atlas Alternate'}});
 assert.equal(differentAtlas.status,'conflict',
  'concepts: changed operationId payload must refuse');
 const secondCreated=status(await mcp(atlasCreate('N94 Atlas Second',
  'n94-atlas-second')),'concepts','create');
 const secondId=secondCreated.concept.id;
 const thirdCreated=status(await mcp(atlasCreate('N94 Atlas Third',
  'n94-atlas-third')),'concepts','create');
 const thirdId=thirdCreated.concept.id;
 await as(owner);
 assert.equal((await q('select name from public.concepts where id=$1',
  [firstId]))[0].name,'N94 Atlas First',
  'concepts: MCP create missing from authenticated owner app');
 const atlasEdited=status(await app('concepts_command',command('concepts','update',{
  target:{id:firstId},expectedVersion:1,patch:{blurb:'Owner annotated graph'}
 })),'concepts','update');
 assert.equal(atlasEdited.concept.version,2);
 await role(null);
 let firstPage=await mcpPage('concepts',firstId);
 assert.equal(firstPage.total,1,'concepts: MCP registered read missing');
 assert.equal(firstPage.items[0].blurb,'Owner annotated graph');
 assert.equal(firstPage.items[0].version,2);
 assert.equal((await mcpPage('concepts',firstId,other)).total,0,
  'concepts: foreign MCP read showed another owner graph');
 const atlasRow=(await q('select * from public.concepts where id=$1 and user_id=$2',
  [firstId,owner]))[0];
 const atlasSchema=registered.get('concepts').schema.fields;
 const atlasColumns=JSON.parse(await readFile(new URL('concepts.json',
  new URL('../../../docs/v6/capability-registry/',import.meta.url)),'utf8')).columns;
 const payloadOnly=atlasSchema.filter(field=>!Object.hasOwn(atlasColumns,field)).sort();
 // Atlas v3 (20261218) makes concepts.kind a documented column, so it is payload-only only before that migration exists.
 const expectedPayloadOnly=['other_id','keep_id','keep_version',...(Object.hasOwn(atlasColumns,'kind')?[]:['kind'])].sort();
 assert.deepEqual(payloadOnly,expectedPayloadOnly,
  'concepts: unrecognized graph command payload fields');
 const atlasPersisted=atlasSchema.filter(field=>Object.hasOwn(atlasColumns,field));
 requireFields('concepts',atlasPersisted,Object.fromEntries(atlasPersisted.map(field=>[
  field,{appPath:Object.hasOwn(atlasRow,field)?'owner app graph row':'missing',
   mcpPath:Object.hasOwn(firstPage.items[0],field)?'MCP GET':'missing'}
 ])));
 await role('service_role');
 const staleAtlas=await mcp(command('concepts','update',{
  target:{id:firstId},expectedVersion:1,patch:{blurb:'Stale owner annotation'}}));
 assert.equal(staleAtlas.status,'conflict','concepts: stale owner version accepted');
 const parentRequest=command('concepts','reparent',{
  target:{id:secondId},expectedVersion:1,patch:{parent_id:firstId}});
 const parented=status(await mcp(parentRequest),'concepts','reparent');
 assert.equal(parented.concept.version,2,'concepts: reparent version did not advance');
 assert.deepEqual(await mcp(parentRequest),parented,
  'concepts: exact reparent replay');
 await as(owner);
 assert.equal((await q('select parent_id from public.concepts where id=$1',
  [secondId]))[0].parent_id,firstId,
  'concepts: app hierarchy does not show MCP reparent');
 await role('service_role');
 const linkRequest=command('concepts','link',{
  target:{id:firstId},expectedVersion:2,
  patch:{other_id:secondId,kind:'prereq'}});
 const linked=status(await mcp(linkRequest),'concepts','link');
 assert.equal(linked.concept.version,3,'concepts: link version did not advance');
 assert.deepEqual(await mcp(linkRequest),linked,
  'concepts: exact link replay');
 await role(null);
 assert.equal((await q("select count(*)::int n from public.concept_links where user_id=$1 and from_id=$2 and to_id=$3 and kind='prereq'",
  [owner,firstId,secondId]))[0].n,1,
  'concepts: MCP link not persisted');
 await role('service_role');
 const unlinkRequest=command('concepts','unlink',{
  target:{id:firstId},expectedVersion:3,
  patch:{other_id:secondId,kind:'prereq'}});
 const unlinked=status(await mcp(unlinkRequest),'concepts','unlink');
 assert.equal(unlinked.concept.version,4,'concepts: unlink version did not advance');
 await role(null);
 assert.equal((await q("select count(*)::int n from public.concept_links where user_id=$1 and from_id=$2 and to_id=$3",
  [owner,firstId,secondId]))[0].n,0,
  'concepts: unlink left an edge');
 await as(other);
 assert.equal((await q('select count(*)::int n from public.concepts where id=$1',
  [firstId]))[0].n,0,'concepts: foreign owner app read');
 await role('service_role');
 const foreignAtlas=command('concepts','update',{
  target:{id:firstId},expectedVersion:4,patch:{name:'Foreign overwrite'}});
 await assert.rejects(q('select public.mcp_command($1::uuid,$2::text,$3::jsonb) data',
  [other,'chatgpt',JSON.stringify(foreignAtlas)]),/Atlas concept not found for owner/i,
  'concepts: foreign MCP principal should not alter graph');
 await role(null);
 const graphNote=(await q("insert into public.notes(user_id,project_id,concept_id,front,back) values($1,$2,$3,'N94 merge note','N94 merge answer') returning id",
  [owner,cardProject,secondId]))[0].id;
 const actionsBeforePreview=(await q('select count(*)::int n from public.actions where user_id=$1',
  [owner]))[0].n;
 await role('service_role');
 const previewRequest=command('concepts','preview_merge',{
  target:{id:secondId},patch:{keep_id:thirdId}});
 const preview=await mcp(previewRequest);
 assert.equal(preview.status,'ok','concepts: merge preview refused');
 assert.equal(preview.actionNo,null,'concepts: read-only preview invented action');
 assert.deepEqual(preview.changed,[],'concepts: read-only preview claimed mutations');
 assert.equal(preview.sourceVersion,2);
 assert.equal(preview.keepVersion,1);
 assert.ok(preview.impact.notesAndCards>=1,
  'concepts: real owner note missing from merge preview');
 assert.deepEqual(await mcp(previewRequest),preview,
  'concepts: same preview must be deterministic');
 await role(null);
 assert.equal((await q('select count(*)::int n from public.actions where user_id=$1',
  [owner]))[0].n,actionsBeforePreview,
  'concepts: read-only preview created an audit action');
 await role('service_role');
 const mergeRequest=command('concepts','merge',{
  target:{id:secondId},expectedVersion:2,
  patch:{keep_id:thirdId,keep_version:1}});
 const merged=status(await mcp(mergeRequest),'concepts','merge');
 assert.equal(merged.mergedId,secondId,'concepts: wrong merged concept');
 assert.deepEqual(await mcp(mergeRequest),merged,
  'concepts: exact merge receipt replay');
 await role(null);
 assert.equal((await q('select count(*)::int n from public.concepts where id=$1',
  [secondId]))[0].n,0,'concepts: merged source still exists');
 assert.equal((await q('select concept_id from public.notes where id=$1',
  [graphNote]))[0].concept_id,thirdId,
  'concepts: merge did not rewire real owner note');
 const keepPage=await mcpPage('concepts',thirdId);
 assert.equal(keepPage.items[0].version,merged.concept.version,
  'concepts: registered MCP kept-version projection mismatch');
 await as(owner);
 assert.equal((await undo(merged.actionNo)).undone,merged.actionNo,
  'concepts: atomic merge undo unavailable');
 await role(null);
 assert.equal((await q('select count(*)::int n from public.concepts where id=$1',
  [secondId]))[0].n,1,'concepts: undo did not restore source row');
 assert.equal((await q('select concept_id from public.notes where id=$1',
  [graphNote]))[0].concept_id,secondId,
  'concepts: undo did not restore owner note association');
 mark('concepts','create','update','reparent','link','unlink',
  'preview_merge','merge');


 // N49 owner proposal drafts: real pending proposals and a real project
 // target. The command changes draft_version rather than a generic version
 // column, and submit creates a still-pending successor, never approval.
 await role(null);
 const proposalSeed=async(suffix)=>(
  await q("insert into public.proposals(user_id,project_id,kind,payload,reason,origin) "+
   "values($1,$2,'card',$3::jsonb,$4,'chatgpt') returning id,version",
   [owner,cardProject,JSON.stringify({front:'N94 '+suffix,back:'Original answer'}),
    'Owner proposal draft parity'])
 )[0];
 const draftOriginal=await proposalSeed('submit');
 const draftSeparate=await proposalSeed('discard');
 await role('service_role');
 const draftCreate=command('proposal_drafts','create',{patch:{
  proposal_id:draftOriginal.id,target_id:cardProject,
  payload:{front:'Owner draft',back:'Owner answer'}}});
 const draftCreated=status(await mcp(draftCreate),'proposal_drafts','create');
 const draftId=draftCreated.draft.id;
 assert.equal(draftCreated.draft.draft_version,1,'proposal_drafts: draft version');
 assert.deepEqual(await mcp(draftCreate),draftCreated,
  'proposal_drafts: exact creation replay');
 assert.equal((await mcp({...draftCreate,patch:{...draftCreate.patch,
  payload:{front:'Changed retry',back:'Owner answer'}}})).status,'conflict',
  'proposal_drafts: changed operationId payload accepted');
 await as(owner);
 const ownerDraft=(await q('select * from public.proposal_drafts where id=$1',
  [draftId]))[0];
 assert.equal(ownerDraft.draft_version,1,'proposal_drafts: owner app version');
 assert.equal(ownerDraft.target_id,cardProject,
  'proposal_drafts: source project target not persisted');
 const saveDraft=command('proposal_drafts','save',{target:{id:draftId},
  expectedVersion:1,patch:{payload:{front:'Owner edited front',back:'Complete answer'}}});
 const draftSaved=status(await app('proposal_drafts_command',saveDraft),
  'proposal_drafts','save');
 assert.equal(draftSaved.draft.status,'saved');
 assert.equal(draftSaved.draft.draft_version,2);
 await role(null);
 const savedPage=await mcpPage('proposal_drafts',draftId);
 assert.equal(savedPage.total,1,'proposal_drafts: registered MCP GET missing');
 assert.deepEqual(savedPage.items[0].payload,
  {front:'Owner edited front',back:'Complete answer'},
  'proposal_drafts: MCP GET disagrees with owner app edit');
 assert.equal(savedPage.items[0].proposal_id,draftOriginal.id);
 assert.equal(savedPage.items[0].target_id,cardProject);
 assert.equal((await mcpPage('proposal_drafts',draftId,other)).total,0,
  'proposal_drafts: foreign MCP read leaked owner draft');
 const draftSchema=registered.get('proposal_drafts').schema.fields;
 const draftCapabilities=JSON.parse(await readFile(
  new URL('proposal_drafts.json',new URL('../../../docs/v6/capability-registry/',
   import.meta.url)),'utf8')).columns;
 const draftColumns=draftSchema.filter(x=>Object.hasOwn(draftCapabilities,x));
 assert.equal(draftColumns.length,draftSchema.length,
  'proposal_drafts: unexpected undocumented command payload field');
 const storedDraft=(await q('select * from public.proposal_drafts where id=$1 and user_id=$2',
  [draftId,owner]))[0];
 requireFields('proposal_drafts',draftColumns,Object.fromEntries(draftColumns.map(key=>[
  key,{appPath:Object.hasOwn(storedDraft,key)?'owner app draft row':'missing',
   mcpPath:Object.hasOwn(savedPage.items[0],key)?'registered MCP GET':'missing'}
 ])));
 await as(other);
 assert.equal((await q('select count(*)::int n from public.proposal_drafts where id=$1',
  [draftId]))[0].n,0,'proposal_drafts: foreign owner app read');
 await role('service_role');
 const staleDraft=await mcp(command('proposal_drafts','save',{target:{id:draftId},
  expectedVersion:1,patch:{payload:{front:'stale'}}}));
 assert.equal(staleDraft.status,'conflict','proposal_drafts: stale draft save accepted');
 const foreignDraft=command('proposal_drafts','discard',{target:{id:draftId},
  expectedVersion:2,patch:{}});
 await assert.rejects(q('select public.mcp_command($1::uuid,$2::text,$3::jsonb) data',
  [other,'chatgpt',JSON.stringify(foreignDraft)]),/Draft not found for owner/i,
  'proposal_drafts: foreign owner MCP mutation');
 const submitDraft=command('proposal_drafts','submit',{target:{id:draftId},
  expectedVersion:2,patch:{}});
 const draftSubmitted=status(await mcp(submitDraft),'proposal_drafts','submit');
 assert.equal(draftSubmitted.draft.status,'submitted');
 assert.equal(draftSubmitted.draft.draft_version,3);
 assert.ok(draftSubmitted.revisedProposalId,
  'proposal_drafts: submit lacks real successor proposal');
 assert.ok(draftSubmitted.changed.some(c=>c.resource==='proposals'),
  'proposal_drafts: submit receipt omitted successor');
 assert.deepEqual(await mcp(submitDraft),draftSubmitted,
  'proposal_drafts: submit retry created another revision');
 await role(null);
 assert.equal((await q('select status from public.proposals where id=$1',
  [draftSubmitted.revisedProposalId]))[0].status,'pending',
  'proposal_drafts: submit incorrectly approved a proposal');
 assert.ok((await q('select withdrawn_at from public.proposals where id=$1',
  [draftOriginal.id]))[0].withdrawn_at,'proposal_drafts: original not withdrawn');
 await as(owner);
 assert.equal((await undo(draftSubmitted.actionNo)).undone,draftSubmitted.actionNo,
  'proposal_drafts: whole submission undo failed');
 await role(null);
 assert.equal((await q('select status from public.proposal_drafts where id=$1',
  [draftId]))[0].status,'saved','proposal_drafts: submit undo lost saved draft');
 assert.equal((await q('select withdrawn_at from public.proposals where id=$1',
  [draftOriginal.id]))[0].withdrawn_at,null,
  'proposal_drafts: undo did not restore original proposal');
 assert.equal((await q('select count(*)::int n from public.proposals where id=$1',
  [draftSubmitted.revisedProposalId]))[0].n,0,
  'proposal_drafts: undone successor was not removed');
 await role('service_role');
 const otherDraft=status(await mcp(command('proposal_drafts','create',{patch:{
  proposal_id:draftSeparate.id,payload:{front:'Discard me',back:'Unsent owner draft'}
 }})),'proposal_drafts','create');
 const discardDraft=command('proposal_drafts','discard',{
  target:{id:otherDraft.draft.id},expectedVersion:1,patch:{}});
 const discardedDraft=status(await mcp(discardDraft),'proposal_drafts','discard');
 assert.equal(discardedDraft.draft.status,'discarded');
 assert.deepEqual(await mcp(discardDraft),discardedDraft,
  'proposal_drafts: discard replay mutated twice');
 await as(owner);
 assert.equal((await q('select status from public.proposal_drafts where id=$1',
  [otherDraft.draft.id]))[0].status,'discarded',
  'proposal_drafts: authenticated owner cannot see discard');
 assert.equal((await undo(discardedDraft.actionNo)).undone,
  discardedDraft.actionNo,'proposal_drafts: discard undo failed');
 await role(null);
 assert.equal((await q('select status from public.proposal_drafts where id=$1',
  [otherDraft.draft.id]))[0].status,'draft',
  'proposal_drafts: undo did not restore draft status');
 mark('proposal_drafts','create','save','submit','discard');



 // N90: versioned proposal transitions through registered MCP and owner GET.
 await role(null);
 const versionOriginal=await proposalSeed('version transitions');
 await role('service_role');
 const withdrawRequest=command('proposals','withdraw',{
  target:{id:versionOriginal.id},expectedVersion:versionOriginal.version,patch:{}});
 const withdrawnVersion=status(await mcp(withdrawRequest),'proposals','withdraw');
 assert.deepEqual(await mcp(withdrawRequest),withdrawnVersion,
  'proposals: withdraw replay differs');
 await role(null);
 assert.ok((await q('select withdrawn_at from public.proposals where id=$1',
  [versionOriginal.id]))[0].withdrawn_at,'app cannot see withdrawal');
 const versionPage=await mcpPage('proposals',versionOriginal.id);
 assert.equal(versionPage.total,1,'proposals: registered owner GET missing');
 assert.equal(versionPage.items[0].version,withdrawnVersion.changed[0].version);
 assert.equal((await mcpPage('proposals',versionOriginal.id,other)).total,0,
  'proposals: foreign owner MCP read');
 await role('service_role');
 assert.equal((await mcp(command('proposals','reopen',{
  target:{id:versionOriginal.id},expectedVersion:versionOriginal.version,
  patch:{}}))).status,'conflict','proposals: stale version accepted');
 const reopenRequest=command('proposals','reopen',{
  target:{id:versionOriginal.id},
  expectedVersion:withdrawnVersion.changed[0].version,patch:{}});
 const reopenedVersion=status(await mcp(reopenRequest),'proposals','reopen');
 assert.deepEqual(await mcp(reopenRequest),reopenedVersion);
 assert.equal((await mcp({...reopenRequest,patch:{untrusted:true}})).status,'conflict',
  'proposals: changed operationId payload accepted');
 await role(null);
 assert.equal((await q('select withdrawn_at from public.proposals where id=$1',
  [versionOriginal.id]))[0].withdrawn_at,null);
 await role('service_role');
 const reviseRequest=command('proposals','revise',{
  target:{id:versionOriginal.id},expectedVersion:reopenedVersion.changed[0].version,
  patch:{payload:{front:'Revised parity proposal',back:'Not approved'},citations:[]}});
 const revisedVersion=status(await mcp(reviseRequest),'proposals','revise');
 assert.deepEqual(await mcp(reviseRequest),revisedVersion);
 assert.equal(revisedVersion.changed.length,2,'proposals: revision receipt incomplete');
 const revisionId=revisedVersion.proposal.id;
 await role(null);
 assert.equal((await q('select status from public.proposals where id=$1',
  [revisionId]))[0].status,'pending','proposals: revision implicitly approved');
 assert.equal((await mcpPage('proposals',revisionId)).items[0].revised_from,
  versionOriginal.id,'proposals: registered GET lost lineage');
 await role('service_role');
 await assert.rejects(q(
  'select public.mcp_command($1::uuid,$2::text,$3::jsonb) data',
  [other,'chatgpt',JSON.stringify(command('proposals','withdraw',{
   target:{id:versionOriginal.id},expectedVersion:revisedVersion.changed[0].version,
   patch:{}
  }))]),/Proposal not found for owner/i,'proposals: foreign owner mutation');
 await as(owner);
 assert.equal((await undo(revisedVersion.actionNo)).undone,revisedVersion.actionNo,
  'proposals: revision undo failed');
 await role(null);
 assert.equal((await q('select count(*)::int n from public.proposals where id=$1',
  [revisionId]))[0].n,0,'proposals: undo failed to delete successor');
 assert.equal((await q('select withdrawn_at from public.proposals where id=$1',
  [versionOriginal.id]))[0].withdrawn_at,null,
  'proposals: undo failed to restore original');
 mark('proposals','withdraw','reopen','revise');

 // N91 command-only corrections operate on real session events, reviews and
 // cards. They have no independent CRUD table or registered GET. The MCP
 // receipt and authenticated app view must describe the same owner rows.
 await role(null);
 const correctionCheckpoint=(await q(
  "insert into public.checkpoints(user_id,project_id,code,position,title,objective,criterion,steps) "+
  "values($1,$2,'CP94',1,'Review evidence','Demonstrate','Evidence',"+
  "$3::jsonb) returning id",
  [owner,cardProject,JSON.stringify(['Explain the proof'])]))[0].id;
 const correctionSession=(await q(
  "insert into public.sessions(user_id,project_id,number,goal,style,checkpoint_id) "+
  "values($1,$2,94,'Proof check','socratic',$3) returning id",
  [owner,cardProject,correctionCheckpoint]))[0].id;
 const sourceEvent=(await q(
  "insert into public.session_events(user_id,session_id,checkpoint_id,kind,body,outcome) "+
  "values($1,$2,$3,'evidence','Original proof','demonstrated') returning id",
  [owner,correctionSession,correctionCheckpoint]))[0].id;
 await role('service_role');
 const eventCorrection=command('session_event_corrections','correct',{
  target:{id:String(sourceEvent)},patch:{reason:'Correct evidence text',
   body:'Corrected proof evidence',occurredAt:'2026-11-06T12:00:00Z'}});
 const correctedEvent=status(await mcp(eventCorrection),
  'session_event_corrections','correct');
 assert.ok(correctedEvent.revisedEventId,
  'session_event_corrections.correct: successor missing');
 assert.deepEqual(await mcp(eventCorrection),correctedEvent,
  'session_event_corrections.correct: exact receipt replay');
 assert.equal((await mcp({...eventCorrection,patch:{...eventCorrection.patch,
  body:'Different valid correction'}})).status,'conflict',
  'session_event_corrections.correct: reused operationId changed payload');
 await as(owner);
 const oldEvidence=(await q('select superseded_by from public.session_events where id=$1',
  [sourceEvent]))[0];
 const newEvidence=(await q('select body,correction_reason from public.session_events where id=$1',
  [correctedEvent.revisedEventId]))[0];
 assert.equal(Number(oldEvidence.superseded_by),Number(correctedEvent.revisedEventId),
  'session_event_corrections.correct: original not superseded');
 assert.equal(newEvidence.body,'Corrected proof evidence',
  'session_event_corrections.correct: app read disagrees with MCP receipt');
 assert.equal(newEvidence.correction_reason,'Correct evidence text');
 assert.equal((await q('select status from public.checkpoints where id=$1',
  [correctionCheckpoint]))[0].status,'demonstrated',
  'session_event_corrections.correct: evidence not rederived');
 await as(other);
 assert.equal((await q('select count(*)::int n from public.session_events where id=$1',
  [correctedEvent.revisedEventId]))[0].n,0,
  'session_event_corrections.correct: foreign app read');
 await role('service_role');
 await assert.rejects(q('select public.mcp_command($1::uuid,$2::text,$3::jsonb) data',
  [other,'chatgpt',JSON.stringify(command('session_event_corrections','void',{
   target:{id:String(correctedEvent.revisedEventId)},patch:{reason:'Not yours'}}))]),
  /Session event not found for owner/,
  'session_event_corrections: foreign MCP command changed owner event');
 await as(owner);
 assert.equal((await undo(correctedEvent.actionNo)).undone,correctedEvent.actionNo,
  'session_event_corrections.correct: audited undo rejected');
 await role(null);
 assert.equal((await q('select superseded_by from public.session_events where id=$1',
  [sourceEvent]))[0].superseded_by,null,
  'session_event_corrections.correct: undo did not restore predecessor');
 assert.equal((await q('select count(*)::int n from public.session_events where id=$1',
  [correctedEvent.revisedEventId]))[0].n,0,
  'session_event_corrections.correct: undo retained successor');
 await role('service_role');
 const eventVoid=command('session_event_corrections','void',{
  target:{id:String(sourceEvent)},patch:{reason:'Evidence was invalid'}});
 const voidedEvidence=status(await mcp(eventVoid),
  'session_event_corrections','void');
 assert.deepEqual(await mcp(eventVoid),voidedEvidence,
  'session_event_corrections.void: exact receipt replay');
 assert.equal((await mcp({...eventVoid,patch:{reason:'Different valid reason'}})).status,
  'conflict','session_event_corrections.void: changed operationId payload accepted');
 await as(owner);
 assert.ok((await q('select voided_at from public.session_events where id=$1',
  [sourceEvent]))[0].voided_at,
  'session_event_corrections.void: not visible to app');
 assert.equal((await q('select status from public.checkpoints where id=$1',
  [correctionCheckpoint]))[0].status,'not_started',
  'session_event_corrections.void: checkpoint evidence not rederived');
 assert.equal((await undo(voidedEvidence.actionNo)).undone,voidedEvidence.actionNo,
  'session_event_corrections.void: undo rejected');
 await role(null);
 assert.equal((await q('select voided_at from public.session_events where id=$1',
  [sourceEvent]))[0].voided_at,null,
  'session_event_corrections.void: undo did not restore evidence');
 mark('session_event_corrections','correct','void');

 // Review corrections replace one actual card schedule using a disclosed
 // complete snapshot, bound to the version of the card that was inspected.
 const correctionReview=(await q(
  "insert into public.reviews(user_id,card_id,rating,state_before,duration_ms,prev) "+
  "values($1,$2,3,0,6000,'{}'::jsonb) returning id",
  [owner,card.id]))[0].id;
 const beforeReviewCard=(await q(
  'select state,due,stability,difficulty,last_review,step,reps,lapses '+
  'from public.cards where id=$1',[card.id]))[0];
 const replacement={state:2,due:'2026-12-01T00:00:00Z',stability:8,
  difficulty:4,last_review:'2026-11-06T09:00:00Z',step:0,reps:2,lapses:0};
 const correctionCardVersion=(await q('select version from public.cards where id=$1',[card.id]))[0].version;
 await role('service_role');
 const reviewCorrection=command('review_corrections','correct',{
  target:{id:String(correctionReview)},expectedVersion:correctionCardVersion,patch:{reason:'Misgraded answer',
   rating:4,replacementState:replacement,schedulerParams:{method:'manual audit'}}});
 const correctedReview=status(await mcp(reviewCorrection),
  'review_corrections','correct');
 assert.ok(correctedReview.parameterSnapshotId,
  'review_corrections.correct: missing explicit scheduler snapshot');
 assert.equal(correctedReview.method,'disclosed_replacement');
 assert.deepEqual(await mcp(reviewCorrection),correctedReview,
  'review_corrections.correct: exact receipt replay');
 assert.equal((await mcp({...reviewCorrection,patch:{...reviewCorrection.patch,
  rating:2}})).status,'conflict',
  'review_corrections.correct: changed operationId accepted');
 await as(owner);
 const reviewedRow=(await q('select rating,params_id from public.reviews where id=$1',
  [correctionReview]))[0];
 assert.equal(reviewedRow.rating,4,'review_corrections.correct: owner grade mismatch');
 assert.equal(reviewedRow.params_id,correctedReview.parameterSnapshotId);
 assert.equal((await q('select stability from public.cards where id=$1',
  [card.id]))[0].stability,8,
  'review_corrections.correct: replacement not reflected by app');
 const snapshotParams=(await q('select params from public.review_parameter_sets where id=$1',
  [correctedReview.parameterSnapshotId]))[0].params;
 assert.deepEqual(snapshotParams.replacementState,replacement,
  'review_corrections.correct: historical replacement parameters lost');
 await as(other);
 assert.equal((await q('select count(*)::int n from public.reviews where id=$1',
  [correctionReview]))[0].n,0,'review_corrections: foreign app read');
 await role('service_role');
 await assert.rejects(q('select public.mcp_command($1::uuid,$2::text,$3::jsonb) data',
  [other,'chatgpt',JSON.stringify(command('review_corrections','void',{
   target:{id:String(correctionReview)},patch:{reason:'Not yours',
    replacementState:replacement}}))]),/Review not found for owner/,
  'review_corrections: foreign MCP command changed owner grade');
 await as(owner);
 assert.equal((await undo(correctedReview.actionNo)).undone,correctedReview.actionNo,
  'review_corrections.correct: audited undo rejected');
 await role(null);
 assert.equal((await q('select rating from public.reviews where id=$1',
  [correctionReview]))[0].rating,3,
  'review_corrections.correct: undo did not restore grade');
 assert.deepEqual((await q(
  'select state,due,stability,difficulty,last_review,step,reps,lapses '+
  'from public.cards where id=$1',[card.id]))[0],beforeReviewCard,
  'review_corrections.correct: undo did not restore card schedule');
 const voidCardVersion=(await q('select version from public.cards where id=$1',[card.id]))[0].version;
 await role('service_role');
 const reviewVoid=command('review_corrections','void',{
  target:{id:String(correctionReview)},expectedVersion:voidCardVersion,patch:{reason:'Review never occurred',
   replacementState:{...replacement,reps:1,stability:2}}});
 const voidedReview=status(await mcp(reviewVoid),'review_corrections','void');
 assert.deepEqual(await mcp(reviewVoid),voidedReview,
  'review_corrections.void: exact receipt replay');
 assert.equal((await mcp({...reviewVoid,patch:{...reviewVoid.patch,
  reason:'Different valid void reason'}})).status,'conflict',
  'review_corrections.void: changed operationId payload accepted');
 await as(owner);
 assert.ok((await q('select undone_at from public.reviews where id=$1',
  [correctionReview]))[0].undone_at,'review_corrections.void: app cannot see void');
 assert.equal((await q('select stability from public.cards where id=$1',
  [card.id]))[0].stability,2,
  'review_corrections.void: replacement card schedule not applied');
 assert.equal((await undo(voidedReview.actionNo)).undone,voidedReview.actionNo,
  'review_corrections.void: audited undo rejected');
 await role(null);
 assert.equal((await q('select undone_at from public.reviews where id=$1',
  [correctionReview]))[0].undone_at,null,
  'review_corrections.void: undo did not unvoid owner review');
 mark('review_corrections','correct','void');

 // N89: a subscription is registered only by the browser, while MCP may
 // rename, disable and restore its noncredential metadata. These operations
 // are deliberately NOT journal actions: an undo snapshot would leak secrets.
 await role(null);
 const n89Device=(await q("insert into public.push_devices(user_id,endpoint,p256dh,auth,label,platform) values($1,$2,'testkey','testauth','Parity device','desktop') returning id",
  [owner,'https://push.example.test/n89-parity']))[0].id;
 const n89Foreign=(await q("insert into public.push_devices(user_id,endpoint,p256dh,auth,label,platform) values($1,$2,'otherkey','otherauth','Foreign device','desktop') returning id",
  [other,'https://push.example.test/n89-parity-other']))[0].id;
 await role('service_role');
 const n89RenameRequest=command('push_devices','rename',{
  target:{id:n89Device},expectedVersion:1,patch:{label:'MCP parity renamed'}});
 const n89Renamed=await mcp(n89RenameRequest);
 assert.equal(n89Renamed.status,'ok');
 assert.equal(n89Renamed.actionNo,null,'N89 devices are intentionally not journalled');
 assert.equal(n89Renamed.changed[0].version,2);
 assert.deepEqual(await mcp(n89RenameRequest),n89Renamed,'N89 rename receipt replay');
 assert.equal((await mcp({...n89RenameRequest,patch:{label:'Changed'}})).status,'conflict');
 assert.equal((await mcp(command('push_devices','rename',{
  target:{id:n89Device},expectedVersion:1,patch:{label:'Stale'}
 }))).status,'conflict');
 const n89Disabled=await mcp(command('push_devices','disable',{
  target:{id:n89Device},expectedVersion:2,patch:{}}));
 assert.equal(n89Disabled.status,'ok');
 assert.equal(n89Disabled.current.disabled_reason,'removed');
 const n89Restored=await mcp(command('push_devices','restore',{
  target:{id:n89Device},expectedVersion:3,patch:{}}));
 assert.equal(n89Restored.status,'ok');
 assert.equal(n89Restored.current.disabled_reason,null);
 await assert.rejects(q('select public.mcp_command($1::uuid,$2::text,$3::jsonb)',
  [owner,'chatgpt',JSON.stringify(command('push_devices','rename',{
    target:{id:n89Foreign},expectedVersion:1,patch:{label:'Forgery'}}))]),
  /not found for owner/i);
 await as(owner);
 const n89AppDevice=(await q('select label,version from public.push_devices where id=$1',
  [n89Device]))[0];
 assert.deepEqual(n89AppDevice,{label:'MCP parity renamed',version:4});
 await role(null);
 assert.equal((await q("select count(*)::int n from public.action_changes where table_name='push_devices'"))[0].n,0);
 assert(!JSON.stringify([n89Renamed,n89Disabled,n89Restored]).includes('testauth'),
  'MCP returned subscription transport credentials');
 mark('push_devices','rename','disable','restore');

 // N89 holds: versioned MCP create, authenticated app edit, MCP delete and
 // action-log undo. A foreign owner cannot read or mutate the same scope.
 await role('service_role');
 const n89CreateRequest=command('notify_holds','create',{
  patch:{scope:'n94-notify',until:'2028-01-01T00:00:00Z'}});
 const n89Created=status(await mcp(n89CreateRequest),'notify_holds','create');
 assert.equal(n89Created.changed[0].version,1);
 assert.deepEqual(await mcp(n89CreateRequest),n89Created,'N89 hold replay');
 assert.equal((await mcp({...n89CreateRequest,patch:{
  scope:'n94-notify',until:'2028-01-02T00:00:00Z'}})).status,'conflict');
 await as(owner);
 const n89Edited=status(await app('notify_command',command('notify_holds','update',{
  target:{id:'n94-notify'},expectedVersion:1,
  patch:{until:'2028-02-01T00:00:00Z'}
 })),'notify_holds','update');
 assert.equal(n89Edited.changed[0].version,2);
 assert.equal((await q("select version from public.notify_holds where scope='n94-notify'"))[0].version,2);
 await as(other);
 assert.equal((await q("select count(*)::int n from public.notify_holds where scope='n94-notify'"))[0].n,0);
 await role('service_role');
 assert.equal((await mcp(command('notify_holds','update',{
  target:{id:'n94-notify'},expectedVersion:1,
  patch:{until:'2028-03-01T00:00:00Z'}
 }))).status,'conflict','N89 stale hold version accepted');
 await assert.rejects(q('select public.mcp_command($1::uuid,$2::text,$3::jsonb)',
  [other,'chatgpt',JSON.stringify(command('notify_holds','delete',{
   target:{id:'n94-notify'},expectedVersion:2,patch:{}
  }))]),/not found for owner/i);
 // First undo the edit. Its inverse is a live later action, so a subsequent
 // delete is tested separately rather than rewinding earlier history through it.
 await as(owner);
 assert.equal((await undo(n89Edited.actionNo)).undone,n89Edited.actionNo);
 assert.equal((await q("select version from public.notify_holds where scope='n94-notify'"))[0].version,1);
 await role('service_role');
 const n89DeleteRequest=command('notify_holds','delete',{
  target:{id:'n94-notify'},expectedVersion:1,patch:{}});
 const n89Deleted=status(await mcp(n89DeleteRequest),'notify_holds','delete');
 assert.deepEqual(await mcp(n89DeleteRequest),n89Deleted,'N89 delete replay');
 await as(owner);
 assert.equal((await q("select count(*)::int n from public.notify_holds where scope='n94-notify'"))[0].n,0);
 assert.equal((await undo(n89Deleted.actionNo)).undone,n89Deleted.actionNo);
 assert.equal((await q("select version from public.notify_holds where scope='n94-notify'"))[0].version,1);
 // Verify create-undo independently: undo_action will not rewind a different
 // earlier mutation through the later inverse record.
 await role('service_role');
 const n89CreateOnly=status(await mcp(command('notify_holds','create',{
  patch:{scope:'n94-undo-create',until:'2028-01-01T00:00:00Z'}
 })),'notify_holds','create');
 await as(owner);
 assert.equal((await undo(n89CreateOnly.actionNo)).undone,n89CreateOnly.actionNo);
 assert.equal((await q("select count(*)::int n from public.notify_holds where scope='n94-undo-create'"))[0].n,0);
 mark('notify_holds','create','update','delete');
 await role('service_role');
 // N160 recurring tasks: MCP lifecycle, replay, stale version, foreign owner and undo.
 const seriesCreate=command('task_series','create',{patch:{title:'N160 parity drill',freq:'daily'}});
 const seriesCreated=status(await mcp(seriesCreate),'task_series','create');
 const seriesId=seriesCreated.changed[0].id;
 assert.equal(seriesCreated.generated,15,'a daily series fills 15 days');
 assert.deepEqual(await mcp(seriesCreate),seriesCreated,'N160 series replay');
 assert.equal((await mcp({...seriesCreate,patch:{title:'Other',freq:'daily'}})).status,'conflict');
 await role(null);
 const seriesSkipDate=(await q('select (public.task_series_today($1)+2)::text d',[owner]))[0].d;
 await role('service_role');
 const seriesStep=async(operation,version,patch={})=>status(await mcp(command('task_series',operation,{
  target:{id:seriesId},expectedVersion:version,patch})),'task_series',operation);
 const seriesEdited=await seriesStep('update',1,{title:'N160 parity drill v2'});
 assert.equal(seriesEdited.changed[0].version,2);
 assert.equal((await mcp(command('task_series','update',{target:{id:seriesId},expectedVersion:1,
  patch:{title:'stale'}}))).status,'conflict','N160 stale series version accepted');
 const seriesSkipped=await seriesStep('skip',2,{date:seriesSkipDate});
 const seriesUnskipped=await seriesStep('unskip',3,{date:seriesSkipDate});
 const seriesStopped=await seriesStep('stop',4);
 const seriesResumed=await seriesStep('resume',5);
 assert.equal(seriesResumed.changed[0].version,6);
 await assert.rejects(q('select public.mcp_command($1::uuid,$2::text,$3::jsonb)',
  [other,'chatgpt',JSON.stringify(command('task_series','stop',{
   target:{id:seriesId},expectedVersion:6,patch:{}}))]),/not found/i);
 await as(owner);
 assert.equal((await undo(seriesResumed.actionNo)).undone,seriesResumed.actionNo);
 assert.equal((await q('select status from public.task_series where id=$1',[seriesId]))[0].status,'stopped');
 await role('service_role');
 const seriesOnly=status(await mcp(command('task_series','create',{
  patch:{title:'N160 undo create',freq:'weekdays'}})),'task_series','create');
 await as(owner);
 assert.equal((await undo(seriesOnly.actionNo)).undone,seriesOnly.actionNo);
 assert.equal((await q('select count(*)::int n from public.task_series where id=$1',[seriesOnly.changed[0].id]))[0].n,0);
 void seriesSkipped;void seriesUnskipped;void seriesStopped;
 mark('task_series','create','update','skip','unskip','stop','resume');
 await role('service_role');
 // N160 period plans: every operation through MCP, then the app boundary and undo.
 await role(null);
 const ppStart=(await q('select (public.task_series_today($1)+1)::text d',[owner]))[0].d;
 await role('service_role');
 status(await mcp(command('tasks','create',{patch:{title:'N160 plan me',estimate_minutes:60}})),'tasks','create');
 const ppPreview=await mcp(command('period_plans','preview',{patch:{period:'week',start_date:ppStart}}));
 assert.equal(ppPreview.status,'ok');assert.equal(ppPreview.actionNo,null);
 assert.ok(ppPreview.planned_minutes>=60,'preview places the task');
 const ppCreate=command('period_plans','create',{patch:{period:'week',start_date:ppStart}});
 const ppCreated=status(await mcp(ppCreate),'period_plans','create');
 assert.deepEqual(await mcp(ppCreate),ppCreated,'N160 plan replay');
 const ppId=ppCreated.changed[0].id;
 const ppStep=async(operation,version,patch={})=>status(await mcp(command('period_plans',operation,{
  target:{id:ppId},expectedVersion:version,patch})),'period_plans',operation);
 assert.equal((await mcp(command('period_plans','update',{target:{id:ppId},expectedVersion:9,patch:{}}))).status,'conflict');
 await ppStep('update',1,{daily_cap_minutes:180});
 await role(null);
 const ppIds=(await q('select placements from public.period_plans where id=$1',[ppId]))[0].placements.map(x=>x.id);
 await role('service_role');
 await ppStep('commit',2,{placement_ids:ppIds});
 await ppStep('replan',3);
 const ppArchived=await ppStep('archive',4,{cancel_blocks:true});
 await assert.rejects(q('select public.mcp_command($1::uuid,$2::text,$3::jsonb)',
  [other,'chatgpt',JSON.stringify(command('period_plans','archive',{target:{id:ppId},expectedVersion:5,patch:{}}))]),/not found/i);
 await as(owner);
 assert.equal((await undo(ppArchived.actionNo)).undone,ppArchived.actionNo);
 assert.equal((await q('select status from public.period_plans where id=$1',[ppId]))[0].status,'committed');
 mark('period_plans','create','update','preview','commit','replan','archive');
 await role('service_role');
 // N160 account controls: a test notification, and a confirmation token for disabling devices.
 const acTest=await mcp(command('account_controls','test_notification',{patch:{}}));
 assert.equal(acTest.status,'ok');assert.ok(acTest.notification_id);
 const acRequest=await mcp(command('account_controls','request',{patch:{action:'disable_devices'}}));
 assert.equal(acRequest.status,'ok');assert.ok(acRequest.confirm.token);
 await assert.rejects(q('select public.mcp_command($1::uuid,$2::text,$3::jsonb)',
  [owner,'chatgpt',JSON.stringify(command('account_controls','confirm',{patch:{action:'disable_devices',token:'00000000-0000-4000-8000-000000000000'}}))]),/missing, used, expired/);
 const acConfirm=await mcp(command('account_controls','confirm',{patch:{action:'disable_devices',token:acRequest.confirm.token}}));
 assert.equal(acConfirm.status,'ok');assert.equal(acConfirm.done,'disable_devices');
 mark('account_controls','request','confirm','test_notification');
 await role('service_role');
 // N160 device commands: register a device as the app does, then send, cancel and report.
 await as(owner);
 const dcDevice=(await q("select public.register_app_device('parity-device-01','Parity phone','android') r"))[0].r;
 await role('service_role');
 const dcSend=command('device_commands','send',{patch:{device_id:dcDevice.id,kind:'timer',payload:{action:'pause'}}});
 const dcSent=await mcp(dcSend);
 assert.equal(dcSent.status,'ok');assert.ok(dcSent.command_id);
 assert.deepEqual(await mcp(dcSend),dcSent,'N160 device command replay');
 await assert.rejects(q('select public.mcp_command($1::uuid,$2::text,$3::jsonb)',[other,'chatgpt',JSON.stringify(command('device_commands','send',{patch:{device_id:dcDevice.id,kind:'open',payload:{screen:'today'}}}))]),/Device not found/);
 await as(owner);
 assert.equal((await q("select public.device_command_report($1,'delivered') r",[dcSent.command_id]))[0].r.accepted,true);
 await role('service_role');
 const dcCancelled=await mcp(command('device_commands','cancel',{target:{id:dcSent.command_id},expectedVersion:2,patch:{}}));
 assert.equal(dcCancelled.status,'ok');
 mark('device_commands','send','cancel');
 await role('service_role');


 // N169: capacity overrides (generic round trip) and the two append-only facts.
 await role(null);
 const n169Subject='aaaaaaaa-0000-4000-8000-000000000001',n169Project='aaaaaaaa-0000-4000-8000-000000000002',n169Concept='aaaaaaaa-0000-4000-8000-000000000003';
 await q("insert into public.subjects(id,user_id,name,glyph,hue) values($1,$2,'N169 Math','M','cyan')",[n169Subject,owner]);
 await q("insert into public.projects(id,user_id,subject_id,slug,title,goal) values($1,$2,$3,'n169-parity','N169','Study')",[n169Project,owner,n169Subject]);
 await q("insert into public.concepts(id,user_id,subject_id,slug,name,blurb) values($1,$2,$3,'n169-concept','Group basics',$4)",
  [n169Concept,owner,n169Subject,'A proof sketch.\n']);
 await roundTrip('capacity_overrides',specs.capacity_overrides);
 await createOnlyTrip('recheck_decisions',{concept_id:n169Concept,level:'use',action:'rate_easy',note:'parity'},'note','parity');
 await createOnlyTrip('plan_baselines',{project_id:n169Project,reason:'parity baseline'},'reason','parity baseline');
 const n170Concept2='aaaaaaaa-0000-4000-8000-000000000004';
 await role(null);
 await q("insert into public.concepts(id,user_id,subject_id,slug,name,blurb) values($1,$2,$3,'n170-concept',$4,$5)",
  [n170Concept2,owner,n169Subject,'Ｆinite Cafe\u0301 𝟚','\ufeff\u00a0\tA Unicode proof of café.\nA second line: 𝔾.\r\n\u2028\u2029\u3000']);
 await twoStepTrip('assumptions',{concept_id:n169Concept,level:'recall',reason:'parity'},'revoke',async id=>(await q('select revoked_at is not null r from public.assumptions where id=$1',[id]))[0]?.r===true);
 await twoStepTrip('concept_aliases',{concept_a:n169Concept,concept_b:n170Concept2},'delete',async id=>(await q('select count(*)::int n from public.concept_aliases where id=$1',[id]))[0].n===0);
 // Atlas v3 (N172, N178): the registered Atlas commands through the real MCP dispatcher. Each operation: create-or-fixture → exact replay →
 // stale-version conflict (where versioned) → effect → undo restores the previous state. Browser-side writes stay revoked (atlas-v2.mjs).
 {
  // `ownerOnly`: the connector may draft a conversion but never decide it, so approve and reject run as the authenticated owner through the app function.
  const atlasStep=async(resource,operation,fields,effect,{stale=true,ownerOnly=false}={})=>{
   const send=async c=>{if(ownerOnly){await as(owner);try{return await app('atlas_conversion_command',c);}finally{await role('service_role');}}return mcp(c);};
   await role('service_role');
   const cmd=command(resource,operation,fields);
   if(ownerOnly)await assert.rejects(mcp(cmd),/Only the owner approves/,resource+'.'+operation+': the connector must not decide');
   if(stale&&fields.expectedVersion!==undefined){
    await assert.rejects(send(command(resource,operation,{...fields,expectedVersion:fields.expectedVersion+8})),/conflict|version/i,resource+'.'+operation+': stale version accepted');
   }
   const done=status(await send(cmd),resource,operation);
   assert.deepEqual(await send(cmd),done,resource+'.'+operation+': exact retry differs');
   await role(null);
   assert.equal(await effect(),true,resource+'.'+operation+': no effect');
   await as(owner);
   assert.equal(Number((await undo(done.actionNo)).undone),Number(done.actionNo),resource+'.'+operation+': undo failed');
   await role(null);
   assert.equal(await effect(),false,resource+'.'+operation+': undo did not restore the previous state');
   mark(resource,operation);
   return done;
  };
  const A=n=>'aaaaaaaa-0000-4000-8000-0000000002'+String(n).padStart(2,'0');
  await role(null);
  await q("insert into public.atlas_links(id,user_id,from_id,to_id,kind,origin,rationale) values($1,$2,$3,$4,'analogous','tutor','parity'),($5,$2,$4,$3,'contrasts','tutor','parity')",[A(1),owner,n169Concept,n170Concept2,A(2)]);
  const linkStatus=id=>async()=>(await q('select status from public.atlas_links where id=$1',[id]))[0].status;
  await atlasStep('atlas_links','approve',{target:{id:A(1)},expectedVersion:1,patch:{}},async()=>(await linkStatus(A(1))())==='approved');
  await atlasStep('atlas_links','reject',{target:{id:A(2)},expectedVersion:1,patch:{}},async()=>(await linkStatus(A(2))())==='rejected');
  // N225: command-only pending Atlas link through MCP (not owner autoapproval).
  await as(owner);
  const {contentHash}=await tsImport('../../../supabase/functions/_shared/adaptive/links.ts',import.meta.url);
  const conceptRows=await q('select c.id,c.name,c.blurb,c.version,public.content_hash(c) content_hash from public.concepts c where c.user_id=$1 and c.id in ($2,$3) order by c.id',
   [owner,n169Concept,n170Concept2]);
  assert.deepEqual(conceptRows.map(row=>row.id),[n169Concept,n170Concept2],
   'Owner-scoped concept hash projection must return both endpoints');
  const [from,to]=conceptRows;
  assert.equal(from.content_hash,'45a11c70','A trailing line break must not change the content hash');
  for(const row of conceptRows)assert.equal(row.content_hash,contentHash(row),
   'Computed and Atlas hashes must agree on multiline and Unicode text');
  await role('service_role');
  const typedPatch={from_id:n169Concept,to_id:n170Concept2,kind:'equivalent',
   confidence:0.94,rationale:'The same mathematical concept',
   from_version:from.version,to_version:to.version,
   from_hash:from.content_hash,to_hash:to.content_hash};
  const staleProposal=await mcp(command('atlas_link_proposals','create',{
   patch:{...typedPatch,from_version:typedPatch.from_version+8}}))
   .then(result=>result,error=>({status:'error',reason:String(error)}));
  assert.notEqual(staleProposal.status,'ok',
   'stale concept version accepted for proposed link: '+JSON.stringify(staleProposal));
  assert.match(JSON.stringify(staleProposal),/version conflict/i,
   'stale version must be a specific conflict, not an unclassified error: '+JSON.stringify(staleProposal));
  await role(null);
  assert.equal((await q("select count(*)::int n from public.atlas_links where user_id=$1 and kind='equivalent'",[owner]))[0].n,0,
   'stale proposal wrote an Atlas relationship before version validation');
  await role('service_role');
  await assert.rejects(mcp(command('atlas_link_proposals','create',{
    patch:{...typedPatch,from_hash:'deadbeef'}})),/hash mismatch/i,
    'mismatched hash must be rejected');
  await assert.rejects(mcp(command('atlas_link_proposals','create',{
    patch:{...typedPatch,from_hash:undefined,to_hash:undefined}})),/hash/i,
    'missing hashes must be rejected');
  const typedRequest=command('atlas_link_proposals','create',{patch:typedPatch});
  const typedReceipt=status(await mcp(typedRequest),'atlas_link_proposals','create');
  const typedId=typedReceipt.changed[0].id;
  assert.deepEqual(await mcp(typedRequest),typedReceipt,'typed link exact replay');
  assert.equal((await mcp({...typedRequest,patch:{...typedPatch,rationale:'Altered claim'}})).status,
   'conflict','typed link changed operationId accepted');
  await role(null);
  assert.equal((await q('select status from public.atlas_links where id=$1',[typedId]))[0].status,
   'proposed','created typed link not pending');
  assert.equal((await mcpPage('atlas_links',typedId)).items[0].status,'proposed',
   'pending link missing from owner MCP read');
  await as(other);
  assert.equal((await q('select count(*)::int n from public.atlas_links where id=$1',[typedId]))[0].n,0,
   'typed link leaked to foreign owner');
  await role('service_role');
  await assert.rejects(q('select public.mcp_command($1::uuid,$2::text,$3::jsonb) data',
    [other,'chatgpt',JSON.stringify(command('atlas_link_proposals','create',{patch:typedPatch}))]),
    /not found for owner/i,'MCP accepted foreign link endpoints');
  await as(owner);
  assert.equal(Number((await undo(typedReceipt.actionNo)).undone),Number(typedReceipt.actionNo),
   'typed link Undo failed');
  await role(null);
  assert.equal((await q('select count(*)::int n from public.atlas_links where id=$1',[typedId]))[0].n,0,
   'typed link Undo retained proposed row');
  // Rejection preserves history. Changed content enables version-checked resubmission.
  await role('service_role');
  const rejected=status(await mcp(command('atlas_link_proposals','create',{patch:typedPatch})),
    'atlas_link_proposals','create');
  const rejectedId=rejected.changed[0].id;
  await atlasStep('atlas_links','reject',{target:{id:rejectedId},expectedVersion:1,patch:{}},
    async()=>(await q('select status from public.atlas_links where id=$1',[rejectedId]))[0].status==='rejected');
  // atlasStep undoes the rejection, so reject again without undo for the resubmission fixture.
  await role(null);
  const restored=(await q('select version,status from public.atlas_links where id=$1',[rejectedId]))[0];
  assert.equal(restored.status,'proposed','Undo must restore a proposed link before re-rejection');
  await role('service_role');
  await mcp(command('atlas_links','reject',{target:{id:rejectedId},expectedVersion:restored.version,patch:{}}));
  await role(null);
  const oldVersion=(await q('select version from public.atlas_links where id=$1',[rejectedId]))[0].version;
  await role('service_role');
  const unchanged=await mcp(command('atlas_link_proposals','create',{
    patch:{...typedPatch,expected_rejected_version:oldVersion}})).then(x=>x,e=>({error:String(e)}));
  assert.match(JSON.stringify(unchanged),/unchanged/i);
  await role(null);
  await q("update public.concepts set blurb='Edited proof concept' where id=$1",[n169Concept]);
  const refreshed=(await q('select c.version,public.content_hash(c) content_hash from public.concepts c where c.id=$1',[n169Concept]))[0];
  const revised={...typedPatch,from_version:refreshed.version,
    from_hash:refreshed.content_hash,expected_rejected_version:oldVersion};
  await role('service_role');
  const resubmitted=status(await mcp(command('atlas_link_proposals','create',{patch:revised})),
    'atlas_link_proposals','create');
  assert.equal(resubmitted.changed[0].id,rejectedId,'rejected link identity must be retained');
  await role(null);
  assert.equal((await q('select status from public.atlas_links where id=$1',[rejectedId]))[0].status,'proposed');
  assert.ok((await q("select count(*)::int n from public.action_changes where table_name='atlas_links' and row_pk->>'id'=$1",[rejectedId]))[0].n>=2,
    'rejection history must remain in audit journal');
  await role('service_role');
  // Reviewer regression: a rejected forward link must not mask an approved reverse.
  await role(null);
  const symA=(await q("insert into public.concepts(user_id,subject_id,slug,name,blurb) values($1,$2,'n225-symmetric-a','Symmetric A','Original') returning id,version,name,blurb",[owner,n169Subject]))[0];
  const symB=(await q("insert into public.concepts(user_id,subject_id,slug,name,blurb) values($1,$2,'n225-symmetric-b','Symmetric B','Original') returning id,version,name,blurb",[owner,n169Subject]))[0];
  const hA=contentHash(symA),hB=contentHash(symB);
  await q("insert into public.atlas_links(id,user_id,from_id,to_id,kind,status,origin,from_hash,to_hash) values($1,$2,$3,$4,'equivalent','rejected','tutor','stale','stale'),($5,$2,$4,$3,'equivalent','approved','tutor',$6,$7)",
    [A(7),owner,symA.id,symB.id,A(8),hB,hA]);
  await role('service_role');
  await assert.rejects(mcp(command('atlas_link_proposals','create',{patch:{
    from_id:symA.id,to_id:symB.id,kind:'equivalent',confidence:0.9,
    rationale:'Candidate reconsidered after changing its description',
    from_hash:hA,to_hash:hB,from_version:symA.version,
    to_version:symB.version,expected_rejected_version:1
  }})),/already exists/i,'approved reverse link must block rejected forward resubmission');
  await role(null);
  const symStatus=await q('select id,status from public.atlas_links where id=$1 or id=$2',[A(7),A(8)]);
  assert.deepEqual(new Map(symStatus.map(r=>[r.id,r.status])),
   new Map([[A(7),'rejected'],[A(8),'approved']]),
   'neither historical link decision may change on a failed resubmission');
  await role('service_role');
  mark('atlas_link_proposals','create');
  await role(null);
  const conceptVersion=Number((await q('select version from public.concepts where id=$1',[n169Concept]))[0].version);
  await atlasStep('atlas_concepts','update',{target:{id:n169Concept},expectedVersion:conceptVersion,patch:{kind:'technique'}},
   async()=>(await q('select kind from public.concepts where id=$1',[n169Concept]))[0].kind==='technique');
  await atlasStep('atlas_settings','update',{patch:{card_cap:0.2}},
   async()=>(await q("select atlas->>'card_cap' v from public.settings where user_id=$1",[owner]))[0].v==='0.2',{stale:false});
  await role(null);
  const ev=(await q("insert into public.instruction_events(user_id,concept_id,origin) values($1,$2,'tutor') returning id",[owner,n169Concept]))[0].id;
  await atlasStep('instruction_events','void',{target:{id:String(ev)},expectedVersion:1,patch:{}},
   async()=>(await q('select voided_at is not null v from public.instruction_events where id=$1',[ev]))[0].v===true);
  // plan conversions: a tutor draft, then the owner's approval or rejection, each one undoable action
  const conversion={schema:'plan_template_v1',map:{},checkpoints:[],cards:[]};
  const draftIds=[];
  for(const operation of ['approve','reject']){
   await role('service_role');
   const draft=status(await mcp(command('plan_conversions','create',{patch:{project_id:n169Project,conversion}})),'plan_conversions','create');
   const id=draft.changed[0].id;draftIds.push(id);
   await role(null);
   assert.equal((await q("select payload?'atlas_conversion' v from public.proposals where id=$1",[id]))[0].v,true,'plan_conversions: draft not stored as a proposal');
   await atlasStep('plan_conversions',operation,{target:{id},expectedVersion:Number((await q('select version from public.proposals where id=$1',[id]))[0].version),patch:{}},
    async()=>(await q('select status from public.proposals where id=$1',[id]))[0].status===(operation==='approve'?'approved':'rejected'),{ownerOnly:true});
  }
  mark('plan_conversions','create');
 }

 // N226 end-to-end MCP graph operations and evidence-preserving merge guard.
 {
   await role(null);
   const subject='aaaaaaaa-0000-4000-8000-000000000001';
   const empty=(await q("insert into public.concepts(user_id,subject_id,name,slug) values($1,$2,'N226 empty','n226-empty') returning id,version",[owner,subject]))[0];
   await role('service_role');
   const level=command('atlas_graph_edits','change_level',{target:{id:empty.id},expectedVersion:empty.version,patch:{level:'system'}});
   const setLevel=status(await mcp(level),'atlas_graph_edits','change_level');
   assert.deepEqual(await mcp(level),setLevel,'N226 level retry must be identical');
   await role(null);
   assert.equal((await q('select level from public.concepts where id=$1',[empty.id]))[0].level,'system');
   await as(owner);
   assert.equal(Number((await undo(setLevel.actionNo)).undone),Number(setLevel.actionNo));
   await role(null);
   assert.equal((await q('select level from public.concepts where id=$1',[empty.id]))[0].level,'planet');
   mark('atlas_graph_edits','change_level');

   const beforeDelete=(await q('select version from public.concepts where id=$1',[empty.id]))[0].version;
   await role('service_role');
   const remove=command('atlas_graph_edits','delete_empty',{target:{id:empty.id},expectedVersion:beforeDelete,patch:{}});
   const gone=status(await mcp(remove),'atlas_graph_edits','delete_empty');
   await role(null);
   assert.equal((await q('select count(*)::int n from public.concepts where id=$1',[empty.id]))[0].n,0);
   await as(owner);
   assert.equal(Number((await undo(gone.actionNo)).undone),Number(gone.actionNo));
   await role(null);
   assert.equal((await q('select count(*)::int n from public.concepts where id=$1',[empty.id]))[0].n,1);
   mark('atlas_graph_edits','delete_empty');

   const source='aaaaaaaa-0000-4000-8000-000000000003';
   const target='aaaaaaaa-0000-4000-8000-000000000004';
   await q("insert into public.concept_links(user_id,from_id,to_id,kind) values($1,$2,$3,'related')",[owner,source,target]);
   const sourceVersion=(await q('select version from public.concepts where id=$1',[source]))[0].version;
   await role('service_role');
   const reclass=command('atlas_graph_edits','reclassify_link',{
     target:{id:source},expectedVersion:sourceVersion,
     patch:{to_id:target,from_kind:'related',to_kind:'prereq'}});
   const changed=status(await mcp(reclass),'atlas_graph_edits','reclassify_link');
   assert.deepEqual(await mcp(reclass),changed,'N226 reclassify retry');
   await role(null);
   assert.equal((await q('select kind from public.concept_links where from_id=$1 and to_id=$2',[source,target]))[0].kind,'prereq');
   await as(owner);
   assert.equal(Number((await undo(changed.actionNo)).undone),Number(changed.actionNo));
   await role(null);
   assert.equal((await q('select kind from public.concept_links where from_id=$1 and to_id=$2',[source,target]))[0].kind,'related');
   mark('atlas_graph_edits','reclassify_link');

   const third=(await q("insert into public.concepts(user_id,subject_id,name,slug) values($1,$2,'N226 destination','n226-destination') returning id,version",[owner,subject]))[0];
   const srcV=(await q('select version from public.concepts where id=$1',[source]))[0].version;
   const targetV=(await q('select version from public.concepts where id=$1',[target]))[0].version;
   await role('service_role');
   const edges=[{from_id:source,to_id:third.id,kind:'prereq',from_version:srcV,to_version:third.version},
                {from_id:target,to_id:third.id,kind:'related',from_version:targetV,to_version:third.version}];
   await assert.rejects(mcp(command('atlas_graph_edits','link_batch',{patch:{links:
     [{...edges[0],from_version:edges[0].from_version+8}]}})),/version conflict/i);
   const batch=command('atlas_graph_edits','link_batch',{patch:{links:edges}});
   const added=status(await mcp(batch),'atlas_graph_edits','link_batch');
   assert.deepEqual(await mcp(batch),added,'N226 batch idempotent retry');
   await role(null);
   assert.equal((await q('select count(*)::int n from public.concept_links where to_id=$1',[third.id]))[0].n,2);
   await as(other);
   assert.equal((await q('select count(*)::int n from public.concept_links where to_id=$1',[third.id]))[0].n,0,'N226 other owner sees links');
   await as(owner);
   assert.equal(Number((await undo(added.actionNo)).undone),Number(added.actionNo));
   await role(null);
   assert.equal((await q('select count(*)::int n from public.concept_links where to_id=$1',[third.id]))[0].n,0);
   mark('atlas_graph_edits','link_batch');

   // The legacy merge is denied when its source carries facts that it does not
   // rewire. No existing fact is deleted or unlinked; owner may create an alias.
   await q("insert into public.recheck_decisions(user_id,concept_id,level,action) values($1,$2,'use','rate_easy')",[owner,source]);
   const sV=(await q('select version from public.concepts where id=$1',[source]))[0].version;
   const tV=(await q('select version from public.concepts where id=$1',[target]))[0].version;
   await role('service_role');
   await assert.rejects(mcp(command('concepts','merge',{
     target:{id:source},expectedVersion:sV,patch:{keep_id:target,keep_version:tV}})),/learning evidence or semantic links/i);
   await role(null);
   assert.equal((await q('select count(*)::int n from public.recheck_decisions where concept_id=$1',[source]))[0].n,1);
   assert.equal((await q('select count(*)::int n from public.concepts where id=$1',[source]))[0].n,1);
 }


 // N226 reviewer: cue-only references are still learning facts. Both existing
 // legacy merge and new delete_empty must refuse physical removal.
 {
  await role(null);
  const subject='aaaaaaaa-0000-4000-8000-000000000001';
  for(const mode of ['attempts','items']){
   const prefix='n226-cue-'+mode;
   const a=(await q('insert into public.concepts(user_id,subject_id,name,slug) values($1,$2,$3,$4) returning id,version',
    [owner,subject,'Cue source '+mode,prefix+'-source']))[0];
   const b=(await q('insert into public.concepts(user_id,subject_id,name,slug) values($1,$2,$3,$4) returning id,version',
    [owner,subject,'Cue target '+mode,prefix+'-target']))[0];
   if(mode==='attempts')
    await q('insert into public.attempts(user_id,cued) values($1,array[$2::uuid])',[owner,a.id]);
   else
    await q("insert into public.items(user_id,origin,text,fingerprint,cued) values($1,'user_supplied',$2,$3,array[$4::uuid])",
     [owner,'N226 cue-only item','n226-cue-array-only',a.id]);
   await role('service_role');
   await assert.rejects(mcp(command('atlas_graph_edits','delete_empty',{
    target:{id:a.id},expectedVersion:a.version,patch:{}})),/learning evidence or semantic links/i,
    'delete_empty dropped '+mode+'.cued');
   await assert.rejects(mcp(command('concepts','merge',{
    target:{id:a.id},expectedVersion:a.version,patch:{keep_id:b.id,keep_version:b.version}})),
    /learning evidence or semantic links/i,'legacy merge dropped '+mode+'.cued');
   await role(null);
   assert.equal((await q('select count(*)::int n from public.concepts where id=$1',[a.id]))[0].n,1);
   assert.equal((await q('select count(*)::int n from public.'+mode+' where user_id=$1 and $2::uuid=any(cued)',
    [owner,a.id]))[0].n,1,'historical cue reference was erased');
  }
 }

 // N226 reviewer: all rejection paths must preserve the original graph.
 {
  await role(null);
  const subject='aaaaaaaa-0000-4000-8000-000000000001';
  const p=(await q("insert into public.concepts(user_id,subject_id,name,slug,level) values($1,$2,'N226 parent','n226-parent-level','system') returning id,version",
   [owner,subject]))[0];
  const c=(await q("insert into public.concepts(user_id,subject_id,name,slug,level,parent_id) values($1,$2,'N226 child','n226-child-level','planet',$3) returning id,version",
   [owner,subject,p.id]))[0];
  await role('service_role');
  await assert.rejects(mcp(command('atlas_graph_edits','change_level',{
   target:{id:p.id},expectedVersion:p.version,patch:{level:'moon'}})),/above child levels/i);
  await assert.rejects(mcp(command('atlas_graph_edits','change_level',{
   target:{id:c.id},expectedVersion:c.version,patch:{level:'galaxy'}})),/below parent level/i);
  await assert.rejects(q('select public.mcp_command($1::uuid,$2::text,$3::jsonb) data',
   [other,'chatgpt',JSON.stringify(command('atlas_graph_edits','delete_empty',{
    target:{id:p.id},expectedVersion:p.version,patch:{}}))]),/not found for owner/i);
  await assert.rejects(q('select public.mcp_command($1::uuid,$2::text,$3::jsonb) data',
   [other,'chatgpt',JSON.stringify(command('atlas_graph_edits','link_batch',{patch:{links:[
    {from_id:p.id,to_id:c.id,kind:'related',from_version:p.version,to_version:c.version}
   ]}}))]),/source missing or version conflict/i);
  await role(null);
  assert.equal((await q('select level from public.concepts where id=$1',[p.id]))[0].level,'system');
  assert.equal((await q('select level from public.concepts where id=$1',[c.id]))[0].level,'planet');

  const a=(await q("insert into public.concepts(user_id,subject_id,name,slug) values($1,$2,'N226 cycle source','n226-cycle-source') returning id,version",
   [owner,subject]))[0];
  const b=(await q("insert into public.concepts(user_id,subject_id,name,slug) values($1,$2,'N226 cycle target','n226-cycle-target') returning id,version",
   [owner,subject]))[0];
  await q("insert into public.concept_links(user_id,from_id,to_id,kind) values($1,$2,$3,'related'),($1,$3,$2,'prereq')",
   [owner,a.id,b.id]);
  await role('service_role');
  await assert.rejects(mcp(command('atlas_graph_edits','reclassify_link',{
   target:{id:a.id},expectedVersion:a.version,patch:{to_id:b.id,from_kind:'related',to_kind:'prereq'}
  })),/cycle/i,'reclassifying a cycle must reject');
  await role(null);
  assert.equal((await q('select kind from public.concept_links where from_id=$1 and to_id=$2',
   [a.id,b.id]))[0].kind,'related');

  const nodes=[];
  for(const suffix of ['a','b','c'])nodes.push((await q(
   'insert into public.concepts(user_id,subject_id,name,slug) values($1,$2,$3,$4) returning id,version',
   [owner,subject,'N226 batch '+suffix,'n226-cycle-batch-'+suffix]))[0]);
  const [x,y,z]=nodes;
  const links=[
   {from_id:x.id,to_id:y.id,kind:'related',from_version:x.version,to_version:y.version},
   {from_id:y.id,to_id:z.id,kind:'prereq',from_version:y.version,to_version:z.version},
   {from_id:z.id,to_id:y.id,kind:'prereq',from_version:z.version,to_version:y.version}
  ];
  const failed=command('atlas_graph_edits','link_batch',{patch:{links}});
  await role('service_role');
  await assert.rejects(mcp(failed),/cycle/i,'third edge must roll back entire batch');
  await role(null);
  assert.equal((await q('select count(*)::int n from public.concept_links where user_id=$1 and from_id=any($2::uuid[])',
   [owner,nodes.map(n=>n.id)]))[0].n,0,'partial batch edges persisted');
  assert.equal((await q('select count(*)::int n from public.command_receipts where user_id=$1 and operation_id=$2',
   [owner,failed.operationId]))[0].n,0,'failed batch produced a receipt');
  for(const node of nodes)
   assert.equal((await q('select version from public.concepts where id=$1',[node.id]))[0].version,
    node.version,'failed batch bumped an endpoint version');
 }

 await checkSessionProgressParity(db,{owner,other});
 mark('session_progress','save');
 await checkExamParity({q,role,as,owner,other,command,mcp,app,mcpPage,undo,status,mark});
 await role('service_role');
 // For the *actually completed* resource operation families, never allow a
 // missing schema operation to be covered by a metadata-only smoke test.
 // Every MCP-enabled resource and operation must have a real owner/MCP
 // round trip; a newly registered MCP resource fails here by name.
 for(const row of registry)requireCoverage(row.resource,
  row.schema.operations,exercised.get(row.resource)||new Set());

 console.log('PASS N94 '+exercised.size+' resource families with real owner/MCP lifecycles, receipts and undo');
}finally{await db.close();}
