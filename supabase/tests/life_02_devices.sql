begin;
insert into public.life_policy(user_id,enabled) select id,true from life_test.owners;

set local role authenticated;
select life_test.claim('other');
select public.register_app_device(:'a5_public_key','Other phone','android')->>'id' as other_device_id \gset
select public.life_register_device_key(:'other_device_id','device',:'a5_public_key');
select life_test.claim('owner');
select public.register_app_device(:'a5_public_key','Phone','android')->>'id' as owner_device_id \gset
select life_test.denies(format('select public.life_register_device_key(%L,%L,%L)',
  :'owner_device_id','device',:'off_curve_public_key'),'22023');
select life_test.denies(format('select public.life_register_device_key(%L,%L,%L)',
  :'other_device_id','device',:'a5_public_key'));

select public.life_register_device_key(:'owner_device_id','device',:'a5_public_key') as device_registration \gset
select life_test.ok(:'device_registration'::jsonb @> jsonb_build_object(
    'device_id',:'owner_device_id','purpose','device','algorithm','p256','installed_defaults_revision',null,
    'key_id','4fe13802f8783a959aba73af3d7e5ce11d8136c5e055fd133e058f686e01d23a')
  and (select encode(public_key,'hex') from public.life_device_keys where id = (:'device_registration'::jsonb->>'id')::uuid)
    = '0272018ba017553f5adb736cf3813311c3c18eb36d084c7839857b54069c6f4d0c',
  'A5 point enrolls with its SEC1 bytes and SPKI fingerprint');
select life_test.denies(format('select public.life_register_device_key(%L,%L,%L)',
  :'owner_device_id','device',:'rules_public_key'));
select life_test.ok(public.life_register_device_key(:'owner_device_id','device',:'a5_public_key') = :'device_registration'::jsonb,
  'enrolling the same device key is idempotent');

select life_test.denies(format('select public.life_register_device_key(%L,%L,%L)',
  :'owner_device_id','rules',:'rules_public_key'),'22023');
select life_test.denies(format('select public.life_register_device_key(%L,%L,%L,%L)',
  :'owner_device_id','rules',:'rules_public_key','invalid-revision'),'22023');
select life_test.denies(format('select public.life_register_device_key(%L,%L,%L,%L)',
  :'owner_device_id','rules',:'a5_public_key',repeat('a',64)),'23505');
select public.life_register_device_key(:'owner_device_id','rules',:'rules_public_key',repeat('a',64)) as rules_registration \gset
select life_test.ok(:'rules_registration'::jsonb @> jsonb_build_object(
    'device_id',:'owner_device_id','purpose','rules','algorithm','p256','installed_defaults_revision',repeat('a',64),
    'key_id','5cd252fb0ce8932436faf8ccd1040981b89ee4ad6b9fe9e2a2b7e71aacb27cd3')
  and :'rules_registration'::jsonb->>'id' <> :'device_registration'::jsonb->>'id',
  'one phone can enroll a separate rules signing key');
select life_test.ok((public.life_register_device_key(:'owner_device_id','rules',:'rules_public_key',repeat('b',64))->>'id')
  = (:'rules_registration'::jsonb->>'id'),'the same rules key can refresh its defaults revision');
select life_test.ok((select installed_defaults_revision from public.life_device_keys where purpose = 'rules') = repeat('b',64),
  'the installed defaults revision is updated on the original key row');

set local role service_role;
insert into public.life_device_commands(user_id,device_id,generation,correlation_id,protocol_version,kind,args,expires_at)
  select user_id,app_device_id,0,'trace-fixture',1,'attach','{"attach_ref":"attach-fixture"}',statement_timestamp()+interval '1 minute'
    from public.life_device_keys where purpose = 'device';
insert into public.life_device_results(user_id,command_id,outcome,payload,expires_at)
  select user_id,id,'refused','{}',statement_timestamp()+interval '7 days' from public.life_device_commands;
insert into public.life_device_commands(user_id,device_id,generation,correlation_id,protocol_version,kind,args,expires_at)
  values(life_test.id('owner'),:'owner_device_id',0,'no-result',1,'attach','{}',statement_timestamp()+interval '1 minute');
select life_test.ok((select bool_and(expires_at = completed_at + interval '24 hours') from public.life_device_results),
  'browser command kind fixes result retention even if the writer supplies an expiry');
select life_test.denies($sql$
  insert into public.life_device_commands(user_id,device_id,generation,correlation_id,protocol_version,kind,args,expires_at)
    select user_id,app_device_id,9,'trace-fixture',1,'attach','{"attach_ref":"attach-fixture"}',statement_timestamp()+interval '1 minute'
      from public.life_device_keys where purpose = 'device'
$sql$);
select life_test.denies($sql$
  insert into public.life_device_commands(user_id,device_id,generation,correlation_id,protocol_version,kind,args,expires_at)
    select user_id,app_device_id,0,'bad ref',1,'attach','{"attach_ref":"attach-fixture"}',statement_timestamp()+interval '1 minute'
      from public.life_device_keys where purpose = 'device'
$sql$,'23514');
set local role authenticated;
select life_test.claim('owner');
select life_test.ok((select count(*) from public.life_device_keys) = 2
  and exists(select 1 from public.life_device_commands where correlation_id = 'trace-fixture'
    and device_id = :'owner_device_id' and device_key_id = (:'device_registration'::jsonb->>'id')::uuid)
  and (select count(*) from public.life_device_results) = 1,'owner isolation on all device tables');
select life_test.denies('update public.life_device_keys set revoked_at = now()');
select life_test.denies('delete from public.life_device_commands');
select life_test.denies('delete from public.life_device_results');
select life_test.claim('owner',true);
select life_test.ok((select count(*) from public.life_device_keys) = 0
  and (select count(*) from public.life_device_commands) = 0
  and (select count(*) from public.life_device_results) = 0,'OAuth refusal on all device tables');
select life_test.denies(format('select public.life_register_device_key(%L,%L,%L)',
  :'owner_device_id','device',:'a5_public_key'));
set local role anon;
select life_test.denies('select * from public.life_device_commands');
reset role;
select id as owner_command_id from public.life_device_commands
  where user_id = life_test.id('owner') and correlation_id = 'trace-fixture' \gset
update public.life_device_commands set issued_at = statement_timestamp()-interval '2 minutes',
  expires_at = statement_timestamp()-interval '1 minute' where user_id = life_test.id('owner');
select lemma_life.purge_device_commands();
select life_test.ok((select count(*) from public.life_device_results) = 2
  and exists(select 1 from public.life_device_commands where id = :'owner_command_id' and args = '{}'::jsonb)
  and not exists(select 1 from public.life_device_commands where user_id = life_test.id('owner') and correlation_id = 'no-result'),
  'a completed result survives its command deadline');

update public.life_device_results set completed_at = statement_timestamp()-interval '23 hours'
  where user_id = life_test.id('owner');
select lemma_life.purge_device_commands();
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(not exists(select 1 from public.life_device_commands where id = :'owner_command_id')
  and exists(select 1 from public.life_device_results where command_id = :'owner_command_id'),
  'the result remains readable to its owner while the expired command is hidden');
select life_test.claim('other');
select life_test.ok(not exists(select 1 from public.life_device_results where command_id = :'owner_command_id'),
  'a retained result cannot be read by another owner');
select life_test.claim('owner',true);
select life_test.ok(not exists(select 1 from public.life_device_results where command_id = :'owner_command_id'),
  'OAuth tokens cannot read retained results');

reset role;
update public.life_device_results set completed_at = statement_timestamp()-interval '24 hours'
  where user_id = life_test.id('owner');
set local role authenticated;
select life_test.claim('owner');
select life_test.ok(not exists(select 1 from public.life_device_results where command_id = :'owner_command_id'),
  'the result becomes unreadable at its own deadline before the next purge');
reset role;
select lemma_life.purge_device_commands();
select life_test.ok((select count(*) from public.life_device_commands) = 1
  and (select count(*) from public.life_device_results) = 1
  and not exists(select 1 from public.life_device_commands where id = :'owner_command_id')
  and not exists(select 1 from public.life_device_results where command_id = :'owner_command_id'),
  'the janitor removes the expired result and its command shell');

-- A5's published v1-01 attach refusal uses these synthetic account, device,
-- command and UTF-8 result bytes. The relay, not this fixture, verifies ECDSA.
\set a5_account_id 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
\set a5_context_device '22222222-2222-4222-8222-222222222222'
\set a5_command_id '11111111-1111-4111-8111-111111111111'
\set a5_receipt_json '{"protocol_version":1,"command_id":"11111111-1111-4111-8111-111111111111","completed_at":"2026-12-03T10:00:00Z","outcome":"refused","payload":{"code":"denied"}}'
\set a5_receipt_signature 'MEUCIQCDifeVmNUYNDG+xUR8lvNWCgWYjlohxklMxyOqNx3vCgIgDoC5b1TyQ6Txwvo9ZIaskY0X2dVtinhKEzukBDeXixY='
insert into life_test.owners(id,name) values (:'a5_account_id','A5 receipt account');
insert into auth.users(id) values (:'a5_account_id');
insert into auth.sessions(id,user_id) select session_id,id from life_test.owners where id = :'a5_account_id';
insert into public.app_devices(id,user_id,device_key,label,platform)
  values (:'a5_context_device',:'a5_account_id',:'a5_public_key','A5 vector phone','android');
select life_test.search_grant(:'a5_account_id')->>'client' as a5_client_id \gset
select life_test.search_grant(life_test.id('other'))->>'client' as other_client_id \gset
insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,deadline_at)
  values (:'a5_account_id',:'a5_client_id','life.browser',300,0,statement_timestamp()+interval '5 minutes')
  returning id as a5_request_id \gset
insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,deadline_at)
  values (life_test.id('other'),:'other_client_id','life.browser',300,0,statement_timestamp()+interval '5 minutes')
  returning id as other_request_id \gset
set local role authenticated;
select life_test.claim('A5 receipt account');
select public.life_register_device_key(:'a5_context_device','device',:'a5_public_key');
select lemma_life.decide_access(:'a5_request_id',true) as a5_grant_id \gset
select life_test.claim('other');
select lemma_life.decide_access(:'other_request_id',true) as other_grant_id \gset

set local role service_role;
select life_test.denies(format($sql$
  insert into public.life_device_commands(user_id,device_id,generation,grant_id,correlation_id,protocol_version,kind,args,expires_at)
    values (%L,%L,0,%L,'wrong-owner-grant',1,'attach','{}',statement_timestamp()+interval '1 minute')
$sql$,:'a5_account_id',:'a5_context_device',:'other_grant_id'));
savepoint stale_command_grant;
reset role;
update public.life_policy set generation = 1 where user_id = :'a5_account_id';
set local role service_role;
select life_test.denies(format($sql$
  insert into public.life_device_commands(user_id,device_id,generation,grant_id,correlation_id,protocol_version,kind,args,expires_at)
    values (%L,%L,1,%L,'stale-epoch-grant',1,'attach','{}',statement_timestamp()+interval '1 minute')
$sql$,:'a5_account_id',:'a5_context_device',:'a5_grant_id'));
rollback to savepoint stale_command_grant;
release savepoint stale_command_grant;

insert into public.life_device_commands(user_id,id,device_id,generation,grant_id,correlation_id,protocol_version,kind,args,expires_at)
  values (:'a5_account_id',:'a5_command_id',:'a5_context_device',0,:'a5_grant_id','a5-result',1,'attach',
    '{"attach_ref":"fixture-attach"}',statement_timestamp()+interval '1 minute');
select life_test.ok(exists(select 1 from public.life_device_commands where id = :'a5_command_id'
  and grant_id = :'a5_grant_id' and status = 'queued' and version = 1 and claimed_at is null),
  'a queued command retains its same-owner grant and starts at version one');

savepoint disabled_command_client;
reset role;
update public.life_clients set status = 'disabled' where id = :'a5_client_id';
set local role service_role;
select life_test.denies(format('update public.life_device_commands set status = ''claimed'' where id = %L', :'a5_command_id'));
select life_test.denies(format($sql$
  insert into public.life_device_commands(user_id,device_id,generation,grant_id,correlation_id,protocol_version,kind,args,expires_at)
    values (%L,%L,0,%L,'disabled-client',1,'attach','{}',statement_timestamp()+interval '1 minute')
$sql$,:'a5_account_id',:'a5_context_device',:'a5_grant_id'));
rollback to savepoint disabled_command_client;
release savepoint disabled_command_client;

savepoint deleted_command_oauth_client;
reset role;
update auth.oauth_clients set deleted_at = statement_timestamp()
  where id = (select oauth_client_id from public.life_clients where id = :'a5_client_id');
set local role service_role;
select life_test.denies(format('update public.life_device_commands set status = ''claimed'' where id = %L', :'a5_command_id'));
rollback to savepoint deleted_command_oauth_client;
release savepoint deleted_command_oauth_client;

savepoint cancelled_command_request;
reset role;
update public.life_access_requests set decision = 'cancelled' where id = :'a5_request_id';
set local role service_role;
select life_test.denies(format('update public.life_device_commands set status = ''claimed'' where id = %L', :'a5_command_id'));
rollback to savepoint cancelled_command_request;
release savepoint cancelled_command_request;

savepoint revoked_command_grant;
reset role;
update public.life_grants set revoked_at = statement_timestamp() where id = :'a5_grant_id';
set local role service_role;
select life_test.denies(format('update public.life_device_commands set status = ''claimed'' where id = %L', :'a5_command_id'));
rollback to savepoint revoked_command_grant;
release savepoint revoked_command_grant;

set local role service_role;
with claim as (
  update public.life_device_commands set status = 'claimed'
    where id = :'a5_command_id' and version = 1 and status = 'queued' returning status,version,claimed_at
)
select life_test.ok(exists(select 1 from claim where status = 'claimed' and version = 2 and claimed_at is not null),
  'a claim at the queued version records the claim time and advances to version two');
with stale_claim as (
  update public.life_device_commands set status = 'claimed' where id = :'a5_command_id' and version = 1 returning id
)
select life_test.ok(not exists(select 1 from stale_claim),'a retry at the old command version cannot claim the command');

select life_test.denies(format($sql$
  insert into public.life_device_results(user_id,command_id,outcome,payload,result_sha256,signature)
    values (%L,%L,'refused','{}',decode(repeat('ac',32),'hex'),decode(%L,'hex'))
$sql$,:'a5_account_id',:'a5_command_id',invalid.signature_hex),'23514')
from (values ('3006020180020101'),('300702020001020101'),('3006020100020101'),(null)) as invalid(signature_hex);
select life_test.denies(format($sql$
  insert into public.life_device_results(user_id,command_id,outcome,payload,result_sha256,signature)
    values (%L,%L,'refused','{}',decode(repeat('ac',31),'hex'),decode(%L,'base64'))
$sql$,:'a5_account_id',:'a5_command_id',:'a5_receipt_signature'),'23514');
insert into public.life_device_results(user_id,command_id,outcome,payload,result_sha256,signature)
  values (:'a5_account_id',:'a5_command_id','refused',:'a5_receipt_json'::jsonb->'payload',
    sha256(convert_to(:'a5_receipt_json','UTF8')),decode(:'a5_receipt_signature','base64'));
update public.life_device_commands set status = 'failed' where id = :'a5_command_id' and version = 2;
select life_test.ok(exists(select 1 from public.life_device_commands where id = :'a5_command_id'
  and grant_id = :'a5_grant_id' and status = 'failed' and version = 3 and claimed_at is not null),
  'the command retains its original grant and claim after recording a terminal state');

reset role;
update public.life_device_commands set issued_at = statement_timestamp()-interval '2 minutes',
  expires_at = statement_timestamp()-interval '1 minute' where id = :'a5_command_id';
select lemma_life.purge_device_commands();
set local role authenticated;
select life_test.claim('A5 receipt account');
select life_test.ok(not exists(select 1 from public.life_device_commands where id = :'a5_command_id')
  and exists(select 1 from public.life_device_results where command_id = :'a5_command_id'
    and payload = '{"code":"denied"}'::jsonb
    and encode(result_sha256,'hex') = 'ac044be026d157d51895055c5404cd59cb33e2c8dffc27e8d5412b035b406f46'
    and signature = decode(:'a5_receipt_signature','base64') and expires_at = completed_at+interval '24 hours'),
  'the A5 digest and DER signature round-trip for the owner after the command expires');
select life_test.denies(format('update public.life_device_commands set status = ''queued'' where id = %L', :'a5_command_id'));
reset role;
rollback;
\echo OS-L17 device enrollment, grant and claim state, signed result evidence and retention passed
