import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {openReaderDb} from './fixtures/reader.mjs'
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true})
try{
 const {owner}=await f.student('capture-replay')
 const session=randomUUID(),id=randomUUID()
 await f.q("create table auth.sessions(id uuid primary key,user_id uuid,oauth_client_id uuid,not_after timestamptz)")
 await f.q('insert into auth.sessions(id,user_id) values($1,$2)',[session,owner])
 const claims={sub:owner,session_id:session,iss:'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',aud:'authenticated',role:'authenticated',is_anonymous:false}
 const firstParty=async run=>f.as(owner,async()=>{await f.q("select set_config('request.jwt.claims',$1,false)",[JSON.stringify(claims)]);try{return await run()}finally{await f.q("select set_config('request.jwt.claims','',false)")}})
 const created=await firstParty(()=>f.value('select public.life_create_capture_token($1) value',['Synthetic shortcut']))
 const digest=createHash('sha256').update(created.token).digest('hex')
 const save=(text,request=id)=>f.as(null,()=>f.value('select public.life_submit_capture($1,$2,$3,$4) value',[digest,request,'text_verbatim',text]),'service_role')
 const count=()=>f.value('select count(*)::int value from public.life_proposals where user_id=$1 and id=$2',[owner,id])
 async function replayAfterDiscard(submit, discard, count, name) {
   await submit();
   await submit();
   assert.equal(await count(),1,name+' active replay');
   await discard();
   assert.equal(await count(),0,name+' discarded');
   try { await submit(); } catch(error) { assert.equal(error.code,'23505',name+' retired operation'); }
   return [name,await count()];
 }
 const results=[];
 results.push(await replayAfterDiscard(()=>save('one idea'),
   ()=>firstParty(()=>f.value('select public.life_discard_capture($1) value',[id])),count,'shortcut'));
 const qid=randomUUID();
 const quickSubmit=()=>firstParty(()=>f.value("select public.quick_capture_save($1,$2,'[]'::jsonb) value",[qid,'One idea']));
 results.push(await replayAfterDiscard(quickSubmit,
   ()=>firstParty(()=>f.value('select public.quick_capture_discard($1) value',[qid])),
   ()=>f.value('select count(*)::int value from public.quick_captures where user_id=$1 and id=$2',[owner,qid]),'quick'));
 assert.deepEqual(results,[['shortcut',0],['quick',0]],'a delayed duplicate cannot undo the owner discard');

 const markers = (user, request) => f.value(
   'select count(*)::int value from lemma_life.capture_request_ids where user_id=$1 and request_id=$2', [user, request]);
 const quickSave = (user, request) => f.as(user, () =>
   f.value("select public.quick_capture_save($1,$2,'[]'::jsonb) value", [request, 'One idea']));
 const quickDiscard = (user, request) => f.as(user, () =>
   f.value('select public.quick_capture_discard($1) value', [request]));
 // A live capture predating the migration has a row and no request-ID marker.
 // Exercise both existing writers and then give their rows that upgrade state.
 const legacyShortcut = randomUUID(), legacyQuick = randomUUID();
 await save('legacy idea', legacyShortcut);
 await quickSave(owner, legacyQuick);
 await f.q('delete from lemma_life.capture_request_ids where user_id=$1 and request_id in ($2,$3)',
   [owner, legacyShortcut, legacyQuick]);
 assert.equal((await save('legacy idea', legacyShortcut)).id, legacyShortcut);
 assert.equal((await quickSave(owner, legacyQuick)).id, legacyQuick);
 await firstParty(() => f.value('select public.life_discard_capture($1) value', [legacyShortcut]));
 await quickDiscard(owner, legacyQuick);
 for (const request of [legacyShortcut, legacyQuick]) assert.equal(await markers(owner, request), 1);
 await assert.rejects(() => save('legacy idea', legacyShortcut), {code: '23505'});
 await assert.rejects(() => quickSave(owner, legacyQuick), {code: '23505'});
 assert.equal(await f.value('select count(*)::int value from public.life_proposals where user_id=$1 and id=$2', [owner, legacyShortcut]), 0);
 assert.equal(await f.value('select count(*)::int value from public.quick_captures where user_id=$1 and id=$2', [owner, legacyQuick]), 0);

 const grants = await f.q(`select acl.privilege_type
   from pg_class c cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) acl
   where c.oid='lemma_life.capture_request_ids'::regclass and (acl.grantee=0 or acl.grantee in
     (select oid from pg_roles where rolname in ('anon','authenticated','service_role')))`);
 assert.deepEqual(grants, [], 'the marker table is private to its definer');

 // The same request ID remains available to a different owner. Deleting that
 // account must cascade its live and retired markers without affecting the first.
 const other = randomUUID(), otherLive = randomUUID();
 await f.q('insert into auth.users(id) values ($1)', [other]);
 assert.equal((await quickSave(other, qid)).user_id, other);
 await quickDiscard(other, qid);
 await quickSave(other, otherLive);
 assert.equal(await markers(other, qid), 1);
 assert.equal(await markers(other, otherLive), 1);
 await f.q('delete from auth.users where id=$1', [other]);
 assert.equal(await markers(other, qid), 0);
 assert.equal(await markers(other, otherLive), 0);
 assert.equal(await markers(owner, qid), 1);
 console.log('PASS live idempotent replay and durable discard on both capture paths');
}finally{await f.db.close()}

