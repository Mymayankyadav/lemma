// Full migrated database: mathematical identity and cited-book Undo in issue #2103.
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {tsImport} from 'tsx/esm/api';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const {fingerprint,pairFingerprint}=await tsImport('../../../supabase/functions/_shared/adaptive/items.ts',import.meta.url);
const db=new PGlite(),q=async(sql,args=[])=>(await db.query(sql,args)).rows;
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [owner,other,subject,project,checkpoint,session,concept]=[1,2,3,4,5,6,7].map(uuid);
const failures=[];
async function check(name,run){
 try{await run();console.log('PASS '+name);}
 catch(error){failures.push(name+': '+error.message);console.error('FAIL '+name+': '+error.message);if(error.where)console.error(error.where);}
}
try{
 await db.exec("create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create schema extensions;create table auth.users(id uuid primary key)");
 await db.exec(oauthProviderSchemaSql);
 await db.exec("create function auth.uid() returns uuid language sql as $a$select nullif(current_setting('test.uid',true),'')::uuid$a$;create function extensions.gen_random_bytes(n int) returns bytea language sql as $b$select decode(repeat('00',n),'hex')$b$;grant usage on schema auth to authenticated,service_role;grant execute on function auth.uid() to authenticated");
 const dir=new URL('../../../supabase/migrations/',import.meta.url);
 for(const file of (await readdir(dir)).filter(name=>name.endsWith('.sql')&&!name.includes('_storage')).sort()){
  try{await db.exec(await readFile(new URL(file,dir),'utf8'));}catch(error){throw new Error(file+': '+error.message);}
 }
 await q('insert into auth.users(id) values($1),($2)',[owner,other]);
 await q("insert into public.settings(user_id,connector_secret,atlas_migrated_at) values($1,$2,now())",[owner,'a'.repeat(48)]);
 await q("insert into public.subjects(id,user_id,name,glyph,hue) values($1,$2,'Math','M','cyan')",[subject,owner]);
 await q("insert into public.projects(id,user_id,subject_id,slug,title,goal) values($1,$2,$3,'bug2103','Math','Proof')",[project,owner,subject]);
 await q("insert into public.concepts(id,user_id,subject_id,slug,name) values($1,$2,$3,'compactness','Compactness')",[concept,owner,subject]);
 await q("insert into public.checkpoints(id,user_id,project_id,code,position,title,objective,criterion,steps) values($1,$2,$3,'CP1',1,'Proof','Prove','Valid proof','[\"Proof\"]')",[checkpoint,owner,project]);
 await q("insert into public.sessions(id,user_id,project_id,number,goal,style,checkpoint_id) values($1,$2,$3,1,'Proof','socratic',$4)",[session,owner,project,checkpoint]);
 const save=async(item,typed=true)=>{
  const event={kind:'attempt',text:'Work on '+item,outcome:'demonstrated',...(typed?{attempt:{kind:'practice',item,
   stages:[{stage:'E',result:'ok',tags:[{concept:'compactness',facet:'use',role:'target'}]}]}}:{item,concept:'compactness'})};
  await db.exec('set role service_role');
  try{await q('select public.save_progress($1,$2,$3,$4::jsonb)',[owner,project,session,JSON.stringify({events:[event]})]);}
  finally{await db.exec('reset role');}
  return (await q('select a.item_id,i.text,i.fingerprint from public.attempts a join public.items i on i.id=a.item_id where a.user_id=$1 order by a.id desc limit 1',[owner]))[0];
 };
 await check('BUG2103 historical v3 nested slots cannot join closed and open histories in either writer',async()=>{
  const closed='Is zero in [f(0),g(1)]?',open='Is zero in (f(0),g(1))?';
  const historical='v3-b5410b044cf68f36a1844953937b400f0ff2';
  const [legacy]=await q("insert into public.items(user_id,origin,text,fingerprint) values($1,'tutor_generated',$2,$3) returning *",[owner,closed,historical]);
  assert.notEqual((await save(open)).item_id,legacy.id,'typed Atlas cannot upsert through an occupied historical strong slot');
  assert.equal((await save(closed)).item_id,legacy.id,'the exact historical closed interval keeps its item ID');
  const typedHistory=await q('select * from public.attempts where user_id=$1 order by id',[owner]);
  await q("update public.settings set atlas_migrated_at=null,flags='{\"recheck_v2\":true,\"items\":true}' where user_id=$1",[owner]);
  try{
   for(const item of [open,closed])for(const item_identity of [historical,await fingerprint(item)]){
    await q('select public.save_progress($1,$2,$3,$4::jsonb)',[owner,project,session,JSON.stringify({events:[{
     kind:'attempt',text:'Work on '+item,outcome:'demonstrated',item,fp:pairFingerprint(item),item_identity,concept:'compactness',
    }]})]);
    const [{item_id}]=await q('select item_id from public.evidence where user_id=$1 order by id desc limit 1',[owner]);
    if(item===closed)assert.equal(item_id,legacy.id,'both wire versions retain the matching historical row');
    else assert.notEqual(item_id,legacy.id,'both wire versions keep open evidence off the historical closed row');
   }
  }finally{await q('update public.settings set atlas_migrated_at=now() where user_id=$1',[owner]);}
  const [current]=await q('select * from public.items where id=$1',[legacy.id]);
  // The existing pre-cutover upsert stamps the two matching writes; its item
  // contents, prior calibration, and already-recorded attempts stay unchanged.
  assert.deepEqual(current,{...legacy,updated_at:current.updated_at,updated_source:'app',version:legacy.version+2});
  assert.ok(current.updated_at>=legacy.updated_at);
  assert.deepEqual(await q('select * from public.attempts where user_id=$1 order by id',[owner]),typedHistory);
 });
 await check('BUG2103 typed Atlas preserves case and reuses only a matching legacy item',async()=>{
  const [legacy]=await q("insert into public.items(user_id,origin,text,fingerprint) values($1,'tutor_generated','Define A',md5(lower('Define A'))) returning *",[owner]);
  const upper=await save('Define A'),lower=await save('Define a');
  assert.equal(upper.item_id,legacy.id,'the matching legacy item retains its history');
  assert.notEqual(upper.item_id,lower.item_id,'Define A and Define a have separate items after cutover');
  assert.equal(lower.text,'Define a');
  assert.equal((await save('Define a',false)).item_id,lower.item_id,'legacy-shaped Atlas events reuse the same exact item');
  assert.equal((await save('Define  A')).item_id,upper.item_id,'layout normalization preserves the original mathematical identity');
  assert.deepEqual((await q('select * from public.items where id=$1',[legacy.id]))[0],legacy,'legacy history is not rewritten');
 });
 await check('BUG2103 nested intervals have distinct SQL/JavaScript keys and typed Atlas histories',async()=>{
  const forms=['[f(0),g(1)]','(f(0),g(1))','[f(0),g(1))','(f(0),g(1)]'];
  const keys=[],items=[];
  for(const form of forms){
   const prompt='Is zero in '+form+'?';
   const [{fp}]=await q('select public.n239_item_identity($1) fp',[prompt]);
   assert.equal(fp,await fingerprint(prompt),'SQL/JavaScript parity for '+form);
   keys.push(fp);items.push((await save(prompt)).item_id);
  }
  assert.equal(new Set(keys).size,4,'all four nested interval boundaries remain significant');
  assert.equal(new Set(items).size,4,'attempts attach to four distinct mathematical items');
  const layout=String.raw`Is zero in $\left[ f(0),\,g(1)\right]$?`;
  assert.equal((await save(layout)).item_id,items[0],'TeX layout keeps the same closed interval');
  for(const prompt of ['Use the vector [f(0),g(1)].','Use the vector (f(0),g(1)).',
   'Is zero in [max(0,1),min(2,3)]?','Is zero in (max(0,1),min(2,3)]?']){
   assert.equal((await q('select public.n239_item_identity($1) fp',[prompt]))[0].fp,await fingerprint(prompt));
  }
 });
 await check('BUG2103 Atlas item reuse remains owner scoped and rejects foreign item IDs',async()=>{
  const [foreign]=await q("insert into public.items(user_id,origin,text,fingerprint) values($1,'tutor_generated','Owner isolation',public.n239_item_identity('Owner isolation')) returning *",[other]);
  assert.notEqual((await save('Owner isolation')).item_id,foreign.id);
  const before=await q('select count(*)::int n from public.attempts');
  await assert.rejects(save(foreign.id),/Unknown item/);
  assert.deepEqual(await q('select count(*)::int n from public.attempts'),before);
  assert.deepEqual((await q('select * from public.items where id=$1',[foreign.id]))[0],foreign);
 });
 await check('BUG2103 a cited-book receipt restores its original citation before the source parent',async()=>{
  const [source]=await q("insert into public.sources(user_id,project_id,title,short,filename,status) values($1,$2,'Proof','proof','proof.pdf','ready') returning id",[owner,project]);
  await q('update public.checkpoints set source_id=$2 where id=$1',[checkpoint,source.id]);
  const citations=await q('select * from public.checkpoint_sources where source_id=$1',[source.id]);
  await db.exec('set role service_role');
  try{
   const [{r:preview}]=await q("select public.n239_mcp_delete_scope($1,'sources',$2::jsonb,false) r",[owner,JSON.stringify({id:source.id})]);
   const [{r:receipt}]=await q("select public.mcp_commit($1,'delete','chatgpt','BUG2103 cited book',$2::jsonb) r",
    [owner,JSON.stringify([{op:'delete',table:'sources',where:{id:source.id},expectedScope:preview.token}])]);
   const [elsewhere]=await q("insert into public.projects(user_id,slug,title,goal) values($1,'elsewhere','Elsewhere','Proof') returning id",[owner]);
   await q('begin');
   try{
    await q('select public.undo_action($1,$2,false)',[owner,receipt.action]);
    await q('update public.sources set project_id=$2 where id=$1',[source.id,elsewhere.id]);
    await assert.rejects(q('set constraints bug2103_checkpoint_source_project_complete immediate'),/same project and owner/);
   }finally{await q('rollback');}
   assert.equal((await q('select count(*)::int n from public.sources where id=$1',[source.id]))[0].n,0);
   assert.equal((await q('select undone_by from public.actions where no=$1',[receipt.action]))[0].undone_by,null);
   await q('select public.undo_action($1,$2,false)',[owner,receipt.action]);
   assert.deepEqual(await q('select * from public.checkpoint_sources where source_id=$1',[source.id]),citations);
   const [foreignProjectSource]=await q("insert into public.sources(user_id,project_id,title,short,status) values($1,$2,'Elsewhere','elsewhere','ready') returning id",[owner,elsewhere.id]);
   await q('begin');
   try{
    await q("select set_config('test.uid',$1,true),set_config('lemma.tool','undo',true)",[owner]);
    await db.exec('set local role authenticated');
    await assert.rejects(q('insert into public.checkpoint_sources(user_id,checkpoint_id,source_id) values($1,$2,$3)',[owner,checkpoint,foreignProjectSource.id]),/same project and owner/);
   }finally{await q('rollback');}
  }finally{await db.exec('reset role');}
 });
 assert.deepEqual(failures,[],'BUG2103 migrated regressions');
}finally{await db.close();}
