import assert from 'node:assert/strict';
import {ECDH,generateKeyPairSync,randomUUID as uuid} from 'node:crypto';
import {openReaderDb} from '../mcp/sql/fixtures/reader.mjs';

const f = await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL, {connector: true});
const {db, q, value} = f;
const service = run => f.as(null, run, 'service_role');
try {
  const {owner} = await f.student('phone-owner');
  const {owner: other} = await f.student('phone-other');
  const client = uuid(), oauth = uuid();
  const session = uuid(), second = uuid(), thirdParty = uuid();
  const actor = [owner, oauth, thirdParty, Math.floor(Date.now() / 1000) + 3600];
  await db.exec(`create table auth.sessions (id uuid primary key,user_id uuid references auth.users(id),
    oauth_client_id uuid,not_after timestamptz);
    alter table auth.oauth_clients add column client_uri text`);
  await q(`insert into auth.oauth_clients(id,client_name,client_uri) values ($1,'ChatGPT','https://claude.ai/app')`, [oauth]);
  await q(`insert into auth.sessions(id,user_id,oauth_client_id) values ($1,$2,null),($3,$4,null),($5,$2,$6)`,
    [session,owner,second,other,thirdParty,oauth]);
  await q(`insert into public.life_policy(user_id,enabled) values ($1,true)`,[owner]);
  await q(`insert into public.life_clients(user_id,id,oauth_client_id,label,status)
    values ($1,$2,$3,'ChatGPT','active')`,[owner,client,oauth]);
  await q(`update public.settings set flags='{"researchRuns":true}' where user_id=$1`,[owner]);
  async function app(user,run,id = user === owner ? session : second) {
    const claims = {iss:'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',sub:user,role:'authenticated',
      aud:'authenticated',is_anonymous:false,session_id:id,...(id === thirdParty && {client_id:oauth})};
    await q("select set_config('request.jwt.claims',$1,false)",[JSON.stringify(claims)]);
    try { return await f.as(user,run); }
    finally { await q("select set_config('request.jwt.claims','',false)"); }
  }
  const grant = scope => value(`with r as (
    insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
      values ($1,$2,$3,600,0,now(),now()+interval '1 hour','approved',clock_timestamp()) returning id
  ) insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
    select $1,id,$2,$3,0,now(),now()+interval '10 minutes' from r returning id as value`,[owner,client,scope]);
  const phone = uuid(), defaults = 'd'.repeat(64);
  const a5 = 'p256v1:AnIBi6AXVT9a23Ns84EzEcPBjrNtCEx4OYV7VAacb00M';
  const rules = 'p256v1:A2sX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKW';
  const approval = 'p256v1:' + Buffer.from('027cf27b188d034f7e8a52380304b51ac3c08969e277f21b35a60b48fc47669978','hex').toString('base64url');
  await f.q(`insert into public.app_devices(user_id,id,device_key,platform,label)
    values ($1,$2,$3,'android','Research fixture')`,[owner,phone,a5]);
  let device;
  const enrolledRules = await app(owner,async () => {
    device = await f.value(`select public.life_register_device_key($1,'device',$2) as value`,[phone,a5]);
    const enrollment = await f.value(`select public.life_register_device_key($1,'rules',$2,$3) as value`,[phone,rules,defaults]);
    await f.value('select public.register_app_device_approval($1,$2,$3,1) as value',[phone,a5,approval]);
    return enrollment;
  });
  // This fixture enters at the post-signature-verification boundary. The
  // production gateway's cryptographic verifier has its own site-access tests.
  const installed = ['data','archive','avoid','blocked','changed','revoked'].map(label => ({
    origin:`https://${label}.example.org`,level:'read-only',since:'2026-01-01T00:00:00Z',
  }));
  await f.q(`select lemma_life.record_site_access_snapshot(
    jsonb_populate_record(null::lemma_life.site_access_syncs,jsonb_build_object(
      'user_id',$1::uuid,'phone_id',$2::uuid,'rules_key_id',$3::uuid,'rules_key_ref',$4::text,
      'defaults_revision',$5::text,'requested_at',statement_timestamp())),
    $6::jsonb,statement_timestamp(),decode(repeat('bd',32),'hex'),decode('3006020101020102','hex'))`,
  [owner,phone,enrolledRules.id,enrolledRules.key_id,defaults,JSON.stringify({
    defaults_revision:defaults,installed,grants:[],_site_inventory_authority:{rulesKeyId:enrolledRules.key_id,defaultsRevision:defaults},
  })]);

  const rpc = (sql,args) => service(()=>value('select public.'+sql+' as value',args));
  const edit = (id,op,args,login=session,who=owner) =>
    rpc('life_phone_source($1,$2,$3,$4,$5)',[who,login,id,op,JSON.stringify(args)]);
  const command = (op,args) => rpc('life_research_command($1,$2,$3)',[owner,op,JSON.stringify(args)]);
  const run = async () => {
    const run_id=(await command('start',{depth:'quick',question:'How has tree cover changed?'})).run.run_id;
    assert.equal((await command('plan',{run_id,sub_questions:['Regions']})).run.state,'running');
    return run_id;
  };
  const a=await run(), b=await run(), origin='https://data.example.org', url=origin+'/one';
  const reserve=(id,url)=>edit(id,'reserve_source',{url});
  const flags=on=>q(`update public.settings set flags=flags||jsonb_build_object('lineLook',$2::boolean,'life',true)
    where user_id=$1`,[owner,on]);
  assert.equal((await reserve(a,url)).code,'denied');
  await flags(true);
  await q(`update public.settings set flags='{"researchRuns":true,"lineLook":true,"life":true}' where user_id=$1`,[other]);
  await q('insert into public.life_policy(user_id,enabled) values ($1,true)',[other]);
  for(const [op,args] of [['skip_site',{origin}],['reserve_source',{url}]]) {
    assert.equal((await edit(a,op,args,thirdParty)).code,'denied','assistant is never the owner');
    assert.equal((await edit(a,op,args,second)).code,'denied','foreign login');
    assert.equal((await edit(a,op,args,second,other)).code,'denied','foreign run');
    assert.equal((await edit(a,op,{...args,run_id:b})).code,'invalid_arguments');
  }
  assert.equal((await edit(a,'skip_site',{origin:origin+'/path'})).code,'invalid_arguments');
  const planned=(await command('start',{depth:'quick',question:'Test scope'})).run.run_id;
  assert.equal((await edit(planned,'skip_site',{origin})).code,'not_running');
  assert.equal((await reserve(planned,url)).code,'not_running');
  assert.equal((await reserve(a,'https://unapproved.example.org/path')).code,'avoided');
  const pending=(await reserve(a,'https://archive.example.org/one')).reservation;
  const reservation_id=pending.id;
  assert.equal((await edit(a,'observe_source',{reservation_id,url})).ok,true);
  assert.deepEqual(await edit(a,'skip_site',{origin}),{ok:true,run_id:a,origin,state:'paused'});
  const page={reservation_id,url,status:'read',title:'Survey',quotes:[],excerpt:'Public survey text'};
  assert.equal((await edit(a,'add_source',page)).code,'paused');
  assert.equal((await command('resume',{run_id:a})).ok,true);
  assert.equal((await edit(a,'add_source',page)).code,'source_unavailable');
  assert.equal((await reserve(a,origin+'/two')).code,'avoided');
  assert.equal((await command('reserve_source',{run_id:a,url:origin+'/new'})).code,'avoided');
  assert.deepEqual(await q('select status,excerpt from public.life_research_sources where id=$1',[reservation_id]),
    [{status:'skipped',excerpt:null}]);
  const added=(await reserve(b,url)).reservation;
  assert.equal((await edit(a,'add_source',{...page,reservation_id:added.id})).code,'source_unavailable');
  assert.equal((await edit(b,'add_source',{...page,reservation_id:added.id})).source.status,'read');
  assert.equal((await reserve(b,url)).source.status,'read');
  assert.equal((await command('status',{run_id:b})).run.pages_used,1,'duplicate uses the public cache');
  await q('update public.life_research_runs set pages_used=10 where id=$1',[b]);
  assert.equal((await reserve(b,origin+'/eleven')).code,'page_budget');
  await command('stop',{run_id:a});
  assert.equal((await edit(a,'skip_site',{origin})).code,'stopped');
  assert.equal((await reserve(a,'https://archive.example.org/two')).code,'stopped');
  const overdue=await run();
  await q(`update public.life_research_runs set created_at=now()-interval '6 minutes',
    deadline_at=now()-interval '1 minute' where id=$1`,[overdue]);
  assert.equal((await reserve(overdue,url)).code,'time_budget');

  // A valid, enrolled second Android device under this same account is
  // still not the one that asked.
  const tablet=uuid();
  const spki=generateKeyPairSync('ec',{namedCurve:'prime256v1'}).publicKey.export({type:'spki',format:'der'});
  const tabletKey='p256v1:'+ECDH.convertKey(spki.subarray(-65),'prime256v1',undefined,undefined,'compressed').toString('base64url');
  await q(`insert into public.app_devices(user_id,id,device_key,platform,label)
    values ($1,$2,$3,'android','Other device')`,[owner,tablet,tabletKey]);
  const tabletEnrollment=await app(owner,()=>value("select public.life_register_device_key($1,'device',$2) as value",
    [tablet,tabletKey]));
  const browserGrant=await grant('life.browser');
  const otherLogin=uuid();
  await q('insert into auth.sessions(id,user_id,oauth_client_id) values ($1,$2,$3)',[otherLogin,owner,oauth]);
  const digest=Buffer.alloc(32,5), now=()=>new Date().toISOString();
  const ask = async code => {
    const id=uuid(), page=uuid(), tab=uuid(), sent_at=now();
    const signed=[owner,session,page,phone,0,null,device.key_id,digest,tab];
    const payload={sent_at,site_domain:null,code,content:{turn_id:id,sent_at,capture_ids:[],
      title:'',url:'',question:'Private test question'}};
    assert.equal(await rpc('private_companion_put($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,null)',
      [...signed,id,'handoff_turn',JSON.stringify(payload)]),true);
    const claim=()=>rpc('private_companion_read($1,$2,$3,$4,$5,$6,$7)',
      [...actor,uuid(),'turn',JSON.stringify({code})]);
    const reply=(since,by=actor,text='Synthetic answer',key=uuid())=>
      rpc('private_companion_answer($1,$2,$3,$4,$5,$6,$7,$8)',[...by,key,code,since,text]);
    const take=(override={})=>rpc('private_companion_take_answer($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      Object.assign([...signed,id,now()],override));
    const close=()=>rpc('private_companion_close($1,$2,$3,$4,$5,$6,$7,$8,$9)',signed);
    return {id,tab,page,claim,reply,take,close};
  };
  const first=await ask('OAB-AAA'), next=await ask('IAB-BAA');
  const refused={code:'refused'};
  assert.deepEqual(await first.take(),{waiting:true});
  assert.deepEqual(await first.reply('9999-01-01T00:00:00.000000Z'),refused);
  const {since}=(await first.claim()).value;
  assert.equal(typeof since,'string');
  assert.deepEqual(await first.claim(),refused);
  assert.deepEqual(await next.reply(since),refused,'cannot answer another question');
  assert.deepEqual(await first.reply('9999-01-01T00:00:00.000000Z'),refused,'cursor is bound to the original claim');
  assert.deepEqual(await first.reply(since,[owner,oauth,otherLogin,actor[3]]),refused);
  assert.deepEqual(await first.reply(since,[other,...actor.slice(1)]),refused);
  assert.deepEqual(await first.reply(since,actor,' '),refused);
  await flags(false);
  assert.deepEqual(await first.reply(since),refused);
  assert.deepEqual(await first.take(),refused);
  await flags(true);
  assert.deepEqual(await first.reply(since),{answered:true});
  assert.deepEqual(await first.reply(since),refused);
  for(const changes of [{0:other,1:second},{1:thirdParty},{2:next.page},{3:tablet,6:tabletEnrollment.key_id},{3:uuid()},{4:1},{5:1},{6:'wrong'},
    {7:Buffer.alloc(1)},{8:next.tab},{9:next.id},{10:'2001-01-01T00:00:00Z'}])
    assert.deepEqual(await first.take(changes),refused);
  const received=await first.take();
  assert.ok(Object.keys(received).length===1 && received.answer==='Synthetic answer','answer goes only to the signed page');
  assert.deepEqual(await first.take(),refused);
  assert.deepEqual(await first.reply(since),refused,'a used answer is final');
  assert.equal(await value('select answer_text is null as value from lemma_life.private_companion_items where id=$1',[first.id]),true);

  const answer = async item => {
    const cursor=(await item.claim()).value.since;
    assert.deepEqual(await item.reply(cursor),{answered:true});
    return cursor;
  };
  const nextCursor=await answer(next);
  assert.equal(await next.close(),1);
  const gone=id=>value('select not exists(select 1 from lemma_life.private_companion_items where id=$1) as value',[id]);
  assert.equal(await gone(next.id),true);
  assert.deepEqual(await next.take(),refused);
  assert.deepEqual(await next.reply(nextCursor),refused);
  const old=await ask('0AB-CAA');
  await answer(old);
  await q(`update lemma_life.private_companion_items set created_at=now()-interval '31 minutes',
    expires_at=now()-interval '1 minute' where id=$1`,[old.id]);
  assert.deepEqual(await old.take(),refused);
  await q('select lemma_life.sweep_private_companion()');
  assert.equal(await gone(old.id),true);
  const revoked=await ask('1AB-DAA');
  await answer(revoked);
  await q('update public.life_grants set revoked_at=clock_timestamp() where id=$1',[browserGrant]);
  assert.equal(await gone(revoked.id),true);
  assert.deepEqual(await revoked.take(),refused);
  await grant('life.browser');
  const stopped=await ask('OBB-EAA');
  // Five attempts include the duplicate. Exercise the refusal before
  // aging this fixture's previous attempts through the entire guard window.
  assert.deepEqual(await stopped.claim(),{code:'budget_exceeded'});
  await q(`update lemma_life.cobrowse_turn_limits set attempts=array(
    select tried-interval '16 minutes' from unnest(attempts) tried) where owner_id=$1`,[owner]);
  await answer(stopped);
  await q('update public.life_policy set enabled=false,generation=generation+1 where user_id=$1',[owner]);
  assert.deepEqual(await stopped.take(),refused);
  assert.equal(await value('select count(*)::int as value from lemma_life.private_companion_items where owner_id=$1',[owner]),0);
  assert.equal(await value(`select count(*)::int as value from lemma_life.private_companion_audit a
    where to_jsonb(a)::text like '%Synthetic answer%' or to_jsonb(a)::text like '%Private test question%'`),0);
  assert.equal(await value(`select relpersistence as value from pg_class where oid='lemma_life.private_companion_items'::regclass`),'u');
  assert.equal(await value(`select count(*)::int as value from public.browser_handoff_turns`),0);
  const grants=await q(`select proname,has_function_privilege('service_role',p.oid,'EXECUTE') as service,
    has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE') as direct
    from pg_proc p where p.pronamespace='public'::regnamespace and proname in
      ('private_companion_answer','private_companion_take_answer','life_phone_source')`);
  assert.equal(grants.length,3);
  for(const row of grants) assert.ok(row.service && !row.direct,row.proname);
  console.log('Owner site controls and live Private answer checks passed');
} finally { await db.close(); }
