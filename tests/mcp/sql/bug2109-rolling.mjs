// Exercise the real historical and current clients against one forward-only database.
// Toggle the cutover flag to interleave writers. This models ordering, not a live two-session race.
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {tsImport} from 'tsx/esm/api';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const earlier=await tsImport('../../fixtures/bug2109-210301/items.ts',import.meta.url);
const current=await tsImport('../../../supabase/functions/_shared/adaptive/items.ts',import.meta.url);
const dir=new URL('../../../supabase/migrations/',import.meta.url);
let db;
const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [owner,other,subject,project,checkpoint,session,concept]=[1,2,3,4,5,6,7].map(uuid);
const [closed,open,rightOpen,leftOpen]=['[f(0),g(1)]','(f(0),g(1))','[f(0),g(1))','(f(0),g(1)]'].map(form=>'Is zero in '+form+'?');
const questions=[closed,open,rightOpen,leftOpen];
const probes=[...questions,'Find the determinant of [[62804,2],[17,26180]]','Find the determinant of [[24180,2],[17,50724]]'];
const canonical=async question=>(await q('select public.n239_item_identity($1) fp',[question]))[0].fp;
const signatures=()=>q(`select p.proname,pg_get_function_identity_arguments(p.oid) args,
 pg_get_function_result(p.oid) result,p.prosecdef,p.provolatile,p.proisstrict,p.proconfig,p.proacl
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname in ('n239_item_identity','save_progress','atlas_store_attempt') order by p.proname`);
const historical=async()=>({
 items:(await q('select * from public.items order by id')).map(row=>({identity_fingerprint:null,...row})),
 attempts:await q('select * from public.attempts order by id'),evidence:await q('select * from public.evidence order by id'),
 events:await q('select * from public.session_events order by id'),receipts:await q('select * from public.command_receipts order by operation_id'),
});
// The production service role calls the public commit RPC. An explicit
// operation ID distinguishes new observations from lost acknowledgement retries.
let sequence=200;
const commands=[];
async function commit(command){
 await db.exec('set role service_role');
 try{
  return (await q('select public.mcp_commit($1,$2,$3,$4,$5::jsonb) result',
   [owner,'save_progress','chatgpt','BUG2109 rollout',JSON.stringify([command])]))[0].result;
 }finally{await db.exec('reset role');}
}
function request(item,typed,identity,explicit=true){
 const event={kind:'attempt',text:'Work on '+item.slice(0,200),outcome:'demonstrated',...(typed?
  {attempt:{kind:'practice',item,stages:[{stage:'E',result:'ok',tags:[{concept:'compactness',facet:'use',role:'target'}]}]}}:
  {item,fp:earlier.pairFingerprint(item),item_identity:identity,concept:'compactness'})};
 return {op:'rpc',fn:'save_progress',args:{p_user_id:owner,p_project_id:project,p_session_id:session,
  p_payload:{events:[event]},...(explicit?{operation_id:uuid(++sequence)}:{})}};
}
async function setTyped(typed){
 await q('update public.settings set atlas_migrated_at=case when $2::boolean then now() else null end where user_id=$1',[owner,typed]);
}
async function save(item,typed,identity,command=request(item,typed,identity)){
 await setTyped(typed);
 const table=typed?'attempts':'evidence';
 const [{last}]=await q('select coalesce(max(id),0) last from public.'+table);
 commands.push({command,receipt:await commit(command)});
 const rows=await q(`select i.* from public.${table} a join public.items i on i.id=a.item_id
  where a.id>$1 and a.user_id=$2`,[last,owner]);
 assert.equal(rows.length,1,'each write records exactly one linked observation');
 assert.equal(rows[0].user_id,owner);
 return rows[0];
}
async function stage(client,version){
 const keys=[];
 for(const text of probes){
  const key=await canonical(text);
  assert.match(key,version);
  assert.equal(key,await client.fingerprint(text),'the actual stage JS and SQL agree for '+text);
  keys.push(key);
 }
 assert.equal(new Set(keys.slice(0,4)).size,4);
 assert.notEqual(keys[4],keys[5]);
}
async function reject(command,expected=/Item identity does not match/){
 const before=await historical();
 await assert.rejects(commit(command),expected);
 assert.deepEqual(await historical(),before,'refused request leaves no event, item, evidence or receipt');
}
async function verify(mode){
 db=new PGlite();
 commands.length=0;
 try{
 await db.exec("create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create schema extensions;create table auth.users(id uuid primary key)");
 await db.exec(oauthProviderSchemaSql);
 await db.exec("create function auth.uid() returns uuid language sql as $a$select nullif(current_setting('test.uid',true),'')::uuid$a$;create function extensions.gen_random_bytes(n int) returns bytea language sql as $b$select decode(repeat('00',n),'hex')$b$;grant usage on schema auth to authenticated,service_role;grant execute on function auth.uid() to authenticated");
 const migrations=(await readdir(dir)).filter(name=>name.endsWith('.sql')&&!name.includes('_storage')).sort();
 const install=async files=>{
  for(const file of files)await db.exec(await readFile(new URL(file,dir),'utf8'));
 };
 const first='20261223210301_n239_hardening.sql',typed='20261223210302_atlas_attempt_identity.sql';
 const upper='20261223210901_bug2109_item_identities.sql';
 const admission='20261223210902_bug2109_progress_admission.sql';
 for(const file of [first,typed,upper,admission])assert.ok(migrations.includes(file),file);
 await install(mode==='clean'?migrations:migrations.filter(name=>name<first));
 await q('insert into auth.users(id) values($1),($2)',[owner,other]);
 await q("insert into public.settings(user_id,connector_secret,flags) values($1,$2,'{\"recheck_v2\":true,\"items\":true}')",[owner,'a'.repeat(48)]);
 await q("insert into public.subjects(id,user_id,name,glyph,hue) values($1,$2,'Math','M','cyan')",[subject,owner]);
 await q("insert into public.projects(id,user_id,subject_id,slug,title,goal) values($1,$2,$3,'bug2109','Math','Proof')",[project,owner,subject]);
 await q("insert into public.concepts(id,user_id,subject_id,slug,name) values($1,$2,$3,'compactness','Compactness')",[concept,owner,subject]);
 await q("insert into public.checkpoints(id,user_id,project_id,code,position,title,objective,criterion,steps) values($1,$2,$3,'CP1',1,'Proof','Prove','Valid proof','[\"Proof\"]')",[checkpoint,owner,project]);
 await q("insert into public.sessions(id,user_id,project_id,number,goal,style,checkpoint_id) values($1,$2,$3,1,'Proof','socratic',$4)",[session,owner,project,checkpoint]);
 const initial=await signatures();
 assert.equal(initial.length,3);
 async function advance(files){
  const before=await historical();
  await install(files);
  assert.deepEqual(await historical(),before,'installing '+files.join(', ')+' preserves evidence and rows');
  assert.deepEqual(await signatures(),initial,'signatures, ACLs and security modes must survive each stage');
 }
 if(mode==='clean'){
  const earlierRow=await save(closed,false,await earlier.fingerprint(closed));
  const canonicalKey=await current.fingerprint(closed);
  assert.equal(earlierRow.fingerprint,canonicalKey,'fresh 210301 request cannot choose a v4 storage slot');
  assert.equal(earlierRow.identity_fingerprint,canonicalKey);
  assert.equal((await save(closed,true)).id,earlierRow.id);
  assert.equal((await save(closed,false,await current.progressFingerprint(closed))).id,earlierRow.id);
  console.log('PASS clean sorted install, genuine earlier client, typed writer and current progress');
  return;
 }
 const oldKey=await canonical(closed);
 assert.equal(await canonical(open),oldKey);
 const original=await save(closed,false,oldKey);
 assert.equal(original.fingerprint,oldKey);
 await advance(migrations.filter(name=>name>=first&&name<typed));
 await stage(earlier,/^v4-[a-f0-9]{36}$/);
 const prior=await save(rightOpen,false,await earlier.fingerprint(rightOpen));
 assert.notEqual(prior.id,original.id);
 assert.equal(prior.fingerprint,await earlier.fingerprint(rightOpen));
 console.log('PASS 210301 actual earlier client and SQL, original closed v3 and canonical v4 histories');
 await advance(migrations.filter(name=>name>=typed&&name<upper));
 assert.equal((await save(rightOpen,true)).id,prior.id);
 assert.equal((await save(closed,true)).id,original.id);
 const [foreign]=await q("insert into public.items(user_id,origin,text,fingerprint) values($1,'tutor_generated',$2,$3) returning *",[other,open,await earlier.fingerprint(open)]);
 const preserved=await historical();
 await advance(migrations.filter(name=>name>=upper&&name<admission));
 // A fresh earlier-client operation must actually be admitted, not merely
 // returned from a cached acknowledgement. Send the exact same bytes twice.
 await setTyped(false);
 const earlierKey=await earlier.fingerprint(closed);
 const fresh=request(closed,false,earlierKey);
 const wire=JSON.stringify(fresh);
 await reject(fresh,{code:'P0001',message:'Item identity does not match the posed question'});
 console.log('PASS preserved 210901-only refusal P0001 for the real 210301 client',earlierKey);
 const definitions=()=>q("select pg_get_functiondef(oid) source from pg_proc where proname in ('atlas_store_attempt','n239_item_identity') order by oid");
 const unchanged=await definitions();
 await advance(migrations.filter(name=>name>=admission));
 assert.deepEqual(await definitions(),unchanged,'210902 changes neither the typed writer nor the classifier');
 const helper='public.bug2109_matches_210301_payload(text,text,text)';
 for(const role of ['anon','authenticated','service_role']){
  const [{allowed}]=await q("select has_function_privilege($1,$2,'execute') allowed",[role,helper]);
  assert.equal(allowed,role==='service_role','trusted callers only');
 }
 assert.equal(JSON.stringify(fresh),wire);
 assert.equal((await save(closed,false,earlierKey,fresh)).id,original.id,'210902 same wire reuses the actual original question');
 const derived=request(rightOpen,false,await earlier.fingerprint(rightOpen),false);
 assert.equal((await save(rightOpen,false,undefined,derived)).id,prior.id);
 console.log('PASS 210902 same wire accepted, historical item IDs and grants preserved');
 await stage(current,/^v3-[a-f0-9]{36}$/);
 const beforeReplay=await historical();
 for(const {command,receipt} of commands)assert.deepEqual(await commit(command),receipt,'historical receipt survives deployment');
 assert.deepEqual(await historical(),beforeReplay,'replaying the original commands does not write again');
 assert.equal(await canonical(open),oldKey,'the new open canonical key is occupied by closed history');
 const ids=[];
 for(const text of questions){
  const key=await current.fingerprint(text);
  const a=await save(text,true);
  assert.equal(a.identity_fingerprint??await current.fingerprint(a.text),key,'typed write verifies canonical content');
  assert.equal((await save(text,false,await current.progressFingerprint(text))).id,a.id,'stable progress wire and typed writer agree');
  assert.equal((await save(text,false,key)).id,a.id,'current progress and typed writer agree');
  assert.equal((await save(text,false,await earlier.fingerprint(text))).id,a.id,'historical v4 wire and current typed writer agree');
  assert.equal((await save(text,true)).id,a.id,'interleaved reuse remains stable');
  ids.push(a.id);
  if(text===open){
   assert.notEqual(a.id,original.id);
   assert.equal(a.fingerprint,'v4-'+key.slice(3),'a genuine storage alternate is distinct from the current canonical identity');
   assert.equal(a.identity_fingerprint,key);
  }
 }
 assert.equal(new Set(ids).size,4,'each of the four nested endpoint combinations retains its own history');
 assert.equal(ids[0],original.id);
 assert.equal(ids[2],prior.id);
 assert.equal((await save(String.raw`Is zero in $\left[ f(0),\,g(1)\right]$?`,true)).id,original.id);
 await setTyped(false);
 // Real written-pair key, TeX, non-ASCII case expansion, a non-BMP letter,
 // and a distinction beyond the display cap.
 const mixed='İ ΟΣ ΟΣΑ ΟΣ.Σ 𝔘 '+String.fromCodePoint(0xa7ce,0x16ea0)+' Is zero in [f(13),g(17)] and [19,23]?';
 const suffix='x'.repeat(2001)+' Is zero in ';
 const texts=[mixed,'Is zero in [F(13),g(17)]?',String.raw`Is zero in $\left[f(17),\,g(23)\right]$?`,
  suffix+'[f(41),g(43)]?',suffix+'(f(41),g(43))?'];
 const linked=[];
 for(const text of texts){
  const key=await earlier.fingerprint(text);
  assert.match(key,/^v4-/);
  const old=await save(text,false,key);
  assert.equal(old.identity_fingerprint,await current.fingerprint(text));
  assert.equal((await save(text,false,await current.progressFingerprint(text))).id,old.id);
  linked.push(old.id);
 }
 assert.equal(new Set(linked).size,texts.length);
 const badPair=request(mixed,false,await earlier.fingerprint(mixed));
 const [pairEvent]=badPair.args.p_payload.events;
 assert.match(pairEvent.fp,/^v2-/);
 pairEvent.fp=earlier.pairFingerprint(mixed.replace('[19,23]','(19,23)'));
 assert.notEqual(pairEvent.fp,earlier.pairFingerprint(mixed));
 await reject(badPair);
 await reject(request(closed,false,await earlier.fingerprint(open)));
 await reject(request(closed,false,await earlier.fingerprint(closed.replace('f(','F('))));
 await reject(request(closed,false,null));
 await reject(request(closed,false,'v4-invalid'));
 await reject(request(texts[3],false,await earlier.fingerprint(texts[4])));
 const plain='No enclosing pair';
 await reject(request(plain,false,'v4-'+(await current.fingerprint(plain)).slice(3)));
 const rollback='Is zero in [f(83),g(89)]?';
 const invalidLater=request(rollback,false,await earlier.fingerprint(rollback));
 invalidLater.args.p_payload.events.push({kind:'bogus',text:'later failure'});
 await reject(invalidLater,/Invalid event kind/);
 const foreignCheckpoint=request(closed,false,earlierKey);
 foreignCheckpoint.args.p_payload.events[0].checkpoint='OTHER';
 await reject(foreignCheckpoint,/Unknown checkpoint/);
 const foreignSession=request(closed,false,earlierKey);
 foreignSession.args.p_session_id=uuid(890);
 await reject(foreignSession,/Session not found for project and owner/);
 const foreignProject=request(closed,false,earlierKey);
 foreignProject.args.p_project_id=uuid(891);
 await reject(foreignProject,/Project not found for owner/);
 await q("select set_config('test.uid',$1,false)",[other]);
 await assert.rejects(q('select public.save_progress($1,$2,$3,$4::jsonb)',
  [owner,project,session,JSON.stringify(fresh.args.p_payload)]),/Owner mismatch/);
 await q("select set_config('test.uid','',false)");
 console.log('PASS old/current coupled keys, exact full prompts, mismatch rejection, ownership and later-event rollback');
 assert.deepEqual(await q('select * from public.items where user_id=$1',[other]),[{identity_fingerprint:null,...foreign}]);
 for(const table of ['attempts','evidence','session_events']){
  const rows=table==='session_events'?preserved.events:preserved[table];
  for(const row of rows)assert.deepEqual((await q('select * from public.'+table+' where id=$1',[row.id]))[0],row);
 }
 console.log('PASS forward stages, four typed/progress IDs, v4 alternate, owner isolation, unmodified prior links');
 }finally{await db.close();}
}
await verify('retained');
await verify('clean');
