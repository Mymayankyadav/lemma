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
rollback;
\echo OS-L17 device enrollment, command expiry and result retention passed
