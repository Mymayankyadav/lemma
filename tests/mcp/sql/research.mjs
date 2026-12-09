import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import Ajv2020 from 'ajv/dist/2020.js';
import {tsImport} from 'tsx/esm/api';
import {openReaderDb} from './fixtures/reader.mjs';

const {markdownSections} = await tsImport('../../../supabase/functions/reader-import/markdown.ts',import.meta.url);
const readContract = name => JSON.parse(readFileSync(new URL('../../../contracts/' + name,import.meta.url),'utf8'));
const contract = new Ajv2020({strict:true});
contract.addFormat('date-time',value => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) && Number.isFinite(Date.parse(value)));
contract.addSchema(readContract('v1/common.schema.json'));
const validRun = contract.compile(readContract('v2/research-run.schema.json'));
const assertWire = value => assert.ok(validRun(value),JSON.stringify(validRun.errors));

const postgres = process.env.NOTIF_TEST_DATABASE_URL;
const f = await openReaderDb(postgres,{connector:true});
const service = run => f.as(null,run,'service_role');
const commandSql = 'select public.life_research_command($1,$2,$3) as value';
const command = (owner,op,args) => service(() => f.value(commandSql,[owner,op,JSON.stringify(args)]));
const start = (owner,depth = 'quick',options = {}) => command(owner,'start',{question:'How did tree cover change?',depth,...options});
const reserve = (owner,run_id,url) => command(owner,'reserve_source',{run_id,url});
const completeArgs = (run_id,reservation,options = {}) => ({
  run_id,reservation_id:reservation.id,url:reservation.url,title:'Tree cover survey',status:'read',used_for:'Longitudinal estimates',quotes:[{
    text:'Plots were checked annually.',fragment:'#:~:text=Plots%20were%20checked%20annually.',
  }],excerpt:'Plots were checked annually. Text of the public survey.',...options,
});
const complete = (owner,run_id,reservation,options) => command(owner,'add_source',completeArgs(run_id,reservation,options));
const sourceUrl = i => `https://data.example.org/survey-${i}`;

try {
  const alice = await f.student('alice-research');
  const bob = await f.student('bob-research');
  const session = {owner:randomUUID(),other:randomUUID(),oauth:randomUUID()};
  const oauthClient = randomUUID(), client = randomUUID();
  const expires = Math.floor(Date.now() / 1000) + 3600;
  await f.db.exec(`create table auth.sessions (id uuid primary key,user_id uuid references auth.users(id),
    oauth_client_id uuid,not_after timestamptz)`);
  await f.q("insert into auth.oauth_clients(id,client_name) values ($1,'Claude research fixture')",[oauthClient]);
  await f.q(`insert into auth.sessions(id,user_id,oauth_client_id) values ($1,$2,null),($3,$4,null),($5,$2,$6)`,
    [session.owner,alice.owner,session.other,bob.owner,session.oauth,oauthClient]);
  await f.q("insert into public.life_clients(user_id,id,oauth_client_id,label,status) values ($1,$2,$3,'Claude','active')",
    [alice.owner,client,oauthClient]);
  await f.q('insert into public.life_policy(user_id,enabled) values ($1,true)',[alice.owner]);

  async function asApp(owner,sessionId,run,clientId) {
    const claims = {iss:'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',sub:owner,role:'authenticated',
      aud:'authenticated',is_anonymous:false,session_id:sessionId,...(clientId ? {client_id:clientId} : {})};
    await f.q("select set_config('request.jwt.claims',$1,false)",[JSON.stringify(claims)]);
    try { return await f.as(owner,run); }
    finally { await f.q("select set_config('request.jwt.claims','',false)"); }
  }
  const phone = randomUUID(), defaults = 'd'.repeat(64);
  const a5 = 'p256v1:AnIBi6AXVT9a23Ns84EzEcPBjrNtCEx4OYV7VAacb00M';
  const rules = 'p256v1:A2sX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKW';
  const approval = 'p256v1:' + Buffer.from('027cf27b188d034f7e8a52380304b51ac3c08969e277f21b35a60b48fc47669978','hex').toString('base64url');
  await f.q(`insert into public.app_devices(user_id,id,device_key,platform,label)
    values ($1,$2,$3,'android','Research fixture')`,[alice.owner,phone,a5]);
  const enrolledRules = await asApp(alice.owner,session.owner,async () => {
    await f.value(`select public.life_register_device_key($1,'device',$2) as value`,[phone,a5]);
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
  [alice.owner,phone,enrolledRules.id,enrolledRules.key_id,defaults,JSON.stringify({
    defaults_revision:defaults,installed,grants:[],_site_inventory_authority:{rulesKeyId:enrolledRules.key_id,defaultsRevision:defaults},
  })]);
  const verifiedGrant = async (origin,grantId,duration = 'until-revoked') => {
    const authority = await f.value('select lemma_life.site_access_grant_authority($1,$2) as value',[alice.owner,phone]);
    const granted = Math.floor(Date.now()/1000);
    const localSession = duration === 'session' ? 'local-research-fixture' : '';
    const expiry = duration === 'session' ? String(granted + 600) : '253402300799';
    const statement = ['org.lemma.browser.rules/site-grant/v1',grantId,alice.owner,phone,origin,'reference',duration,
      localSession,String(granted),expiry,authority.defaultsRevision,''].join('\n');
    const proof = {statement,signature_base64:'MAYCAQECAQI=',passkey_signature_base64:'MAYCAQECAQI=',approval_key_id:authority.approvalKeyId};
    const {rulesKeyId,approvalKeyId,approvalEnrollmentId} = authority;
    assert.equal(await f.value(`select lemma_life.mirror_verified_site_grant($1,$2,$3,$4,'epoch',$5,clock_timestamp()) as value`,
      [alice.owner,phone,origin,localSession,JSON.stringify({origin,grant_id:grantId,status:'granted',level:'read-only',duration,proof,
        _site_grant_authority:{rulesKeyId,approvalKeyId,approvalEnrollmentId}})]),true);
  };
  const control = (op,run,owner = alice.owner,sessionId = session.owner) => service(() => f.value(
    'select public.life_research_control($1,$2,$3,$4) as value',[owner,sessionId,run,op]));
  const admit = (key,op,valid) => service(() => f.value('select public.life_research_admit($1,$2,$3,$4,$5,$6,$7) as value',
    [alice.owner,oauthClient,session.oauth,expires,key,op,valid]));
  const mcp = (op,args,key = randomUUID()) => service(() => f.value('select public.life_research_mcp($1,$2,$3,$4,$5,$6,$7) as value',
    [alice.owner,oauthClient,session.oauth,expires,key,op,JSON.stringify(args)]));
  const audit = key => f.q(`select d.tool,d.operation,d.outcome,u.grant_id from lemma_life.mcp_call_details d
    join public.life_grant_uses u using (user_id,request_key) where d.user_id=$1 and d.request_key=$2`,[alice.owner,key]);
  const audited = async (key,operation,outcome = 'served',grant_id = null) =>
    assert.deepEqual(await audit(key),[{tool:'research',operation,outcome,grant_id}]);
  const grant = scope => f.value(`with request as (
    insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
      values ($1,$2,$3,600,0,now(),now()+interval '1 hour','approved',clock_timestamp()) returning id
  ) insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
    select $1,id,$2,$3,0,now(),now()+interval '10 minutes' from request returning id as value`,[alice.owner,client,scope]);

  assert.equal((await start(alice.owner)).code,'denied');
  const disabledKey = randomUUID();
  assert.equal((await admit(disabledKey,'start',true)).outcome,'denied');
  await audited(disabledKey,'start','denied');
  for (const owner of [alice.owner,bob.owner]) {
    await f.q(`update public.settings set flags='{"researchRuns":true}' where user_id=$1`,[owner]);
  }
  const scopedRun = (await start(alice.owner)).run.run_id;
  const ungrantedKey = randomUUID();
  assert.equal((await mcp('status',{run_id:scopedRun},ungrantedKey)).code,'denied');
  await audited(ungrantedKey,'status','denied');
  await grant('life.context.read');
  const contextOnlyKey = randomUUID();
  assert.equal((await admit(contextOnlyKey,'status',true)).outcome,'denied');
  await audited(contextOnlyKey,'status','denied');
  assert.equal((await mcp('status',{run_id:scopedRun})).code,'denied');
  const stopKey = randomUUID();
  assert.deepEqual(await mcp('stop',{run_id:scopedRun},stopKey),{
    ok:true,run_id:scopedRun,state:'stopped',stop_reason:'manual',
  },'Stop needs no active grant and exposes only a cancellation receipt');
  await audited(stopKey,'stop');
  let lookupGrant = await grant('life.lookup');

  const startKey = randomUUID();
  assert.equal((await admit(startKey,'start',true)).outcome,'allowed');
  assert.deepEqual(await audit(startKey),[]);
  const {run:initial} = await mcp('start',{question:'How did tree cover change?',depth:'quick',
    prefer:['https://data.example.org'],avoid:['https://avoid.example.org']},startKey);
  await audited(startKey,'start','served',lookupGrant);
  const malformedKey = randomUUID();
  assert.equal((await admit(malformedKey,null,false)).outcome,'invalid_arguments');
  await audited(malformedKey,null,'invalid_arguments');
  assertWire(initial);
  assert.equal(initial.state,'planned');
  assert.deepEqual(initial.budget,{pages:10,minutes:5});
  assert.equal(Date.parse(initial.deadline_at) - Date.parse(initial.created_at),5 * 60_000);
  const id = initial.run_id;
  await assert.rejects(f.q(`update public.life_research_runs set budget='{"pages":30,"minutes":5}' where id=$1`,[id]),{code:'23514'});
  for (const [depth,pages,minutes] of [['standard',30,15],['deep',80,45]]) {
    const {run} = await start(alice.owner,depth);
    assertWire(run);
    assert.deepEqual(run.budget,{pages,minutes});
    assert.equal(Date.parse(run.deadline_at) - Date.parse(run.created_at),minutes * 60_000);
  }
  const {run:bobRun} = await start(bob.owner);

  // The fixture installs Supabase-style default grants. Check the effective
  // ACLs and attempt each write under every Data API role.
  for (const role of ['anon','authenticated','service_role']) {
    for (const table of ['life_research_runs','life_research_sources','life_research_reports']) {
      for (const privilege of ['INSERT','UPDATE','DELETE','TRUNCATE']) {
        assert.equal(await f.value('select has_table_privilege($1,$2,$3) as value',[role,'public.' + table,privilege]),false);
      }
      await f.as(alice.owner,async () => {
        await assert.rejects(f.q(`insert into public.${table} default values`),{code:'42501'});
        await assert.rejects(f.q(`update public.${table} set id=id`),{code:'42501'});
        await assert.rejects(f.q(`delete from public.${table}`),{code:'42501'});
        await assert.rejects(f.q(`truncate public.${table}`),{code:'42501'});
      },role);
    }
  }
  const rows = () => f.q('select id from public.life_research_runs');
  assert.ok((await asApp(alice.owner,session.owner,rows)).some(row => row.id === id));
  assert.deepEqual(await asApp(bob.owner,session.other,rows),[{id:bobRun.run_id}]);
  assert.deepEqual(await asApp(alice.owner,session.oauth,rows,oauthClient),[]);
  assert.deepEqual(await f.as(null,rows,'anon'),[]);
  assert.equal((await command(bob.owner,'status',{run_id:id})).code,'not_found');
  assert.equal((await control('pause',id,bob.owner,session.other)).code,'not_found');
  assert.equal((await control('pause',id,alice.owner,session.oauth)).code,'denied');

  await f.q("select set_config('lemma.source','chatgpt',false),set_config('lemma.tool','forged',false),set_config('lemma.summary','forged',false)");
  await assert.rejects(f.value(commandSql,[alice.owner,'status',JSON.stringify({run_id:id})]),{code:'42501'});
  await asApp(alice.owner,session.owner,async () => {
    await assert.rejects(f.value(commandSql,[alice.owner,'stop',JSON.stringify({run_id:id})]),{code:'42501'});
    await assert.rejects(f.value('select public.life_research_control($1,$2,$3,$4) as value',
      [alice.owner,session.owner,id,'stop']),{code:'42501'});
  });
  await f.db.exec('reset lemma.source; reset lemma.tool; reset lemma.summary');

  const planned = await mcp('plan',{run_id:id,sub_questions:['Do the survey boundaries agree?']});
  assertWire(planned.run);
  assert.equal(planned.run.phase,'reading');
  assert.equal((await reserve(alice.owner,id,'https://unlisted.example.org/news')).code,'avoided');
  assert.equal((await command(alice.owner,'status',{run_id:id})).run.pages_used,0,'unapproved sites consume no fetch slot');
  const accessRun = (await start(alice.owner)).run.run_id;
  const persistent = 'https://persistent.example.org/page';
  await verifiedGrant(new URL(persistent).origin,'research-persistent');
  await verifiedGrant('https://session-only.example.org','research-session','session');
  assert.equal((await reserve(alice.owner,accessRun,'https://session-only.example.org/page')).code,'avoided',
    'a phone browser session grant is not authority for an unattended public lookup');
  await f.q('update public.life_device_keys set installed_defaults_revision=$1 where id=$2',['e'.repeat(64),enrolledRules.id]);
  assert.equal((await reserve(alice.owner,accessRun,sourceUrl(1))).code,'avoided','old installed snapshot is no authority after a defaults change');
  assert.equal((await reserve(alice.owner,accessRun,persistent)).code,'avoided','a grant must match current signed defaults');
  await f.q('update public.life_device_keys set installed_defaults_revision=$1 where id=$2',[defaults,enrolledRules.id]);
  const persistentPermit = (await reserve(alice.owner,accessRun,persistent)).reservation;
  assert.ok(persistentPermit,'a current persistent phone grant permits the public read');
  const persistentRedirect = 'https://archive.example.org/granted-redirect';
  assert.ok((await command(alice.owner,'observe_source',{
    run_id:accessRun,reservation_id:persistentPermit.id,url:persistentRedirect,
  })).ok);
  await asApp(alice.owner,session.owner,() => f.value('select public.life_site_access_revoke($1,$2,$3) as value',
    [alice.owner,JSON.stringify({kind:'grant',grant_id:'research-persistent'}),'web']));
  const revokedRelease = await complete(alice.owner,accessRun,persistentPermit,{url:persistentRedirect});
  assert.equal(revokedRelease.code,'avoided','revocation of an earlier redirect hop blocks final release');
  assert.equal(revokedRelease.source.status,'skipped');
  assert.equal(revokedRelease.source.excerpt,undefined);
  assert.equal((await reserve(alice.owner,accessRun,persistentRedirect)).code,'avoided','cached sources recheck every visited origin');
  const installedPermit = (await reserve(alice.owner,accessRun,'https://revoked.example.org/page')).reservation;
  await asApp(alice.owner,session.owner,() => f.value('select public.life_site_access_revoke($1,$2,$3) as value',
    [alice.owner,JSON.stringify({kind:'installed',origin:'https://revoked.example.org'}),'web']));
  assert.equal((await complete(alice.owner,accessRun,installedPermit)).code,'avoided');
  assert.equal((await reserve(alice.owner,accessRun,'https://revoked.example.org/another')).code,'avoided');
  await f.q(`update public.life_device_keys set revoked_at=clock_timestamp()
    where (user_id,app_device_id,purpose)=($1,$2,'device')`,[alice.owner,phone]);
  assert.equal((await reserve(alice.owner,accessRun,sourceUrl(1))).code,'avoided','a retired phone cannot authorize installed origins');
  await f.q(`update public.life_device_keys set revoked_at=null
    where (user_id,app_device_id,purpose)=($1,$2,'device')`,[alice.owner,phone]);
  assert.equal((await reserve(alice.owner,id,'https://avoid.example.org/news')).code,'avoided');
  const group = await f.value(`insert into public.life_site_groups(user_id,label,sites)
    values ($1,'Owner exclusion',array['https://blocked.example.org']) returning id as value`,[alice.owner]);
  await f.q(`insert into public.life_site_rules(user_id,group_id,origin,action_class,decision)
    values ($1,$2,'https://blocked.example.org','read','blocked')`,[alice.owner,group]);
  assert.equal((await reserve(alice.owner,id,'https://blocked.example.org/news')).code,'avoided');

  const sourceKey = randomUUID();
  assert.equal((await admit(sourceKey,'add_source',true)).outcome,'allowed');
  const first = await mcp('reserve_source',{run_id:id,url:sourceUrl(1)},sourceKey);
  assert.deepEqual(await audit(sourceKey),[],'reservation returns no public result');
  assert.equal(first.reservation.url,sourceUrl(1));
  const sourceRows = () => f.q('select id from public.life_research_sources where run_id=$1',[id]);
  assert.deepEqual(await asApp(alice.owner,session.owner,sourceRows),[],'in-flight rows stay hidden');
  assert.equal((await reserve(alice.owner,id,sourceUrl(1))).code,'source_pending');
  const observe = (run_id,reservation,url) => mcp('observe_source',{run_id,reservation_id:reservation.id,url},null);
  assert.equal((await observe(id,first.reservation,'https://blocked.example.org/news')).code,'avoided');
  assert.equal((await observe(id,first.reservation,'https://unlisted.example.org/news')).code,'avoided');
  const redirected = 'https://archive.example.org/survey-1';
  assert.ok((await observe(id,first.reservation,redirected)).ok);
  const firstResult = await mcp('add_source',completeArgs(id,first.reservation,{url:redirected}),sourceKey);
  await audited(sourceKey,'add_source','served',lookupGrant);
  assert.ok(firstResult.ok);
  assertWire(firstResult.run);
  assert.equal(firstResult.source.url,redirected);
  assert.match(firstResult.source.excerpt,/checked annually/);
  assert.equal(firstResult.run.sources[0].excerpt,undefined);
  assert.deepEqual(await asApp(alice.owner,session.owner,sourceRows),[{id:firstResult.source.id}]);
  assert.deepEqual(await asApp(bob.owner,session.other,sourceRows),[]);
  const cachedKey = randomUUID();
  const cached = await mcp('reserve_source',{run_id:id,url:redirected},cachedKey);
  await audited(cachedKey,'add_source','served',lookupGrant);
  assert.deepEqual(cached.source,firstResult.source);
  assert.equal(cached.run.pages_used,1);

  const changedPolicyRun = (await start(alice.owner)).run.run_id;
  const changedPolicyKey = randomUUID();
  const changedUrl = 'https://changed.example.org/survey';
  const {reservation:changedPermit} = await mcp('reserve_source',{run_id:changedPolicyRun,url:changedUrl},changedPolicyKey);
  await f.q("update public.life_site_groups set sites=array_append(sites,'https://changed.example.org') where id=$1",[group]);
  await f.q(`insert into public.life_site_rules(user_id,group_id,origin,action_class,decision)
    values ($1,$2,'https://changed.example.org','read','blocked')`,[alice.owner,group]);
  const rejectedSource = await mcp('add_source',completeArgs(changedPolicyRun,changedPermit),changedPolicyKey);
  await audited(changedPolicyKey,'add_source','refused');
  assert.equal(rejectedSource.code,'avoided');
  assert.equal(rejectedSource.source.status,'skipped');
  assert.deepEqual(rejectedSource.source.quotes,[]);
  assert.equal(rejectedSource.source.excerpt,undefined);

  const interrupted = (await start(alice.owner)).run.run_id;
  const interruptedKey = randomUUID();
  const {reservation:unsettled} = await mcp('reserve_source',{run_id:interrupted,url:sourceUrl(1)},interruptedKey);
  await f.q('update public.life_grants set revoked_at=clock_timestamp() where id=$1',[lookupGrant]);
  assert.equal((await observe(interrupted,unsettled,sourceUrl(1))).code,'denied');
  assert.equal((await mcp('add_source',completeArgs(interrupted,unsettled),interruptedKey)).code,'denied');
  await audited(interruptedKey,'add_source','denied');
  lookupGrant = await grant('life.lookup');
  const expiredKey = randomUUID();
  const {reservation:expiring} = await mcp('reserve_source',{run_id:interrupted,url:sourceUrl(2)},expiredKey);
  await f.q(`update public.life_grants set issued_at=now()-interval '20 minutes',expires_at=now()-interval '10 minutes' where id=$1`,[lookupGrant]);
  assert.equal((await observe(interrupted,expiring,sourceUrl(2))).code,'denied');
  assert.equal((await mcp('add_source',completeArgs(interrupted,expiring),expiredKey)).code,'denied');
  await audited(expiredKey,'add_source','denied');
  lookupGrant = await grant('life.lookup');
  await f.q('update public.life_research_sources set lease_expires_at=clock_timestamp() where run_id=$1',[interrupted]);
  const retired = await mcp('status',{run_id:interrupted});
  assert.deepEqual(retired.run.sources.map(s => s.status),['skipped','skipped']);

  const trap = await reserve(alice.owner,id,sourceUrl(2));
  assert.equal((await complete(alice.owner,id,trap.reservation,{status:'quarantined'})).code,'invalid_arguments');
  assert.ok((await complete(alice.owner,id,trap.reservation,{status:'quarantined',title:'Quarantined page',quotes:[],excerpt:''})).ok);
  const noted = await mcp('note',{run_id:id,text:'Compare surveys on their common footprint.',
    source_id:firstResult.source.id,used_for:'Coverage estimates'});
  assertWire(noted.run);
  assert.equal(noted.run.sources[0].used_for,'Coverage estimates');
  const privateNote = 'private-working-note-' + randomUUID();
  assert.ok((await mcp('note',{run_id:id,text:privateNote})).ok);
  assert.equal((await command(alice.owner,'note',{run_id:id,text:'Try the trap',source_id:trap.reservation.id})).code,'source_unavailable');

  const pausedPermit = await reserve(alice.owner,id,sourceUrl(3));
  assert.equal((await control('pause',id)).run.state,'paused');
  assert.deepEqual(await mcp('status',{run_id:id}),{ok:true,run_id:id,state:'paused'});
  assert.deepEqual(await mcp('plan',{run_id:id,sub_questions:[]}),{ok:false,code:'paused',run_id:id,state:'paused'});
  assert.equal((await complete(alice.owner,id,pausedPermit.reservation)).code,'paused');
  assert.equal((await control('resume',id)).run.state,'running');
  assert.equal((await complete(alice.owner,id,pausedPermit.reservation)).code,'source_unavailable');
  for (let page = 4; page <= 10; ++page) {
    const result = await reserve(alice.owner,id,sourceUrl(page));
    assert.equal(result.run.pages_used,page);
    assert.ok((await complete(alice.owner,id,result.reservation)).ok);
  }
  const checking = (await command(alice.owner,'status',{run_id:id})).run;
  assert.equal(checking.state,'running');
  assert.equal(checking.phase,'checking','the last page leaves time to check and write without another fetch');
  const budgetRun = (await start(alice.owner)).run.run_id;
  for (let page = 1; page <= 10; ++page) {
    const {reservation} = await reserve(alice.owner,budgetRun,sourceUrl(page));
    await complete(alice.owner,budgetRun,reservation);
  }
  const exhausted = await reserve(alice.owner,budgetRun,sourceUrl(11));
  assert.equal(exhausted.code,'page_budget');
  assert.equal(exhausted.run.state,'stopped');
  assert.equal(exhausted.run.stop_reason,'page_budget');
  assertWire(exhausted.run);

  const expired = (await start(alice.owner)).run.run_id;
  const late = await reserve(alice.owner,expired,sourceUrl(1));
  await f.q(`update public.life_research_runs set created_at=clock_timestamp()-interval '6 minutes',
    deadline_at=clock_timestamp()-interval '1 minute' where id=$1`,[expired]);
  assert.equal((await complete(alice.owner,expired,late.reservation)).code,'time_budget');
  assert.equal((await command(alice.owner,'status',{run_id:expired})).run.stop_reason,'time_budget');
  assert.equal((await reserve(alice.owner,expired,sourceUrl(2))).code,'time_budget');

  const markdown = '# Tree cover\n\n## Summary\n\nTree cover increased.\n\n## Findings\n\nThe plots were checked annually.\n\n## Sources\n\n[1] Survey';
  const sections = await markdownSections(markdown,'Tree cover',id);
  const reportArgs = {run_id:id,title:'Tree cover',markdown,sections,source_ids:[firstResult.source.id]};
  assert.equal((await mcp('report_context',{run_id:id},null)).code,'denied','lookup alone cannot prepare a Reader write');
  let proposeGrant = await grant('life.propose');
  const readerState = () => f.q(`select
    (select count(*)::int from public.projects where user_id=$1) as shelves,
    (select count(*)::int from public.sources where user_id=$1) as books,
    (select count(*)::int from public.actions where user_id=$1) as actions`,[alice.owner]);
  const beforeContext = await readerState();
  assert.equal((await mcp('report_context',{run_id:expired},null)).code,'time_budget');
  assert.equal((await mcp('report',{...reportArgs,run_id:expired})).code,'time_budget');
  assert.equal((await mcp('report_context',{run_id:budgetRun},null)).code,'page_budget');
  assert.deepEqual(await readerState(),beforeContext,'expired/closed reports cannot create a shelf or action');
  for (const closed of [expired,budgetRun]) {
    const result = await mcp('status',{run_id:closed});
    assert.equal(result.state,'stopped');
    assert.equal(result.run,undefined);
    assert.equal(result.source,undefined);
  }
  const interruptedReport = (await start(alice.owner)).run.run_id;
  assert.ok((await mcp('report_context',{run_id:interruptedReport},null)).ok);
  await control('stop',interruptedReport);
  assert.equal((await mcp('report',{...reportArgs,run_id:interruptedReport,source_ids:[]})).code,'stopped');
  assert.deepEqual(await readerState(),beforeContext,'Stop between validation and publication leaves no shelf');
  const context = await mcp('report_context',{run_id:id},null);
  assert.ok(context.run.sources.find(source => source.id === firstResult.source.id).excerpt);
  assert.ok(context.run.sources.every(source => source.status === 'read' || !('excerpt' in source)));
  assert.deepEqual(await readerState(),beforeContext,'report validation context is read-only');
  await f.q('update public.life_grants set revoked_at=clock_timestamp() where id=$1',[proposeGrant]);
  const refusedReportKey = randomUUID();
  assert.equal((await mcp('report',reportArgs,refusedReportKey)).code,'denied');
  await audited(refusedReportKey,'report','denied');
  assert.equal((await command(alice.owner,'status',{run_id:id})).run.report,undefined);
  proposeGrant = await grant('life.propose');
  assert.equal((await mcp('report',{...reportArgs,source_ids:[trap.reservation.id]})).code,'source_unavailable');
  await assert.rejects(mcp('report',{...reportArgs,sections:[]}),{code:'22023'});
  assert.deepEqual(await readerState(),beforeContext,'invalid evidence leaves no visible shelf or journal action');
  const reportKey = randomUUID();
  const published = await mcp('report',reportArgs,reportKey);
  await audited(reportKey,'report','served',proposeGrant);
  assertWire(published.run);
  const book = published.run.report.reader_ref;
  const outline = () => f.q('select id,title,body from public.reader_sections where source_id=$1 order by ord,id',[book]);
  assert.ok((await outline()).some(row => row.title === 'Summary' && row.body === 'Tree cover increased.'));
  assert.deepEqual(await f.q(`select p.title,s.filename,s.storage_path from public.sources s join public.projects p
    on (p.user_id,p.id)=(s.user_id,s.project_id) where s.id=$1`,[book]),[
    {title:'Research',filename:`research-report-${id}.md`,storage_path:null},
  ]);
  assert.deepEqual(await f.q('select source,tool,summary from public.actions where no=$1',[published.action_no]),[
    {source:'claude',tool:'research',summary:'Save a research report in the Reader'},
  ]);
  assert.deepEqual(await f.q('select distinct table_name from public.action_changes where action_no=$1 order by table_name',
    [published.action_no]),['life_research_reports','projects','reader_sections','sources'].map(table_name => ({table_name})));
  assert.equal(await f.value(`select count(*)::int as value from public.action_changes
    where coalesce(old::text,'') like $1 or coalesce(new::text,'') like $1`,['%' + privateNote + '%']),0,
  'publishing never journals private working notes');
  assert.deepEqual(await f.q(`select table_name from lemma_export_private.resources
    where table_name in ('life_research_runs','life_research_sources')`),[]);
  await assert.rejects(service(() => f.value("select public.mcp_read($1,'export',$2) as value",
    [alice.owner,JSON.stringify({table:'life_research_runs'})])),/not registered/);
  const reportRows = () => f.q('select id from public.life_research_reports');
  assert.deepEqual(await asApp(alice.owner,session.owner,reportRows),[{id:book}]);
  assert.deepEqual(await asApp(bob.owner,session.other,reportRows),[]);
  assert.deepEqual(await asApp(alice.owner,session.oauth,reportRows,oauthClient),[]);
  assert.equal((await mcp('report',reportArgs)).run.report.reader_ref,book,'retry reuses the existing book');
  assert.deepEqual(await mcp('finish',{run_id:id}),{ok:true,run_id:id,state:'done'});
  assert.deepEqual(await mcp('status',{run_id:id}),{ok:true,run_id:id,state:'done'});
  assert.deepEqual(await mcp('note',{run_id:id,text:'Too late'}),{ok:false,code:'closed',run_id:id,state:'done'});
  const inverse = await f.undo(alice.owner,published.action_no);
  assert.deepEqual(await outline(),[]);
  const noReport = (await command(alice.owner,'status',{run_id:id})).run;
  assert.equal(noReport.report,undefined);
  assert.equal(noReport.state,'done');
  const restored = await f.undo(alice.owner,inverse.as);
  assert.equal((await command(alice.owner,'status',{run_id:id})).run.report.reader_ref,book);

  const publishUnchecked = async title => {
    const run_id = (await start(bob.owner)).run.run_id;
    const markdown = '# ' + title + '\n\n## Summary\n\nNo public sources were verified.';
    return command(bob.owner,'report',{run_id,title,markdown,source_ids:[],sections:await markdownSections(markdown,title,run_id)});
  };
  const earlier = await publishUnchecked('First report');
  const later = await publishUnchecked('Second report');
  const firstBook = earlier.run.report.reader_ref, secondBook = later.run.report.reader_ref;
  const project = book => f.value('select project_id as value from public.sources where id=$1',[book]);
  const shared = await project(firstBook);
  assert.equal(await project(secondBook),shared);
  const sharedInverse = await f.undo(bob.owner,earlier.action_no);
  assert.equal(await project(firstBook),undefined);
  assert.equal(await project(secondBook),shared,'undoing the first report preserves later reports and their shelf');
  await f.undo(bob.owner,sharedInverse.as);
  assert.equal(await project(firstBook),shared);
  assert.equal(await project(secondBook),shared);

  const importId = randomUUID();
  const importSections = await markdownSections(markdown,'Imported Markdown',importId);
  const importMarkdown = (path = alice.project,title = 'Imported Markdown') => service(() => f.value(
    'select public.life_research_import_markdown($1,$2,$3,$4,$5,$6) as value',
    [alice.owner,path,title,markdown,JSON.stringify(importSections),importId]));
  await assert.rejects(importMarkdown(bob.project),{code:'P0002'});
  await f.q("select set_config('lemma.source','chatgpt',false),set_config('lemma.tool','fixture_import',false)");
  const imported = await importMarkdown();
  await f.db.exec('reset lemma.source; reset lemma.tool');
  assert.equal((await importMarkdown()).source_id,imported.source_id);
  await assert.rejects(importMarkdown(alice.project,'Different title'),{code:'22023'});
  assert.deepEqual(await f.q('select source,tool from public.actions where no=$1',[imported.action_no]),[
    {source:'chatgpt',tool:'fixture_import'},
  ]);
  assert.equal(await f.value('select count(*)::int as value from public.reader_sections where source_id=$1',[imported.source_id]),importSections.length);
  await f.undo(alice.owner,imported.action_no);
  assert.equal(await f.value('select count(*)::int as value from public.sources where id=$1',[imported.source_id]),0);

  // Deleting a run cascades its source cache and leaves the Reader copy.
  assert.equal((await control('delete',id)).deleted,true);
  assert.equal(await f.value('select count(*)::int as value from public.life_research_sources where run_id=$1',[id]),0);
  assert.ok((await outline()).length > 0);
  assert.equal(await f.value('select run_id as value from public.life_research_reports where id=$1',[book]),id);
  const deletedInverse = await f.undo(alice.owner,restored.as);
  assert.deepEqual(await outline(),[]);
  await f.undo(alice.owner,deletedInverse.as);
  assert.ok((await outline()).length > 0);
  assert.equal((await command(alice.owner,'status',{run_id:id})).code,'not_found','Undo/redo never resurrects a deleted private run');
  assert.equal(await f.value(`select count(*)::int as value from public.action_changes
    where coalesce(old::text,'') like $1 or coalesce(new::text,'') like $1`,['%' + privateNote + '%']),0);
  const globalRun = (await start(alice.owner)).run.run_id;
  const globalPermit = await reserve(alice.owner,globalRun,sourceUrl(1));
  await asApp(alice.owner,session.owner,() => f.value('select public.life_security_stop($1) as value',[alice.owner]));
  assert.equal((await command(alice.owner,'status',{run_id:globalRun})).run.stop_reason,'global_stop');
  assert.equal((await complete(alice.owner,globalRun,globalPermit.reservation)).code,'stopped');
  const stoppedKey = randomUUID();
  assert.equal((await mcp('status',{run_id:globalRun},stoppedKey)).code,'denied');
  await audited(stoppedKey,'status','denied');

  if (postgres) {
    const {run:{run_id:contended}} = await start(alice.owner);
    for (let page = 1; page <= 9; ++page) {
      const {reservation} = await reserve(alice.owner,contended,sourceUrl(page));
      await complete(alice.owner,contended,reservation);
    }
    const release = Promise.withResolvers();
    const ready = Promise.withResolvers();
    const pid = Promise.withResolvers();
    const reserveOn = async (connection,page) => (await connection.query(commandSql,
      [alice.owner,'reserve_source',JSON.stringify({run_id:contended,url:sourceUrl(page)})])).rows[0].value;
    const firstTx = f.db.transaction(async connection => {
      await connection.query('set local role service_role');
      const result = await reserveOn(connection,10);
      ready.resolve();
      await release.promise;
      return result;
    });
    await Promise.race([ready.promise,firstTx]);
    const secondTx = f.db.transaction(async connection => {
      await connection.query('set local role service_role');
      pid.resolve((await connection.query('select pg_backend_pid() as pid')).rows[0].pid);
      return reserveOn(connection,11);
    });
    try {
      const secondPid = await Promise.race([pid.promise,secondTx]);
      let blocking = false;
      for (let attempt = 0; attempt < 250 && !blocking; ++attempt) {
        blocking = await f.value('select cardinality(pg_blocking_pids($1)) > 0 as value',[secondPid]);
        if (!blocking) await delay(20);
      }
      assert.ok(blocking,'a competing source request must wait on the budget write');
    } finally { release.resolve(); }
    const [winner,loser] = await Promise.all([firstTx,secondTx]);
    assert.equal(winner.run.pages_used,10);
    assert.equal(loser.code,'page_budget');
    assert.equal(await f.value('select count(*)::int as value from public.life_research_sources where run_id=$1',[contended]),10);
    console.log('PASS native PostgreSQL serializes the last available page slot across competing transactions');
  }
  console.log('PASS Research owner ACL, provenance, audit, grants, budgets, rule recheck, lifecycle, Reader import, report undo/redo and retention');
} finally {
  await f.db.close();
}
