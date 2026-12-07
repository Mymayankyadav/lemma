// BUG1759: full-migration regression for owner-scoped deletion with immutable evidence.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';

const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();
const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
const one=async(sql,args=[])=>(await q(sql,args))[0];
const service=async fn=>{
  await db.exec('set role service_role');
  try{return await fn();}finally{await db.exec('reset role');}
};
const preview=(owner,table,id)=>service(async()=>(await one(
  'select public.n239_mcp_delete_scope($1,$2,$3::jsonb,false) r',
  [owner,table,JSON.stringify({id})])).r);
const remove=async(owner,table,id)=>{
  const scope=await preview(owner,table,id);
  return service(async()=>(await one(
    "select public.mcp_commit($1,'delete','other','Delete with evidence',$2::jsonb) r",
    [owner,JSON.stringify([{op:'delete',table,where:{id},expectedScope:scope.token}])])).r);
};
const fact=async id=>(await one(
  "select to_jsonb(e)-array['version','updated_at','updated_source'] r from public.evidence e where id=$1",
  [id]))?.r;

async function seed(secret){
  const [owner,subject,project,checkpoint,concept,item,session,sibling]=Array.from({length:8},randomUUID);
  await q('insert into auth.users(id) values($1)',[owner]);
  await q('insert into public.settings(user_id,connector_secret) values($1,$2)',[owner,secret.repeat(48)]);
  await q("insert into public.subjects(id,user_id,name,glyph,hue) values($1,$2,'Math','M','cyan')",[subject,owner]);
  await q("insert into public.projects(id,user_id,subject_id,slug,title,goal) values($1,$2,$3,'proof','Proof','Study')",[project,owner,subject]);
  await q("insert into public.checkpoints(id,user_id,project_id,code,position,title,objective,criterion,steps) values($1,$2,$3,'CP1',1,'Proof','Prove','Explain','[\"Prove\"]')",[checkpoint,owner,project]);
  await q("insert into public.concepts(id,user_id,subject_id,slug,name) values($1,$2,$3,'proof','Proof')",[concept,owner,subject]);
  await q("insert into public.items(id,user_id,origin,text,fingerprint) values($1,$2,'tutor_generated','Prove the claim','bug1759')",[item,owner]);
  await q("insert into public.sessions(id,user_id,project_id,number,goal,style,checkpoint_id) values($1,$2,$3,1,'Proof','socratic',$4),($5,$2,$3,2,'Other','socratic',null)",[session,owner,project,checkpoint,sibling]);
  const event=(await one("insert into public.session_events(user_id,session_id,checkpoint_id,kind,body,outcome) values($1,$2,$3,'attempt','A proof','demonstrated') returning id",[owner,session,checkpoint])).id;
  const evidence=(await one("insert into public.evidence(user_id,session_id,session_event_id,project_id,checkpoint_id,concept_id,item_id,level,outcome,kind,origin,ctx) values($1,$2,$3,$4,$5,$6,$7,'use','pass','attempt','tutor','{\"fixture\":true}') returning id",[owner,session,event,project,checkpoint,concept,item])).id;
  return {owner,project,checkpoint,concept,item,session,sibling,event,evidence};
}

try{
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema extensions; create table auth.users(id uuid primary key)");
  await db.exec(oauthProviderSchemaSql);
  await db.exec("create function auth.uid() returns uuid language sql as $auth$ select coalesce(nullif(coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb->>'sub','')::uuid,nullif(current_setting('test.uid',true),'')::uuid) $auth$");
  await db.exec("create function extensions.gen_random_bytes(n int) returns bytea language sql as $bytes$select decode(repeat('00',n),'hex')$bytes$");
  await db.exec("grant usage on schema auth to authenticated,service_role; grant execute on function auth.uid() to authenticated,service_role");
  const dir=new URL('../../../supabase/migrations/',import.meta.url);
  const names=(await readdir(dir)).filter(n=>n.endsWith('.sql')&&!n.includes('_storage')).sort();
  for(const n of names)await db.exec(await readFile(new URL(n,dir),'utf8'));

  const mine=await seed('a'),other=await seed('b');
  const before=await fact(mine.evidence),otherBefore=await fact(other.evidence);
  assert.ok(before.session_id&&before.session_event_id&&before.checkpoint_id&&before.concept_id&&before.item_id);

  // Even privileged direct updates must not alter evidence or detach live parents.
  for(const change of ["outcome='fail'","ctx='{}'","session_id=null","session_event_id=null","checkpoint_id=null","concept_id=null","item_id=null"]){
    await assert.rejects(q('update public.evidence set '+change+' where id=$1',[mine.evidence]),/append-only/,change);
  }
  await assert.rejects(q('update public.evidence set session_id=$1 where id=$2',[mine.sibling,mine.evidence]),/append-only/);
  // Trigger depth alone must not authorize an unrelated nested update.
  await db.exec("create temp table bug1759_probe(evidence_id bigint,edit_content boolean)");
  await db.exec("create function pg_temp.bug1759_probe_edit() returns trigger language plpgsql as $probe$ begin if new.edit_content then update public.evidence set outcome='fail' where id=new.evidence_id; else update public.evidence set session_id=null where id=new.evidence_id; end if; return new; end $probe$");
  await db.exec("create trigger bug1759_probe_edit before insert on bug1759_probe for each row execute function pg_temp.bug1759_probe_edit()");
  for(const edit of [true,false])await assert.rejects(q('insert into bug1759_probe values($1,$2)',[mine.evidence,edit]),/append-only/);
  assert.deepEqual(await fact(mine.evidence),before);

  // The current public MCP path uses an owner-bound preview token before deletion.
  await assert.rejects(preview(mine.owner,'sessions',other.session),/changed or not found/);
  const receipt=await remove(mine.owner,'sessions',mine.session);
  assert.ok(receipt.action,'the deletion is journalled');
  assert.equal((await q('select id from public.sessions where id=$1',[mine.session])).length,0);
  assert.equal((await q('select id from public.session_events where id=$1',[mine.event])).length,0);
  assert.equal((await q('select id from public.sessions where id=$1',[mine.sibling])).length,1);
  assert.deepEqual(await fact(mine.evidence),{...before,session_id:null,session_event_id:null},'the observation survives, only its deleted links clear');
  assert.deepEqual(await fact(other.evidence),otherBefore,'another owner is untouched');
  await assert.rejects(q('update public.evidence set session_id=$1 where id=$2',[mine.sibling,mine.evidence]),/append-only/);
  await assert.rejects(q("update public.evidence set outcome='fail' where id=$1",[mine.evidence]),/append-only/);

  // N239 intentionally protects concepts that still have learning evidence.
  await assert.rejects(preview(mine.owner,'concepts',mine.concept),/learning evidence or semantic links/);
  await remove(mine.owner,'checkpoints',mine.checkpoint);
  assert.deepEqual(await fact(mine.evidence),{...before,session_id:null,session_event_id:null,checkpoint_id:null});
  await q('delete from public.items where user_id=$1 and id=$2',[mine.owner,mine.item]);
  assert.deepEqual(await fact(mine.evidence),{...before,session_id:null,session_event_id:null,checkpoint_id:null,item_id:null});

  // Legacy observations can remain after Atlas cutover, and must still detach.
  await q('update public.settings set atlas_migrated_at=now() where user_id=$1',[other.owner]);
  await remove(other.owner,'sessions',other.session);
  assert.deepEqual(await fact(other.evidence),{...otherBefore,session_id:null,session_event_id:null});
  await assert.rejects(q("update public.evidence set outcome='fail' where id=$1",[other.evidence]),/append-only|frozen/);

  // Owner visibility and direct browser mutation restrictions remain unchanged.
  await q("select set_config('test.uid',$1,false)",[mine.owner]);
  await db.exec('set role authenticated');
  try{
    assert.deepEqual((await q('select id from public.evidence order by id')).map(r=>String(r.id)),[String(mine.evidence)]);
    assert.deepEqual(await one("select has_table_privilege('authenticated','public.evidence','UPDATE') u,has_table_privilege('authenticated','public.evidence','DELETE') d"),{u:false,d:false});
  }finally{await db.exec('reset role');}
  console.log('PASS BUG1759: session/event, checkpoint and item cleanup; immutable owner evidence');
}finally{await db.close();}
