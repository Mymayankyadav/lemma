import assert from 'node:assert/strict'
import { fixture } from './fixtures/widget-package.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { authJwt } from './fixtures/auth-jwt.mjs'
import { openN191Postgres } from './fixtures/n191-pg-fixture.mjs'
import { oauthProviderSchemaSql } from '../../fixtures/oauth-consent/provider-schema.mjs'

const root = new URL('../../../', import.meta.url)
const read = file => readFile(new URL(file, root), 'utf8')
const native = process.env.NOTIF_TEST_DATABASE_URL
const db = native ? await openN191Postgres(native) : new (await import(process.env.PGLITE_MODULE || '@electric-sql/pglite')).PGlite({
  extensions: await import('@electric-sql/pglite/contrib/pgcrypto'),
})
const q = async (sql, args = [], conn = db) => (await conn.query(sql, args)).rows[0]
const value = async (sql, args, conn) => (await q(sql, args, conn)).result
const call = (name, args, conn = db) => value('select public.' + name + '(' +
  args.map((_, i) => '$' + (i + 1)).join(',') + ') as result', args, conn)
const owner = randomUUID(), other = randomUUID(), client = randomUUID()
const sessions = new Map([[owner, randomUUID()], [other, randomUUID()]])
let checks = 0
const equal = (actual, expected, why) => { assert.deepEqual(actual, expected, why); checks++ }
async function denied(promise, code = '42501') {
  await assert.rejects(promise, { code })
  checks++
}

async function setup() {
  for (const role of ['anon', 'authenticated', 'service_role']) {
    if (!await value('select exists(select 1 from pg_roles where rolname=$1) as result', [role])) {
      await db.exec('create role ' + role + (role === 'service_role' ? ' bypassrls' : ''))
    }
  }
  await db.exec(`
    create schema auth;
    create schema extensions;
    create table auth.users(id uuid primary key);
    create table auth.sessions(id uuid primary key,user_id uuid,oauth_client_id uuid,not_after timestamptz);
    create function auth.uid() returns uuid language sql as $$
      select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid
    $$;
    grant usage on schema auth to authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  `)
  await db.exec('create extension pgcrypto with schema extensions')
  await db.exec(authJwt)
  await db.exec(oauthProviderSchemaSql)
  const files = (await readdir(new URL('supabase/migrations/', root))).filter(f => f.endsWith('.sql') && !f.includes('_storage')).sort()
  for (const file of files) await db.exec(await read('supabase/migrations/' + file))
  await db.exec(await read('supabase/tests/os_l82_tutor_widgets.sql'))
  console.log('OS-L82 migrations and ACL checks passed', files.length)
  for (const [user, session] of sessions) {
    await q('insert into auth.users(id) values ($1)', [user])
    await q('insert into auth.sessions(id,user_id) values ($1,$2)', [session, user])
  }
  await q('insert into auth.oauth_clients(id) values ($1)', [client])
  await q("insert into public.life_clients(user_id,oauth_client_id,label,status) values ($1,$2,'Fixture','active')", [owner, client])
}

async function signedIn(user, extra = {}) {
  await db.exec('reset role')
  const claims = { sub: user, session_id: sessions.get(user), role: 'authenticated', aud: 'authenticated',
    iss: 'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1', is_anonymous: false, ...extra }
  await q("select set_config('request.jwt.claims',$1,false)", [JSON.stringify(claims)])
  await db.exec('set role authenticated')
}
const service = () => db.exec('set role service_role')
const oauth = randomUUID()
const auth = [owner,client,oauth,Math.floor(Date.now()/1000)+600]
const hash = pkg => createHash('sha256').update(JSON.stringify(pkg)).digest('hex')
const expires = Date.now()+86400000
async function propose(pkg, digest=hash(pkg), passed=pkg.fixtures.length) {
  const key = randomUUID()
  const admission = await call('widget_admit',[...auth,key,true])
  if (admission!=='allowed') return admission
  return call('widget_propose',[...auth,key,JSON.stringify(pkg),digest,passed])
}
const secret='a'.repeat(48)
const secretHash=createHash('sha256').update(secret).digest('hex')
const slug='tutor-widget'
let checkpoint,thread
const pkg=fixture()
const command=(operation,fields)=>({operation,operationId:randomUUID(),...fields})
const ownerCmd=cmd=>call('tutor_owner_command',[owner,slug,checkpoint,cmd])
const state=()=>call('tutor_thread_state',[owner,slug,checkpoint,null])
const refs=(turn,cp=checkpoint,id=thread)=>call('tutor_widget_refs',[cp,id,[turn]])
const deleted=(kind,id)=>call('tutor_delete_messages',[owner,slug,checkpoint,JSON.stringify([{kind,id}])])
const count=()=>value('select count(*)::int result from public.tutor_reply_widgets')
const fallback='At x = 2 the slope is 4.'
const body='The slope of x² is 2x. '+fallback+' What is the slope at x = 0?'
async function begin(regular=false) {
  await signedIn(owner)
  const start=await ownerCmd(command('start',{expectedVersion:(await state()).head.lastSequence,question:'Slope?'}))
  equal(start.status,'submitted')
  thread=(await state()).head.threadId
  const {turnId}=start, op=randomUUID()
  await db.exec('reset role')
  const token=regular ? await call('tutor_connector_verifier',[secret,turnId,op]) : hash(randomUUID())
  await signedIn(owner)
  equal((await ownerCmd(command('grant',{turnId,operationId:op,expectedVersion:1,tokenHash:token}))).status,'granted')
  await service()
  const claim=command('claim',{turnId,expectedVersion:1})
  const got=regular ? await call('tutor_connector_command',[owner,secretHash,op,claim]) : await call('tutor_grant_command',[token,claim])
  equal(got.status,'claimed')
  const {generation,claimId,version}=got
  const reply=command('reply',{turnId,generation,claimId,expectedVersion:version,messageId:randomUUID(),body,nextQuestion:'What is the slope at x = 0?'})
  const args=regular ? [null,owner,secretHash,op] : [token]
  const send=(ref,patch={},conn=db)=>call('tutor_widget_command',[{...reply,...patch},ref,...args],conn)
  return {turnId,token,reply,send,op}
}
async function duplicate(first,widget) {
  const replacement={...widget,fallback:'The slope of x² is 2x.'}
  if (!db.native) return [await first.send(widget),await first.send(replacement)]
  // Hosted PostgreSQL only. The duplicate must wait for the first writer, then
  // recover the receipt without changing the attached text alternative.
  const ready=Promise.withResolvers(),release=Promise.withResolvers(),pid=Promise.withResolvers()
  const winner=db.transaction(async conn=>{
    await conn.query('set local role service_role')
    const result=await first.send(widget,{},conn)
    ready.resolve()
    await release.promise
    return result
  })
  winner.catch(ready.reject)
  await ready.promise
  const replay=db.transaction(async conn=>{
    await conn.query('set local role service_role')
    pid.resolve(await value('select pg_backend_pid() result',[],conn))
    return first.send(replacement,{},conn)
  })
  replay.catch(pid.reject)
  try { await db.waitForBlockedLock(await pid.promise) } finally { release.resolve() }
  return Promise.all([winner,replay])
}
async function exercise() {
  await db.exec(`
    insert into public.tutor_release_controls values('manual',true),('mcp',true);
    create or replace function public.lemma_plan_released() returns boolean language sql stable security invoker set search_path='' as 'select true';
    revoke insert,update,delete,truncate on public.command_receipts from public,anon,authenticated;
    alter table public.command_receipts add column if not exists trusted_writer_version smallint;
  `)
  await q('insert into auth.sessions(id,user_id,oauth_client_id) values($1,$2,$3)',[oauth,owner,client])
  await q('insert into public.life_policy(user_id,enabled) values($1,true) on conflict(user_id) do update set enabled=true',[owner])
  const flags={customViews:true,tutorWidgets:true}
  await q('insert into public.settings(user_id,connector_secret,flags) values($1,$2,$3)',[owner,secret,flags])
  const project=await value("insert into public.projects(user_id,slug,title,goal,status) values($1,$2,'Logic','Review','active') returning id result",[owner,slug])
  checkpoint=await value("insert into public.checkpoints(user_id,project_id,code,position,title,objective,criterion,steps) values($1,$2,'CP1',1,'Slope','Derivatives','Explain','[\"Slope\"]') returning id result",[owner,project])
  pkg.manifest.placements.push({placement:'tutor',slot:checkpoint})
  const widget={id:pkg.id,revision:pkg.revision,digest:hash(pkg),fallback}
  const approve=(action='accept',placement='tutor',slot=checkpoint)=>call('widget_decide',[pkg.id,widget.digest,placement,slot,action,null,expires])
  await service()
  equal(await propose(pkg),true)
  await signedIn(owner)
  equal(await approve('accept','goal','morning-goal'),true)
  const noGrant=await begin()
  equal((await noGrant.send(widget)).status,'completed')
  await signedIn(owner)
  equal(await refs(noGrant.turnId),[],'a Goal grant cannot authorize a Tutor')
  equal(await approve(),true)
  await service()
  equal((await noGrant.send(widget)).status,'completed')
  await signedIn(owner)
  equal(await refs(noGrant.turnId),[],'replay never retrofits a later approval')
  const old=await begin()
  equal((await call('tutor_grant_command',[old.token,old.reply])).status,'completed')
  equal((await old.send(widget)).status,'completed')
  await signedIn(owner)
  equal(await refs(old.turnId),[],'legacy text cannot be upgraded by replay')
  const first=await begin()
  await denied(first.send(widget,{turnId:randomUUID()}))
  await denied(first.send(widget,{generation:first.reply.generation+1}))
  await signedIn(owner)
  await denied(first.send(widget))
  equal(await refs(first.turnId),[],'no proposal on pending turn')
  await service()
  const [receipt,replay]=await duplicate(first,widget)
  equal(receipt.status,'completed')
  equal(receipt.messageId,first.reply.messageId)
  equal(replay,receipt,'exact receipt replay')
  await denied(refs(first.turnId))
  await signedIn(owner)
  const row={turnId:first.turnId,messageId:first.reply.messageId,widgetRef:widget}
  equal(await refs(first.turnId),[row],'bound to claim, generation and completed message')
  equal(await refs(first.turnId,randomUUID()),[])
  equal(await refs(first.turnId,checkpoint,randomUUID()),[])
  const legacy=(await state()).turns.find(turn=>turn.id===first.turnId).finalReply
  equal(legacy.body,body)
  equal(legacy.nextQuestion,first.reply.nextQuestion)
  equal(Object.hasOwn(legacy,'widgetRef'),false,'unchanged transcript for old clients')
  await signedIn(other)
  equal(await refs(first.turnId),[])
  await signedIn(owner,{client_id:client})
  equal(await refs(first.turnId),[])
  await db.exec('reset role')
  const alternate=randomUUID()
  await q('insert into auth.sessions(id,user_id) values($1,$2)',[alternate,owner])
  await signedIn(owner,{session_id:alternate})
  equal(await refs(first.turnId),[],'different owner session')
  await db.exec('reset role')
  await q('update public.tutor_turns set generation=generation+1 where id=$1',[first.turnId])
  await signedIn(owner)
  equal(await refs(first.turnId),[],'superseded generation')
  await db.exec('reset role')
  await q('update public.tutor_turns set generation=generation-1 where id=$1',[first.turnId])
  for(const key of ['customViews','tutorWidgets']){
    await q('update public.settings set flags=$2 where user_id=$1',[owner,{...flags,[key]:false}])
    await signedIn(owner)
    equal(await refs(first.turnId),[])
    await db.exec('reset role')
  }
  await q('update public.settings set flags=$2 where user_id=$1',[owner,flags])
  await q(`insert into public.exam_sittings(user_id,project_id,title,time_zone,objective,sources,blueprint,status,phase,card_mode)
    values($1,$2,'Exam','UTC','expected_marks','[]','[]','active','map','later')`,[owner,project])
  await signedIn(owner)
  equal(await refs(first.turnId),[],'active exam suppresses earlier widgets')
  const exam=await begin()
  equal((await exam.send(widget)).status,'completed')
  await db.exec('reset role')
  await q("update public.exam_sittings set status='paused' where project_id=$1",[project])
  await signedIn(owner)
  equal(await refs(exam.turnId),[],'no attachment made during exam')
  equal(await refs(first.turnId),[row])
  const manual=await begin()
  await signedIn(owner)
  const paste=JSON.stringify({widgetRef:widget})
  equal((await ownerCmd(command('manual',{turnId:manual.turnId,expectedVersion:manual.reply.expectedVersion,
    messageId:randomUUID(),body:paste}))).status,'completed')
  await service()
  equal((await manual.send(widget)).status,'already-completed')
  await signedIn(owner)
  equal((await state()).turns.find(turn=>turn.id===manual.turnId).finalReply.body,paste)
  equal(await refs(manual.turnId),[],'manual import and recovered connector draft inert')
  for(const bad of [{revision:2},{digest:'0'.repeat(64)},{id:'unknown'},{fallback:'unauthorized'},{extra:'code'}]){
    const invalid=await begin()
    equal((await invalid.send({...widget,...bad})).status,'completed')
    await signedIn(owner)
    equal(await refs(invalid.turnId),[])
    equal((await state()).turns.find(turn=>turn.id===invalid.turnId).finalReply.body,body)
  }
  const second=await begin(true)
  await denied(call('tutor_widget_command',[second.reply,widget,null,other,secretHash,second.op]))
  equal((await second.send(widget)).status,'completed')
  await signedIn(owner)
  equal((await refs(second.turnId))[0].messageId,second.reply.messageId,'regular connector')
  equal(await deleted('reply',first.reply.messageId),true)
  equal(await refs(first.turnId),[])
  await db.exec('reset role')
  equal(await count(),1,'reply tombstone purges only the matching binding')
  await signedIn(owner)
  equal(await deleted('question',second.turnId),true)
  await db.exec('reset role')
  equal(await count(),0,'question tombstone')
  const third=await begin()
  equal((await third.send(widget)).status,'completed')
  await db.exec('reset role')
  equal(await count(),1)
  await q('delete from public.tutor_threads where id=$1',[thread])
  equal(await count(),0,'thread deletion')
  const fourth=await begin()
  equal((await fourth.send(widget)).status,'completed')
  await db.exec('reset role')
  equal(await count(),1)
  await q("update public.widget_grants set expires_ms=1 where placement='tutor'")
  await q("update public.widget_grants g set signature=lemma_life.widget_sign(g) where placement='tutor'")
  await signedIn(owner)
  equal(await refs(fourth.turnId),[],'expired')
  await db.exec('reset role')
  await q("update public.widget_grants set expires_ms=$1 where placement='tutor'",[expires])
  await q("update public.widget_grants g set signature=lemma_life.widget_sign(g) where placement='tutor'")
  await signedIn(owner)
  equal((await refs(fourth.turnId)).length,1)
  equal(await approve('revoke'),true)
  equal(await refs(fourth.turnId),[],'revoked')
  equal((await call('widget_current',[pkg.id,'goal','morning-goal',widget.digest])).revision,1,'independent grant remains')
  const revoked=await begin()
  equal((await revoked.send(widget)).status,'completed')
  await db.exec('reset role')
  equal(await count(),1,'no new binding after revoke')
  await q('insert into public.account_deletion_requests(user_id) values ($1)',[owner])
  await service()
  await call('lemma_purge_account_rows',[owner])
  await db.exec('reset role')
  equal(await count(),0,'account purge')
}
try {
  await setup()
  await exercise()
  console.log('PASS OS-L82',checks,db.native?'PostgreSQL':'PGlite','assertions')
} finally {
  await db.close()
}
