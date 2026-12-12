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
const snapshot=async(table,id)=>(await one(
  "select to_jsonb(e)-array['version','updated_at','updated_source'] r from public."+table+" e where id=$1",
  [id]))?.r;
const fact=id=>snapshot('evidence',id);
// The MCP Undo command invokes this RPC in mcp_commit; Redo undoes its inverse.
const reverse=(owner,action)=>service(async()=>(await one(
  "select public.mcp_commit($1,'undo','other','Undo with evidence',$2::jsonb) r",
  [owner,JSON.stringify([{op:'rpc',fn:'undo_action',args:{p_no:action,p_force:false}}])])).r);
const actionLink=async action=>(await one('select undone_by from public.actions where no=$1',[action])).undone_by;

async function sessionCycle(fixture,attemptId,foreignOwner){
  const {owner,session,event,evidence,instruction}=fixture;
  const originalSession=await snapshot('sessions',session);
  const originalEvent=await snapshot('session_events',event);
  const originalEvidence=evidence?await fact(evidence):undefined;
  const originalAttempt=attemptId?await snapshot('attempts',attemptId):undefined;
  const originalInstruction=instruction?await snapshot('instruction_events',instruction):undefined;
  assert.ok(originalSession&&originalEvent);
  const detached=async()=>{
    assert.equal(await snapshot('sessions',session),undefined,'session deleted');
    assert.equal(await snapshot('session_events',event),undefined,'event cascaded');
    if(evidence)assert.deepEqual(await fact(evidence),{...originalEvidence,session_id:null,session_event_id:null});
    // Atlas keeps the event identity without an event FK, but clears the session FK.
    if(attemptId)assert.deepEqual(await snapshot('attempts',attemptId),{...originalAttempt,session_id:null});
    if(instruction)assert.deepEqual(await snapshot('instruction_events',instruction),{...originalInstruction,session_id:null});
  };
  const deletion=await remove(owner,'sessions',session);
  assert.ok(deletion.action,'delete is journalled');
  await detached();
  if(foreignOwner)await assert.rejects(reverse(foreignOwner,deletion.action),/not yours/i);
  const undone=await reverse(owner,deletion.action);
  assert.ok(undone.action,'Undo is journalled');
  assert.equal(String(await actionLink(deletion.action)),String(undone.action));
  assert.deepEqual(await snapshot('sessions',session),originalSession,'Undo restores exact session');
  assert.deepEqual(await snapshot('session_events',event),originalEvent,'Undo restores exact event');
  if(evidence)assert.deepEqual(await fact(evidence),originalEvidence,'Undo restores both evidence links, not its content');
  if(attemptId)assert.deepEqual(await snapshot('attempts',attemptId),originalAttempt,'Undo restores exact Atlas attempt');
  if(instruction)assert.deepEqual(await snapshot('instruction_events',instruction),originalInstruction,'Undo reattaches the instruction');
  // A caller can set lemma.tool, but cannot fabricate the in-flight journal link.
  await q("select set_config('lemma.tool','undo',false)");
  try{
    if(evidence){
      await assert.rejects(q('update public.evidence set session_id=null where id=$1',[evidence]),/append-only|frozen/);
      await assert.rejects(q("update public.evidence set outcome='fail' where id=$1",[evidence]),/append-only|frozen/);
    }
    if(attemptId){
      await assert.rejects(q('update public.attempts set session_id=null where id=$1',[attemptId]),/append-only/);
      await assert.rejects(q("update public.attempts set legacy_outcome='fail' where id=$1",[attemptId]),/append-only/);
    }
  }finally{await q("select set_config('lemma.tool','',false)");}
  const redo=await reverse(owner,undone.action);
  assert.ok(redo.action,'Redo is journalled');
  assert.equal(await actionLink(deletion.action),null);
  assert.equal(String(await actionLink(undone.action)),String(redo.action));
  await detached();
}

async function seed(secret,withEvidence=true){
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
  const evidence=withEvidence?(await one("insert into public.evidence(user_id,session_id,session_event_id,project_id,checkpoint_id,concept_id,item_id,level,outcome,kind,origin,ctx) values($1,$2,$3,$4,$5,$6,$7,'use','pass','attempt','tutor','{\"fixture\":true}') returning id",[owner,session,event,project,checkpoint,concept,item])).id:undefined;
  return {owner,project,checkpoint,concept,item,session,sibling,event,evidence};
}

async function cutover(owner){
  await service(()=>q('select public.atlas_v2_migrate($1::jsonb)',[JSON.stringify({owner,dry_run:false})]));
  await q('update public.settings set atlas_migrated_at=now() where user_id=$1',[owner]);
}

async function preserveProjectCascade(atlas){
  const {owner,project,checkpoint,session,event,evidence}=await seed(atlas?'d':'c');
  const prior=await preview(owner,'projects',project);
  const retained=(await one(
    "insert into public.evidence(user_id,session_id,level,outcome,kind,origin) values($1,$2,'use','pass','attempt','tutor') returning id",
    [owner,session])).id;
  if(atlas)await cutover(owner);
  const rows=[['projects',project],['checkpoints',checkpoint],['sessions',session],
    ['session_events',event],['evidence',evidence],['evidence',retained]];
  if(atlas){
    const attempts=await q('select id from public.attempts where user_id=$1 order by id',[owner]);
    assert.equal(attempts.length,2);
    for(const {id} of attempts)rows.push(['attempts',id]);
  }
  const state=()=>Promise.all(rows.map(([table,id])=>snapshot(table,id)));
  const before=await state();
  assert.ok(before.every(Boolean));
  const refusal=/Project deletion would detach legacy evidence and cannot be undone/;
  await assert.rejects(preview(owner,'projects',project),refusal,'refuse before issuing a confirmation token');
  // Even a real token from before the extra observation must be refused under lock.
  await assert.rejects(service(()=>q("select public.mcp_commit($1,'delete','other','Confirm',$2::jsonb)",
    [owner,JSON.stringify([{op:'delete',table:'projects',where:{id:project},expectedScope:prior.token}])])),refusal);
  assert.deepEqual(await state(),before,'the blocked project cascade preserves the complete snapshot');
}

async function projectCycle(atlas){
  const {owner,project,checkpoint,session,sibling,event,evidence}=await seed(atlas?'f':'e');
  const rows=[['projects',project],['checkpoints',checkpoint],['sessions',session],
    ['sessions',sibling],['session_events',event],['evidence',evidence]];
  if(atlas){
    await cutover(owner);
    const {id}=await one('select id from public.attempts where user_id=$1 and source_evidence_id=$2',[owner,evidence]);
    rows.push(['attempts',id]);
    const tags=await q('select id from public.attempt_tags where user_id=$1 and attempt_id=$2',[owner,id]);
    assert.ok(tags.length,'Atlas created tags for the observation');
    for(const tag of tags)rows.push(['attempt_tags',tag.id]);
  }
  const state=()=>Promise.all(rows.map(([table,id])=>snapshot(table,id)));
  const before=await state(),gone=rows.map(()=>undefined);
  assert.ok(before.every(Boolean));
  const originalFact=(await one('select to_jsonb(e) r from public.evidence e where id=$1',[evidence])).r;
  const deletion=await remove(owner,'projects',project);
  assert.deepEqual(await state(),gone);
  if(atlas){
    // The old snapshot and a caller-selected tool do not identify the active inverse action.
    await q("select set_config('lemma.tool','undo',false)");
    try{
      await assert.rejects(q('insert into public.evidence overriding system value select * from jsonb_populate_record(null::public.evidence,$1)',[originalFact]),/frozen/);
    }finally{await q("select set_config('lemma.tool','',false)");}
  }
  const restored=async action=>{
    // Restoring the session event fires the normal project activity trigger in the Undo transaction.
    const {activity}=await one('select to_jsonb(created_at) activity from public.actions where no=$1',[action]);
    assert.deepEqual(await state(),[{...before[0],last_activity_at:activity},...before.slice(1)],
      'Undo restores every parent, observation and tag, and records the project activity');
  };
  const undone=await reverse(owner,deletion.action);
  await restored(undone.action);
  if(atlas){
    await q("select set_config('lemma.tool','undo',false)");
    try{
      await assert.rejects(q('delete from public.evidence where id=$1',[evidence]),/frozen/);
      await assert.rejects(q("insert into public.evidence(user_id,project_id,level,outcome,origin) values($1,$2,'use','fail','tutor')",[owner,project]),/frozen/);
    }finally{await q("select set_config('lemma.tool','',false)");}
  }
  const redo=await reverse(owner,undone.action);
  assert.deepEqual(await state(),gone,'Redo deletes the restored project and its children');
  await restored((await reverse(owner,redo.action)).action);
}

async function instructionProjectCycle(atlas){
  const {owner,project,checkpoint,session,sibling,event,concept}=await seed(atlas?'5':'6',false);
  if(atlas)await cutover(owner);
  const instruction=(await one("insert into public.instruction_events(user_id,session_id,concept_id) values($1,$2,$3) returning id",[owner,session,concept])).id;
  assert.equal((await q('select id from public.evidence where user_id=$1',[owner])).length,0);
  assert.equal((await q('select id from public.attempts where user_id=$1',[owner])).length,0);
  const rows=[['projects',project],['checkpoints',checkpoint],['sessions',session],
    ['sessions',sibling],['session_events',event]];
  const state=()=>Promise.all(rows.map(([table,id])=>snapshot(table,id)));
  const before=await state(),originalInstruction=await snapshot('instruction_events',instruction);
  assert.ok(before.every(Boolean)&&originalInstruction);
  const deleted=async()=>{
    assert.deepEqual(await state(),rows.map(()=>undefined));
    assert.deepEqual(await snapshot('instruction_events',instruction),{...originalInstruction,session_id:null});
  };
  const restored=async action=>{
    const {activity}=await one('select to_jsonb(created_at) activity from public.actions where no=$1',[action]);
    assert.deepEqual(await state(),[{...before[0],last_activity_at:activity},...before.slice(1)]);
    assert.deepEqual(await snapshot('instruction_events',instruction),originalInstruction,
      'project Undo restores its session before the surviving instruction link');
  };
  const deletion=await remove(owner,'projects',project);
  await deleted();
  const undone=await reverse(owner,deletion.action);
  await restored(undone.action);
  const redo=await reverse(owner,undone.action);
  await deleted();
  await restored((await reverse(owner,redo.action)).action);
}

async function supersessionCycle(atlas){
  const {owner,project,session,evidence}=await seed(atlas?'7':'9');
  const retained=(await one("insert into public.evidence(user_id,superseded_by,level,outcome,origin) values($1,$2,'use','pass','tutor') returning id",[owner,evidence])).id;
  if(atlas)await cutover(owner);
  const before=await fact(retained),original=await fact(evidence);
  const scope=await preview(owner,'projects',project);
  assert.equal(scope.counts.evidence,1);
  assert.equal(scope.unlinked.evidence,1,'a surviving supersession marker is not a detached learning link');
  assert.match(scope.token,/^[0-9a-f]{64}$/);
  const deleted=async()=>{
    assert.equal(await snapshot('projects',project),undefined);
    assert.equal(await snapshot('sessions',session),undefined);
    assert.equal(await fact(evidence),undefined);
    assert.deepEqual(await fact(retained),{...before,superseded_by:null});
  };
  const restored=async()=>{
    assert.ok(await snapshot('projects',project));
    assert.ok(await snapshot('sessions',session));
    assert.deepEqual(await fact(evidence),original);
    assert.deepEqual(await fact(retained),before,'Undo restores the exact surviving supersession marker');
  };
  const deletion=await remove(owner,'projects',project);
  await deleted();
  if(atlas){
    await q("select set_config('lemma.tool','undo',false)");
    try{
      await assert.rejects(q('update public.evidence set superseded_by=$1 where id=$2',[evidence,retained]),/frozen/,
        'a caller-selected Undo tool cannot reattach a frozen marker');
    }finally{await q("select set_config('lemma.tool','',false)");}
  }
  const undone=await reverse(owner,deletion.action);
  await restored();
  if(atlas){
    await q("select set_config('lemma.tool','undo',false)");
    try{
      await assert.rejects(q('update public.evidence set superseded_by=null where id=$1',[retained]),/frozen/);
      await assert.rejects(q("update public.evidence set outcome='fail' where id=$1",[retained]),/append-only|frozen/);
    }finally{await q("select set_config('lemma.tool','',false)");}
  }
  const redo=await reverse(owner,undone.action);
  await deleted();
  const repeated=await reverse(owner,redo.action);
  await restored();
  assert.equal(String(await actionLink(redo.action)),String(repeated.action));
}

async function projectRedoPreservesLaterEvidence(){
  const {owner,project,session,evidence}=await seed('8');
  const deletion=await remove(owner,'projects',project);
  const undone=await reverse(owner,deletion.action);
  const retained=(await one("insert into public.evidence(user_id,session_id,level,outcome,kind,origin) values($1,$2,'use','pass','attempt','tutor') returning id",[owner,session])).id;
  const state=()=>Promise.all([snapshot('projects',project),snapshot('sessions',session),fact(evidence),fact(retained)]);
  const before=await state();
  const refusal=/Project deletion would detach legacy evidence and cannot be undone/;
  await assert.rejects(preview(owner,'projects',project),refusal);
  for(const force of [false,true]){
    await assert.rejects(service(()=>q("select public.mcp_commit($1,'undo','other','Redo project',$2::jsonb)",
      [owner,JSON.stringify([{op:'rpc',fn:'undo_action',args:{p_no:undone.action,p_force:force}}])])),refusal,
      'Redo must preserve a later observation just as a fresh Delete does');
    assert.deepEqual(await state(),before,'a refused Redo rolls back the project cascade and retains the new evidence link');
    assert.equal(await actionLink(undone.action),null,'failed Redo does not mark the Undo action');
    assert.equal(String(await actionLink(deletion.action)),String(undone.action));
  }
}

try{
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema extensions; create table auth.users(id uuid primary key)");
  await db.exec(oauthProviderSchemaSql);
  await db.exec("create function auth.uid() returns uuid language sql as $auth$ select coalesce(nullif(coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb->>'sub','')::uuid,nullif(current_setting('test.uid',true),'')::uuid) $auth$");
  await db.exec("create function extensions.gen_random_bytes(n int) returns bytea language sql as $bytes$select decode(repeat('00',n),'hex')$bytes$");
  await db.exec("grant usage on schema auth to authenticated,service_role; grant execute on function auth.uid() to authenticated,service_role");
  const dir=new URL('../../../supabase/migrations/',import.meta.url);
  const names=(await readdir(dir)).filter(n=>n.endsWith('.sql')&&!n.includes('_storage')).sort();
  // Replacement functions must retain exactly the existing callable contract.
  const contracts=()=>q("select p.proname,pg_catalog.pg_get_function_identity_arguments(p.oid) args,pg_catalog.pg_get_function_result(p.oid) result,p.proacl::text acl,p.prosecdef,p.provolatile,p.proconfig,p.proowner from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('evidence_append_only','atlas_attempt_append_only','atlas_freeze_evidence','undo_action','mcp_commit','n239_mcp_delete_scope') order by p.proname");
  for(const n of names){
    const replacement=['20261222061760_bug1759_evidence_undo.sql','20261223209901_project_session_undo.sql'].includes(n);
    const prior=replacement?await contracts():null;
    await db.exec(await readFile(new URL(n,dir),'utf8'));
    if(replacement){
      assert.equal(prior.length,6);
      assert.deepEqual(await contracts(),prior,'replacement signature, owner, grants and security configuration are unchanged');
      for(const role of ['anon','authenticated','service_role']){
        for(const fn of ['public.bug1759_link_delta(text,jsonb,jsonb)','public.bug1759_journal_link_inverse(text,jsonb,jsonb)']){
          assert.equal((await one("select has_function_privilege($1,$2,'EXECUTE') ok",[role,fn])).ok,false,'private proof helper');
        }
      }
    }
  }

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
  await sessionCycle(mine,null,other.owner);
  assert.equal((await q('select id from public.sessions where id=$1',[mine.sibling])).length,1);
  assert.deepEqual(await fact(mine.evidence),{...before,session_id:null,session_event_id:null},'the observation survives, only its deleted links clear');
  assert.deepEqual(await fact(other.evidence),otherBefore,'another owner is untouched');
  await assert.rejects(q('update public.evidence set session_id=$1 where id=$2',[mine.sibling,mine.evidence]),/append-only/);
  await assert.rejects(q("update public.evidence set outcome='fail' where id=$1",[mine.evidence]),/append-only/);

  // N239 intentionally protects concepts that still have learning evidence.
  await assert.rejects(preview(mine.owner,'concepts',mine.concept),/learning evidence or semantic links/);
  // The analogous new checkpoint/item unlink paths must also remain reversible.
  const sessionDetached={...before,session_id:null,session_event_id:null};
  const checkpointBefore=await snapshot('checkpoints',mine.checkpoint);
  const cpDelete=await remove(mine.owner,'checkpoints',mine.checkpoint);
  const checkpointDetached={...sessionDetached,checkpoint_id:null};
  assert.deepEqual(await fact(mine.evidence),checkpointDetached);
  const cpUndo=await reverse(mine.owner,cpDelete.action);
  assert.deepEqual(await snapshot('checkpoints',mine.checkpoint),checkpointBefore);
  assert.deepEqual(await fact(mine.evidence),sessionDetached);
  await reverse(mine.owner,cpUndo.action);
  assert.equal(await snapshot('checkpoints',mine.checkpoint),undefined);
  assert.deepEqual(await fact(mine.evidence),checkpointDetached);

  const itemBefore=await snapshot('items',mine.item);
  await q('delete from public.items where user_id=$1 and id=$2',[mine.owner,mine.item]);
  const itemAction=Number((await one("select max(j.action_no) no from public.action_changes j join public.actions a on a.no=j.action_no where a.user_id=$1 and j.table_name='items' and j.op='delete' and j.row_pk->>'id'=$2",[mine.owner,mine.item])).no);
  const itemDetached={...checkpointDetached,item_id:null};
  assert.deepEqual(await fact(mine.evidence),itemDetached);
  const itemUndo=await reverse(mine.owner,itemAction);
  assert.deepEqual(await snapshot('items',mine.item),itemBefore);
  assert.deepEqual(await fact(mine.evidence),checkpointDetached);
  await reverse(mine.owner,itemUndo.action);
  assert.equal(await snapshot('items',mine.item),undefined);
  assert.deepEqual(await fact(mine.evidence),itemDetached);

  // Preserve the old no-evidence Undo/Redo path, including its event.
  const controlEvent=(await one("insert into public.session_events(user_id,session_id,kind,body) values($1,$2,'note','No evidence') returning id",[mine.owner,mine.sibling])).id;
  await sessionCycle({owner:mine.owner,session:mine.sibling,event:controlEvent},null,other.owner);

  // Migrate real legacy evidence into Atlas attempts; keep the historical row.
  await cutover(other.owner);
  const attemptId=(await one('select id from public.attempts where user_id=$1 and source_evidence_id=$2',[other.owner,other.evidence])).id;
  const attemptBefore=await snapshot('attempts',attemptId);
  assert.equal(attemptBefore.session_id,other.session);
  // The old nested-trigger blanket bypass on attempts must not permit arbitrary edits.
  await db.exec("create temp table bug1759_attempt_probe(attempt_id bigint,edit_content boolean)");
  await db.exec("create function pg_temp.bug1759_attempt_probe_edit() returns trigger language plpgsql as $probe$ begin if new.edit_content then update public.attempts set legacy_outcome='fail' where id=new.attempt_id; else update public.attempts set session_id=null where id=new.attempt_id; end if; return new; end $probe$");
  await db.exec("create trigger bug1759_attempt_probe_edit before insert on bug1759_attempt_probe for each row execute function pg_temp.bug1759_attempt_probe_edit()");
  for(const edit of [true,false])await assert.rejects(q('insert into bug1759_attempt_probe values($1,$2)',[attemptId,edit]),/append-only/);
  assert.deepEqual(await snapshot('attempts',attemptId),attemptBefore);
  await sessionCycle(other,attemptId,mine.owner);
  assert.deepEqual(await fact(other.evidence),{...otherBefore,session_id:null,session_event_id:null});
  await assert.rejects(q("update public.evidence set outcome='fail' where id=$1",[other.evidence]),/append-only|frozen/);
  const cutoverControlEvent=(await one("insert into public.session_events(user_id,session_id,kind,body) values($1,$2,'note','No evidence after cutover') returning id",[other.owner,other.sibling])).id;
  await sessionCycle({owner:other.owner,session:other.sibling,event:cutoverControlEvent},null,mine.owner);

  const instructionSession=randomUUID();
  await q("insert into public.sessions(id,user_id,project_id,number,goal,style) values($1,$2,$3,3,'Instruction','socratic')",[instructionSession,other.owner,other.project]);
  const instructionEvent=(await one("insert into public.session_events(user_id,session_id,kind,body) values($1,$2,'note','Instruction only') returning id",[other.owner,instructionSession])).id;
  const instruction=(await one("insert into public.instruction_events(user_id,session_id,concept_id) values($1,$2,$3) returning id",[other.owner,instructionSession,other.concept])).id;
  await sessionCycle({owner:other.owner,session:instructionSession,event:instructionEvent,instruction},null,mine.owner);

  // A project cascade can both remove an observation and detach a survivor.
  // Roll the deletion back when its full inverse would require broader replay.
  await preserveProjectCascade(false);
  await preserveProjectCascade(true);
  await supersessionCycle(false);
  await supersessionCycle(true);
  await projectCycle(false);
  await projectCycle(true);
  await instructionProjectCycle(false);
  await instructionProjectCycle(true);
  await projectRedoPreservesLaterEvidence();

  // Owner visibility and direct browser mutation restrictions remain unchanged.
  await q("select set_config('test.uid',$1,false)",[mine.owner]);
  await db.exec('set role authenticated');
  try{
    assert.deepEqual((await q('select id from public.evidence order by id')).map(r=>String(r.id)),[String(mine.evidence)]);
    assert.deepEqual(await one("select has_table_privilege('authenticated','public.evidence','UPDATE') u,has_table_privilege('authenticated','public.evidence','DELETE') d"),{u:false,d:false});
  }finally{await db.exec('reset role');}
  console.log('PASS BUG1759: session/event delete, Undo, Redo before/after Atlas, no-evidence control; immutable owner evidence');
  console.log('PASS BUG2099: mixed project refusal; project, instruction-only project/session and supersession Undo/Redo before and after Atlas');
}finally{await db.close();}
