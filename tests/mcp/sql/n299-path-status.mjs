// N299: archiving a path from the app, listing archived paths and restoring them, under the visible_project policy.
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();
const q=async(s,p=[])=>(await db.query(s,p)).rows;
const owner='11111111-1111-1111-1111-111111111111';
const other='22222222-2222-2222-2222-222222222222';
const subject='44444444-4444-4444-8444-444444444444';
const project='55555555-5555-4555-8555-555555555555';
const system='56565656-5656-4565-8565-565656565656';
const as=async who=>{
 await db.exec('reset role');
 await q("select set_config('test.uid',$1,false)",[who]);
 await db.exec('set role authenticated');
};
try{
 await db.exec("create role anon; create role authenticated; create role service_role; create schema auth; create schema extensions; create table auth.users(id uuid primary key)");
 await db.exec(oauthProviderSchemaSql);
 await db.exec("create function auth.uid() returns uuid language sql as $auth$ select coalesce(nullif(coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb->>'sub','')::uuid,nullif(current_setting('test.uid',true),'')::uuid) $auth$");
 await db.exec("create function extensions.gen_random_bytes(n int) returns bytea language sql as $bytes$select decode(repeat('00',n),'hex')$bytes$");
 await db.exec("grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated");
 const dir=new URL('../../../supabase/migrations/',import.meta.url);
 const names=(await readdir(dir)).filter(n=>n.endsWith('.sql')&&!n.includes('_storage')).sort();
 assert(names.includes('20261218010000_n299_path_status.sql'));
 for(const name of names)await db.exec(await readFile(new URL(name,dir),'utf8'));
 await q('insert into auth.users(id) values($1),($2)',[owner,other]);
 await q("insert into public.settings(user_id,connector_secret) values($1,$2)",[owner,'a'.repeat(48)]);
 await q("insert into public.settings(user_id,connector_secret) values($1,$2)",[other,'b'.repeat(48)]);
 await q("insert into public.subjects(id,user_id,name,glyph,hue) values($1,$2,'Analysis','∫','cyan')",[subject,owner]);
 await q("insert into public.projects(id,user_id,subject_id,slug,title,goal,status) values($1,$2,$3,'analysis-1','Analysis 1 Probability','Study','active')",[project,owner,subject]);
 await q("insert into public.projects(id,user_id,slug,title,goal,status,system) values($1,$2,'inbox','Inbox','Inbox','active',true)",[system,owner]);
 await q("insert into public.checkpoints(user_id,project_id,code,position,title,objective,criterion,steps,status) values($1,$2,'CP1',1,'Sets','Know sets','Proof',$3::jsonb,'demonstrated'),($1,$2,'CP2',2,'Maps','Know maps','Proof',$3::jsonb,'in_progress')",[owner,project,JSON.stringify(['Explain'])]);

 // The reported failure: the app's own update of status to archived, reading the row back, is refused by RLS.
 await as(owner);
 await assert.rejects(q("update public.projects set status='archived' where id=$1 and user_id=$2 returning *",[project,owner]),/visible_project/);
 assert.equal((await q("select status from public.projects where id=$1",[project]))[0].status,'active');

 // Archive through the owner-checked function: the path leaves the library and appears under Archived.
 const archived=(await q("select public.lemma_set_project_status($1,'archived') row",[project]))[0].row;
 assert.equal(archived.id,project);
 assert.equal(archived.status,'archived');
 assert.equal((await q("select count(*)::int n from public.projects where id=$1",[project]))[0].n,0);
 const list=(await q("select public.lemma_archived_project_summaries() row")).map(r=>r.row);
 assert.equal(list.length,1);
 assert.deepEqual({id:list[0].id,slug:list[0].slug,title:list[0].title,status:list[0].status,done:list[0].done,total:list[0].total,subject:list[0].subject.name},
  {id:project,slug:'analysis-1',title:'Analysis 1 Probability',status:'archived',done:1,total:2,subject:'Analysis'});

 // Another account sees nothing and cannot change it; the system path and unknown statuses are refused.
 await as(other);
 assert.equal((await q("select count(*)::int n from public.lemma_archived_project_summaries()"))[0].n,0);
 await assert.rejects(q("select public.lemma_set_project_status($1,'active')",[project]),/Path not found/);
 await as(owner);
 await assert.rejects(q("select public.lemma_set_project_status($1,'archived')",[system]),/Path not found/);
 await assert.rejects(q("select public.lemma_set_project_status($1,'deleted')",[project]),/Path status must be/);

 // A browser cannot forge the journal's provenance; the change is journalled as the app's.
 await q("select set_config('lemma.source','mcp',false), set_config('lemma.tool','forged',false)");
 const restored=(await q("select public.lemma_set_project_status($1,'active') row",[project]))[0].row;
 assert.equal(restored.status,'active');
 await q("select set_config('lemma.source','',false), set_config('lemma.tool','',false)");
 assert.equal((await q("select status from public.projects where id=$1",[project]))[0].status,'active');
 assert.equal((await q("select count(*)::int n from public.lemma_archived_project_summaries()"))[0].n,0);
 await db.exec('reset role');
 const journal=await q("select a.source,a.tool,a.summary,c.old->>'status' before,c.new->>'status' after from public.actions a join public.action_changes c on c.action_no=a.no where a.user_id=$1 and c.table_name='projects' order by a.no",[owner]);
 assert.deepEqual(journal.map(j=>[j.source,j.tool,j.before,j.after]).slice(-2),[['app','set_project_status','active','archived'],['app','set_project_status','archived','active']]);
 assert.equal(journal.at(-2).summary,'Archive path');

 // Only signed-in accounts may call either function.
 for(const fn of ['lemma_set_project_status(uuid,text)','lemma_archived_project_summaries()']){
  assert.equal((await q(`select has_function_privilege('anon','public.${fn}','EXECUTE') ok`))[0].ok,false,fn);
  assert.equal((await q(`select has_function_privilege('authenticated','public.${fn}','EXECUTE') ok`))[0].ok,true,fn);
 }
 console.log('n299 path status: ok');
}finally{await db.close();}
