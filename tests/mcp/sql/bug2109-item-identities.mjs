// BUG2109: all six reviewer notes, real SQL item/evidence writes, and safe old-key reuse.
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {tsImport} from 'tsx/esm/api';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const {fingerprint,pairFingerprint,legacyFingerprint}=await tsImport('../../../supabase/functions/_shared/adaptive/items.ts',import.meta.url);
const cases=JSON.parse(await readFile(new URL('../../fixtures/bug2109-item-identities.json',import.meta.url),'utf8'));
const originalCases=JSON.parse(await readFile(new URL('../../fixtures/bug1812-item-fingerprints.json',import.meta.url),'utf8'));
const migration='20261223210901_bug2109_item_identities.sql';
const dir=new URL('../../../supabase/migrations/',import.meta.url);
const db=new PGlite();
const q=async(sql,args=[])=>(await db.query(sql,args)).rows;
const U=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [owner,otherOwner,subject,project,session]=[210900,210901,210902,210903,210904].map(U);
const save=events=>q('select public.save_progress($1,$2,$3,$4::jsonb)',[owner,project,session,JSON.stringify({events})]);
const attempt=(item,fp,item_identity)=>({kind:'attempt',text:'Answered',outcome:'demonstrated',item,fp,...(item_identity===undefined?{}:{item_identity})});
const history=async()=>({items:(await q('select * from public.items order by id')).map(row=>({identity_fingerprint:null,...row})),evidence:await q('select * from public.evidence order by id')});
const contracts=()=>q(`select p.proname,pg_get_function_identity_arguments(p.oid) args,
 pg_get_function_result(p.oid) result,p.prosecdef,p.provolatile,p.proisstrict,p.proconfig,p.proacl
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname in ('n239_item_identity','save_progress') order by p.proname`);
try{
 await db.exec('create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema extensions; create table auth.users(id uuid primary key)');
 await db.exec(oauthProviderSchemaSql);
 await db.exec("create function auth.uid() returns uuid language sql as $a$ select nullif(current_setting('test.uid',true),'')::uuid $a$");
 await db.exec("create function extensions.gen_random_bytes(n int) returns bytea language sql as $b$select decode(repeat('00',n),'hex')$b$;grant usage on schema auth to authenticated,service_role;grant execute on function auth.uid() to authenticated");
 const migrations=(await readdir(dir)).filter(name=>name.endsWith('.sql')&&!name.includes('_storage')).sort();
 for(const name of migrations.filter(name=>name!==migration)){
  try{await db.exec(await readFile(new URL(name,dir),'utf8'));}catch(error){throw Error(name+': '+error.message);}
 }
 await q('insert into auth.users(id) values($1),($2)',[owner,otherOwner]);
 await q("insert into public.settings(user_id,connector_secret,flags) values($1,$2,'{\"recheck_v2\":true,\"items\":true}')",[owner,'a'.repeat(48)]);
 await q("insert into public.subjects(id,user_id,name,glyph,hue) values($1,$2,'Math','M','cyan')",[subject,owner]);
 await q("insert into public.projects(id,user_id,subject_id,slug,title,goal) values($1,$2,$3,'algebra','Algebra','Study')",[project,owner,subject]);
 await q("insert into public.sessions(id,user_id,project_id,number,goal,style) values($1,$2,$3,1,'Study','socratic')",[session,owner,project]);

 // Seed actual pre-hardening strong identities, including the closed-point row
 // whose old key equals the corrected open-point identity. Historical observations stay linked.
 const previous=new Map();
 for(const prompt of new Set(cases.flatMap(test=>test.groups.flat()))){
  previous.set(prompt,(await q('select public.n239_item_identity($1) fp',[prompt]))[0].fp);
 }
 for(const {groups} of cases){
  const prompt=groups[0][0];
  await save([attempt(prompt,pairFingerprint(prompt),previous.get(prompt))]);
 }
 const legacyPrompt='Verify the pre-hardening legacy item slot.';
 await save([attempt(legacyPrompt,legacyFingerprint(legacyPrompt))]);
 const [{id:legacyId}]=await q('select id from public.items where user_id=$1 and fingerprint=$2',[owner,legacyFingerprint(legacyPrompt)]);
 const [foreignItem]=await q("insert into public.items(user_id,origin,text,fingerprint) values($1,'tutor_generated',$2,$3) returning *",[
  otherOwner,cases[0].groups[0][0],previous.get(cases[0].groups[0][0]),
 ]);
 const oldHistory=await history();
 const oldContracts=await contracts();
 const oldCanonical=new Map(await Promise.all(oldHistory.items.filter(row=>row.user_id===owner).map(async row=>[row.id,await fingerprint(row.text)])));
 if(process.env.BUG2109_BASELINE!=='1') await db.exec(await readFile(new URL(migration,dir),'utf8'));
 assert.deepEqual(await history(),oldHistory,'migration installation preserves complete item/evidence history');
 assert.deepEqual(await contracts(),oldContracts,'replacement signatures, security mode, search path and ACLs remain compatible');

 const failures=[];
 for(const {name,note,groups} of cases){
  const keys=[];
  for(const group of groups){
   const identities=[];
   for(const prompt of group) identities.push((await q('select public.n239_item_identity($1) fp',[prompt]))[0].fp);
   if(new Set(identities).size!==1) failures.push(`note ${note}: ${name}: equivalent spellings split`);
   keys.push(identities[0]);
  }
  if(new Set(keys).size!==groups.length) failures.push(`note ${note}: ${name}: different questions merge`);
 }
 assert.deepEqual(failures,[],'all six notes must be fixed in PostgreSQL');

 const prompts=new Set([...originalCases,...cases].flatMap(test=>test.groups.flat()));
 for(const prompt of prompts){
  const [{fp}]=await q('select public.n239_item_identity($1) fp',[prompt]);
  assert.equal(fp,await fingerprint(prompt),'TypeScript/PostgreSQL parity: '+prompt);
 }
 for(const {name,groups} of cases){
  const ids=[];
  for(const [groupIndex,group] of groups.entries()){
   const groupIds=[];
   for(const prompt of group){
    const current=await fingerprint(prompt);
    const writers=[attempt(prompt,legacyFingerprint(prompt)),attempt(prompt,pairFingerprint(prompt)),
     attempt(prompt,pairFingerprint(prompt),previous.get(prompt)),attempt(prompt,pairFingerprint(prompt),current)];
    await save(writers);
    const evidence=await q(`select e.item_id,e.ctx->>'fp' recorded,i.fingerprint,i.user_id,i.text
     from public.evidence e join public.items i on i.id=e.item_id
     where e.user_id=$1 order by e.session_event_id desc limit 4`,[owner]);
    assert.equal(evidence.length,4,name+' writes every connector version');
    for(const row of evidence){
     assert.equal(row.user_id,owner,name+' uses the current owner');
     assert.equal(row.recorded,row.fingerprint,name+' records the stored key');
     assert.equal(await fingerprint(row.text),current,name+' never reuses a differently posed question');
     groupIds.push(row.item_id);
    }
   }
   assert.equal(new Set(groupIds).size,1,name+' keeps equivalent prompts in one item across all four writers');
   if(groupIndex===0) assert.equal(oldCanonical.get(groupIds[0]),await fingerprint(group[0]),name+' reuses a canonically matching pre-hardening item');
   ids.push(groupIds[0]);
  }
  assert.equal(new Set(ids).size,groups.length,name+' separates different interval answers');
 }
 assert.deepEqual(await q('select * from public.items where user_id=$1',[otherOwner]),[{identity_fingerprint:null,...foreignItem}],'other owners are untouched');
 for(const row of oldHistory.evidence){
  assert.deepEqual((await q('select * from public.evidence where id=$1',[row.id]))[0],row,'historical evidence is immutable');
 }

 // Opening an old conflated row must not hijack its newly distinguished sibling.
 const collisionClosed='Is the point 0 in [0,1]?';
 const collisionOpen='Is the point 0 in (0,1)?';
 const [closedRow]=(await q('select i.* from public.items i where i.user_id=$1',[owner])).filter(row=>row.text===collisionClosed);
 assert.ok(closedRow);
 await save([attempt(collisionOpen,pairFingerprint(collisionOpen),await fingerprint(collisionOpen))]);
 const [openRow]=await q('select i.* from public.evidence e join public.items i on i.id=e.item_id where e.user_id=$1 order by e.session_event_id desc limit 1',[owner]);
 assert.notEqual(openRow.id,closedRow.id,'an occupied old digest cannot alias the open interval');
 assert.equal(openRow.fingerprint,'v4-'+(await fingerprint(collisionOpen)).slice(3),'a conflated v3 slot has a deterministic separate storage key');


 // A genuine old legacy slot remains reusable by every writer after installation.
 await save([attempt(legacyPrompt,legacyFingerprint(legacyPrompt)),attempt(legacyPrompt,pairFingerprint(legacyPrompt)),
  attempt(legacyPrompt,pairFingerprint(legacyPrompt),await fingerprint(legacyPrompt))]);
 assert.deepEqual((await q('select item_id from public.evidence where user_id=$1 order by session_event_id desc limit 3',[owner])).map(row=>row.item_id),[legacyId,legacyId,legacyId]);

 // Direct RPC ingress accepts more text than the narrow MCP tool. Identity must
 // cover the suffix beyond the display cap, and the third observation must work.
 const longIds=[];
 for(const prompt of ['a'.repeat(2000)+'x','a'.repeat(2000)+'y']){
  const digest=await fingerprint(prompt),ids=[];
  for(let observation=0;observation<3;observation++){
   await save([{...attempt(prompt,pairFingerprint(prompt),digest),text:'Long observation '+observation}]);
   const [stored]=await q(`select i.id,i.text,i.identity_fingerprint,e.ctx->>'fp' recorded,i.fingerprint
    from public.evidence e join public.items i on i.id=e.item_id where e.user_id=$1 order by e.session_event_id desc limit 1`,[owner]);
   assert.equal(stored.text.length,2000,'display text keeps its existing cap');
   assert.equal(stored.identity_fingerprint,digest,'the complete prompt identity is retained');
   assert.equal(stored.recorded,stored.fingerprint,'the long observation records its actual storage key');
   ids.push(stored.id);
  }
  assert.equal(new Set(ids).size,1,'all three long observations reuse one item');
  longIds.push(ids[0]);
 }
 assert.notEqual(longIds[0],longIds[1],'differences after the display cap remain distinct');

 const beforeInvalid=await history();
 const beforeEvents=await q('select * from public.session_events order by id');
 await assert.rejects(save([attempt(collisionOpen,pairFingerprint(collisionOpen),'v3-'+'0'.repeat(36))]),/Item identity does not match/);
 await assert.rejects(save([attempt('Is zero in [0,2109]?',pairFingerprint('Is zero in [0,2109]?')), {kind:'bogus',text:'invalid'}]),/Invalid event kind/);
 assert.deepEqual(await history(),beforeInvalid,'a bad digest or later rejected event rolls back item/evidence writes');
 assert.deepEqual(await q('select * from public.session_events order by id'),beforeEvents,'rollback includes session events');
 for(const fn of ['bug2109_previous_item_identity','bug2109_item_words','bug2109_item_identity']){
  const [acl]=await q("select has_function_privilege('anon',$1,'execute') anon,has_function_privilege('authenticated',$1,'execute') authenticated,has_function_privilege('service_role',$1,'execute') service",['public.'+fn+'(text)']);
  assert.deepEqual(acl,{anon:false,authenticated:false,service:true},fn+' stays private to trusted execution');
 }
 await q("select set_config('test.uid',$1,false)",[otherOwner]);
 await assert.rejects(save([attempt(collisionClosed,pairFingerprint(collisionClosed))]),/Owner mismatch/);
 console.log(`PASS BUG2109: ${cases.length} cases / six notes; ${prompts.size} JS/SQL identities; four writer versions; immutable migration history; owner isolation; rollback and ACLs`);
}finally{await db.close();}
